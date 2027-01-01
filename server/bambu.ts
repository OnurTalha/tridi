/**
 * Live status from Bambu Lab printers over their local MQTT broker (read-only).
 *
 * Each printer with host + serial + access code gets one persistent TLS connection to
 * mqtts://<host>:8883 (user "bblp", password = LAN access code). We subscribe to
 * device/<serial>/report and ask for a full status ("pushall") on connect. P1/A1
 * printers then send only the fields that changed, so reports are merged into one state.
 */
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { connect, type MqttClient } from 'mqtt';
import { db } from './db.ts';
import type { AmsTray, LiveState, PrinterLive } from '../shared/types.ts';

const PUSHALL_EVERY_MS = 10 * 60_000;
const NO_DATA_AFTER_MS = 25_000;

type Raw = Record<string, any>;

export interface Transition {
  printerId: number;
  from: LiveState | null;
  to: LiveState;
  jobName: string | null;
  /** File the printer is running (e.g. from the SD card), without folders. */
  fileName: string | null;
  jobChanged: boolean;
  progress: number | null;
}

/** Emits 'transition' (Transition) and 'update' (printerId). */
export const liveEvents = new EventEmitter();

const BUSY: LiveState[] = ['preparing', 'printing', 'paused'];
export const isBusy = (s: LiveState | null | undefined) => !!s && BUSY.includes(s);

function mapState(gcodeState: unknown): LiveState {
  switch (String(gcodeState ?? '').toUpperCase()) {
    case 'IDLE':
      return 'idle';
    case 'PREPARE':
    case 'SLICING':
    case 'INIT':
      return 'preparing';
    case 'RUNNING':
      return 'printing';
    case 'PAUSE':
      return 'paused';
    case 'FINISH':
      return 'finished';
    case 'FAILED':
      return 'failed';
    default:
      return 'unknown';
  }
}

const numOrNull = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

function trayColor(v: unknown): string | null {
  const s = String(v ?? '');
  return /^[0-9a-f]{6}/i.test(s) && !/^0{8}$/.test(s) ? `#${s.slice(0, 6).toUpperCase()}` : null;
}

/** RFID tag ids are all zeros when the spool has no tag. */
const hasId = (v: unknown) => /[1-9a-f]/i.test(String(v ?? ''));

function friendlyError(err: Error & { code?: string | number }, host: string): string {
  const msg = err.message ?? String(err);
  if (/not authori[sz]ed|bad user ?name or password/i.test(msg) || err.code === 5 || err.code === 4) {
    return 'The printer rejected the access code. Check it on the printer screen.';
  }
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|timeout/i.test(msg + String(err.code ?? ''))) {
    return `Can't reach the printer at ${host}. Is it on, and on the same network?`;
  }
  return msg;
}

export class BambuLink {
  readonly printerId: number;
  readonly host: string;
  readonly serial: string;
  private readonly code: string;
  private client: MqttClient | null = null;
  private raw: Raw = {};
  private pushTimer: NodeJS.Timeout | null = null;
  private noDataTimer: NodeJS.Timeout | null = null;
  private lastState: LiveState | null = null;
  private lastJob: string | null = null;
  connected = false;
  error: string | null = null;
  updatedAt: number | null = null;

  constructor(printerId: number, host: string, serial: string, code: string) {
    this.printerId = printerId;
    this.host = host;
    this.serial = serial;
    this.code = code;
  }

  get configKey() {
    return `${this.host}|${this.serial}|${this.code}`;
  }

  start(): void {
    const [hostname, portStr] = this.host.split(':');
    const client = connect({
      host: hostname,
      port: Number(portStr) || 8883,
      protocol: 'mqtts',
      username: 'bblp',
      password: this.code,
      clientId: `printdesk_${crypto.randomBytes(4).toString('hex')}`,
      rejectUnauthorized: false, // printers use a self-signed certificate
      reconnectPeriod: 15_000,
      connectTimeout: 10_000,
      keepalive: 30,
      protocolVersion: 4,
    });
    this.client = client;

    client.on('connect', () => {
      this.connected = true;
      this.error = null;
      client.subscribe(`device/${this.serial}/report`, (err) => {
        if (err) this.error = `Subscribe failed: ${err.message}`;
      });
      this.pushall();
      this.armNoDataTimer();
      liveEvents.emit('update', this.printerId);
    });
    client.on('message', (_topic, payload) => this.onMessage(payload));
    client.on('error', (err) => {
      this.error = friendlyError(err, this.host);
      liveEvents.emit('update', this.printerId);
    });
    client.on('close', () => {
      if (this.connected) liveEvents.emit('update', this.printerId);
      this.connected = false;
    });
    this.pushTimer = setInterval(() => this.pushall(), PUSHALL_EVERY_MS);
    this.pushTimer.unref();
  }

  stop(): void {
    if (this.pushTimer) clearInterval(this.pushTimer);
    if (this.noDataTimer) clearTimeout(this.noDataTimer);
    this.client?.end(true);
    this.client = null;
    this.connected = false;
  }

  private armNoDataTimer() {
    if (this.noDataTimer) clearTimeout(this.noDataTimer);
    this.noDataTimer = setTimeout(() => {
      if (!this.updatedAt && this.connected) {
        this.error = 'Connected, but the printer sent no status. Check the serial number.';
        liveEvents.emit('update', this.printerId);
      }
    }, NO_DATA_AFTER_MS);
    this.noDataTimer.unref();
  }

  private pushall() {
    if (!this.client?.connected) return;
    const msg = { pushing: { sequence_id: String(Date.now() % 100000), command: 'pushall', version: 1, push_target: 1 } };
    this.client.publish(`device/${this.serial}/request`, JSON.stringify(msg));
  }

  private onMessage(payload: Buffer) {
    let msg: Raw;
    try {
      msg = JSON.parse(payload.toString('utf8'));
    } catch {
      return;
    }
    const p = msg?.print;
    if (!p || typeof p !== 'object') return;
    if (p.command && p.command !== 'push_status') return;

    // Merge the (possibly partial) report into the full state.
    const prevAms = this.raw.ams;
    this.raw = { ...this.raw, ...p };
    if (p.ams && prevAms && typeof prevAms === 'object') this.raw.ams = { ...prevAms, ...p.ams };
    this.updatedAt = Date.now();
    if (this.error?.startsWith('Connected, but')) this.error = null;

    const state = mapState(this.raw.gcode_state);
    const jobName = this.raw.subtask_name ? String(this.raw.subtask_name) : null;
    const fileName = this.raw.gcode_file ? String(this.raw.gcode_file).split('/').pop() || null : null;
    const jobChanged = isBusy(state) && jobName !== this.lastJob && this.lastJob !== null;
    if (state !== this.lastState || jobChanged) {
      const t: Transition = { printerId: this.printerId, from: this.lastState, to: state, jobName, fileName, jobChanged, progress: this.progress() };
      this.lastState = state;
      this.lastJob = jobName;
      liveEvents.emit('transition', t);
    } else {
      this.lastJob = jobName;
    }
    liveEvents.emit('update', this.printerId);
  }

  private progress(): number | null {
    const pct = numOrNull(this.raw.mc_percent);
    return pct === null ? null : Math.max(0, Math.min(1, pct / 100));
  }

  trays(): AmsTray[] {
    const out: AmsTray[] = [];
    const ams = this.raw.ams && typeof this.raw.ams === 'object' ? this.raw.ams : {};
    const units: Raw[] = Array.isArray(ams.ams) ? ams.ams : [];
    const now = String(ams.tray_now ?? '');
    for (const unit of units) {
      const u = Number(unit?.id ?? 0);
      for (const tray of Array.isArray(unit?.tray) ? unit.tray : []) {
        const slot = Number(tray?.id ?? 0);
        const id = u * 4 + slot;
        // The A1/AMS lite reports remain = 100 for spools without an RFID tag too, so the
        // percentage only means something for tagged (Bambu) spools.
        const tagged = hasId(tray?.tag_uid) || hasId(tray?.tray_uuid);
        const remain = tagged ? numOrNull(tray?.remain) : null;
        const weight = tagged ? numOrNull(tray?.tray_weight) : null;
        const idName = String(tray?.tray_id_name ?? ''); // e.g. "A19-B00": filament A19, colour B00
        out.push({
          id,
          label: units.length > 1 ? `AMS ${u + 1} · ${slot + 1}` : `Slot ${slot + 1}`,
          type: tray?.tray_type ? String(tray.tray_type) : null,
          color: trayColor(tray?.tray_color),
          remain: remain !== null && remain >= 0 ? remain : null,
          name: tray?.tray_sub_brands ? String(tray.tray_sub_brands) : null,
          active: now === String(id),
          uuid: tagged && hasId(tray?.tray_uuid) ? String(tray.tray_uuid).toUpperCase() : null,
          spoolWeight: weight !== null && weight > 0 ? weight : null,
          profileId: tray?.tray_info_idx ? String(tray.tray_info_idx) : null,
          colorCode: tagged && idName.includes('-') ? idName.split('-')[1] : null,
          bambuName: null,
          filamentId: null,
          spoolName: null,
        });
      }
    }
    // The external holder's settings stay reported after it was last used. With an AMS
    // attached it isn't feeding the printer, so only list it while it's in use.
    const vt = this.raw.vt_tray;
    if (vt && vt.tray_type && (units.length === 0 || now === '254')) {
      out.push({
        id: 254,
        label: 'External spool',
        type: String(vt.tray_type),
        color: trayColor(vt.tray_color),
        remain: null,
        name: vt.tray_sub_brands ? String(vt.tray_sub_brands) : null,
        active: now === '254',
        uuid: hasId(vt.tray_uuid) ? String(vt.tray_uuid).toUpperCase() : null,
        spoolWeight: numOrNull(vt.tray_weight) || null,
        profileId: vt.tray_info_idx ? String(vt.tray_info_idx) : null,
        colorCode: String(vt.tray_id_name ?? '').includes('-') ? String(vt.tray_id_name).split('-')[1] : null,
        bambuName: null,
        filamentId: null,
        spoolName: null,
      });
    }
    return out;
  }

  summary(): PrinterLive {
    const r = this.raw;
    const hasData = this.updatedAt !== null;
    return {
      connected: this.connected,
      error: this.error,
      updatedAt: this.updatedAt ? new Date(this.updatedAt).toISOString() : null,
      state: hasData ? mapState(r.gcode_state) : 'unknown',
      progress: hasData ? this.progress() : null,
      remainingMin: numOrNull(r.mc_remaining_time),
      layer: numOrNull(r.layer_num),
      totalLayers: numOrNull(r.total_layer_num),
      jobName: r.subtask_name ? String(r.subtask_name) : null,
      nozzleTemp: numOrNull(r.nozzle_temper),
      bedTemp: numOrNull(r.bed_temper),
      trays: this.trays(),
    };
  }
}

const links = new Map<number, BambuLink>();

/**
 * (Re)connects every printer with complete connection details; drops removed ones. Only the site owner's:
 * the server connects over its own network, where nobody else may point it at an address.
 */
export function syncLinks(): void {
  const rows = db
    .prepare(
      `SELECT p.id, p.bambu_host, p.bambu_serial, p.bambu_access_code FROM printers p JOIN users u ON u.id = p.maker_id
       WHERE p.active = 1 AND u.role = 'admin' AND p.bambu_host != '' AND p.bambu_serial != '' AND p.bambu_access_code != ''`,
    )
    .all() as { id: number; bambu_host: string; bambu_serial: string; bambu_access_code: string }[];
  const wanted = new Map(rows.map((r) => [r.id, r]));
  for (const [id, link] of links) {
    const w = wanted.get(id);
    if (!w || link.configKey !== `${w.bambu_host}|${w.bambu_serial}|${w.bambu_access_code}`) {
      link.stop();
      links.delete(id);
    }
  }
  for (const [id, w] of wanted) {
    if (links.has(id)) continue;
    const link = new BambuLink(id, w.bambu_host, w.bambu_serial, w.bambu_access_code);
    links.set(id, link);
    link.start();
  }
}

export function liveFor(printerId: number): PrinterLive | null {
  return links.get(printerId)?.summary() ?? null;
}

export function stopAllLinks(): void {
  for (const link of links.values()) link.stop();
  links.clear();
}

/** One-off connection check for the printer form. */
export function testConnection(host: string, serial: string, code: string, timeoutMs = 15_000): Promise<PrinterLive> {
  return new Promise((resolve, reject) => {
    const link = new BambuLink(-1, host, serial, code);
    const done = (fn: () => void) => {
      clearTimeout(timer);
      liveEvents.off('update', onUpdate);
      link.stop();
      fn();
    };
    const onUpdate = (id: number) => {
      if (id !== -1) return;
      const s = link.summary();
      if (s.updatedAt) done(() => resolve(s));
      else if (s.error && !s.connected) done(() => reject(new Error(s.error!)));
    };
    const timer = setTimeout(() => {
      const s = link.summary();
      done(() =>
        reject(new Error(s.connected ? 'Connected, but the printer sent no status. Check the serial number.' : (s.error ?? `No answer from ${host}.`))),
      );
    }, timeoutMs);
    liveEvents.on('update', onUpdate);
    link.start();
  });
}
