import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.ts';
import { UPLOAD_DIR } from './config.ts';
import { computeSchedule, type Schedule } from './schedule.ts';
import { loadedSpools } from './ams.ts';
import { usageBySpool } from './spools.ts';
import type {
  CostBreakdown,
  EstimateSource,
  Filament,
  Job,
  JobChange,
  JobFilament,
  JobStatus,
  ModelAnalysis,
  ModelFormat,
  Printer,
  PrinterStatus,
  PrintSettings,
} from '../shared/types.ts';
import { isOtherPrinter, versionFor } from '../shared/printer-model.ts';

/** Where a request with several plates is, as stored in jobs.plate_state. */
export interface PlateState {
  done: number;
  /** The printer still has to start the next plate. */
  waiting: boolean;
  /** What the printer called the last plate. The next one has the same name, apart from its number. */
  name: string;
}

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0);
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const textOrNull = (v: unknown) => (v === null || v === undefined ? null : String(v));

export const uploadDir = (id: string) => path.join(UPLOAD_DIR, id);

// ---------- printers ----------

export function toPrinter(r: Row): Printer {
  return {
    id: num(r.id),
    name: text(r.name),
    model: text(r.model),
    status: text(r.status) as PrinterStatus,
    buildX: num(r.build_x),
    buildY: num(r.build_y),
    buildZ: num(r.build_z),
    nozzle: num(r.nozzle),
    maxColors: num(r.max_colors),
    flowRate: num(r.flow_rate),
    powerWatts: num(r.power_watts),
    hourlyRate: num(r.hourly_rate),
    busyUntil: textOrNull(r.busy_until),
    notes: text(r.notes),
    active: num(r.active) === 1,
    bedType: text(r.bed_type) || 'Textured PEI Plate',
    connection:
      text(r.bambu_host) || text(r.bambu_serial)
        ? { host: text(r.bambu_host), serial: text(r.bambu_serial), hasAccessCode: text(r.bambu_access_code) !== '' }
        : null,
  };
}

export function listPrinters(includeInactive = false): Printer[] {
  const rows = db.prepare(`SELECT * FROM printers ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY id`).all();
  return rows.map(toPrinter);
}

export function getPrinter(id: number): Printer | null {
  const r = db.prepare('SELECT * FROM printers WHERE id = ?').get(id);
  return r ? toPrinter(r) : null;
}

// ---------- filaments ----------

/** Grams promised to queued/printing jobs, per spool. While new details wait for an answer, the larger of the two amounts. */
export function reservedGrams(): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT jf.filament_id AS id,
              SUM(MAX(jf.grams, COALESCE((SELECT n.value ->> 'grams' FROM json_each(j.change, '$.filaments') n WHERE n.value ->> 'slot' = jf.slot), 0))) AS grams
       FROM job_filaments jf JOIN jobs j ON j.id = jf.job_id
       WHERE j.status IN ('queued', 'printing') AND jf.filament_id IS NOT NULL
       GROUP BY jf.filament_id`,
    )
    .all() as { id: number; grams: number }[];
  return new Map(rows.map((r) => [r.id, r.grams]));
}

type Usage = ReturnType<typeof usageBySpool>;

function toFilament(r: Row, reserved: Map<number, number>, loaded: Map<number, string>, usage: Usage): Filament {
  const id = num(r.id);
  const remaining = num(r.remaining);
  const spares = num(r.spares);
  const onHand = Math.round((remaining + spares * num(r.spool_weight)) * 10) / 10;
  const res = Math.round((reserved.get(id) ?? 0) * 10) / 10;
  const used = usage.get(id);
  return {
    id,
    material: text(r.material),
    brand: text(r.brand),
    colorName: text(r.color_name),
    colorHex: text(r.color_hex),
    spoolWeight: num(r.spool_weight),
    remaining,
    spares,
    onHand,
    reserved: res,
    available: Math.round((onHand - res) * 10) / 10,
    emptyWeight: r.empty_weight === null || r.empty_weight === undefined ? null : num(r.empty_weight),
    costPerKg: num(r.cost_per_kg),
    density: num(r.density),
    diameter: num(r.diameter),
    notes: text(r.notes),
    shopUrl: text(r.shop_url),
    active: num(r.active) === 1,
    loadedIn: loaded.get(id) ?? null,
    used30d: used?.used30d ?? 0,
    lastUsedAt: used?.lastUsedAt ?? null,
  };
}

export function listFilaments(includeInactive = false): Filament[] {
  const reserved = reservedGrams();
  const loaded = loadedSpools();
  const usage = usageBySpool();
  const rows = db
    .prepare(`SELECT * FROM filaments ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY material, color_name`)
    .all();
  return rows.map((r) => toFilament(r, reserved, loaded, usage));
}

export function getFilament(id: number): Filament | null {
  const r = db.prepare('SELECT * FROM filaments WHERE id = ?').get(id);
  return r ? toFilament(r, reservedGrams(), new Map(), usageBySpool()) : null;
}

// ---------- jobs ----------

export interface JobFilter {
  userId?: number;
  statuses?: JobStatus[];
  ids?: number[];
  limit?: number;
}

function toPlates(total: number, state: unknown): Job['plates'] {
  if (total <= 1) return null;
  const s = state ? (JSON.parse(text(state)) as PlateState) : null;
  return { total, done: s?.done ?? 0, waiting: s?.waiting ?? false };
}

export function listJobs(filter: JobFilter = {}, schedule: Schedule = computeSchedule()): Job[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.userId !== undefined) {
    where.push('j.user_id = ?');
    params.push(filter.userId);
  }
  if (filter.statuses?.length) {
    where.push(`j.status IN (${filter.statuses.map(() => '?').join(', ')})`);
    params.push(...filter.statuses);
  }
  if (filter.ids?.length) {
    where.push(`j.id IN (${filter.ids.map(() => '?').join(', ')})`);
    params.push(...filter.ids);
  }
  const rows = db
    .prepare(
      `SELECT j.*, u.name AS user_name, p.name AS printer_name, p.model AS printer_model, p.nozzle AS printer_nozzle, up.filename, up.format,
              CASE WHEN up.format = 'makerworld' THEN up.analysis END AS mw_analysis
       FROM jobs j
       JOIN users u ON u.id = j.user_id
       JOIN uploads up ON up.id = j.upload_id
       LEFT JOIN printers p ON p.id = j.printer_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY j.id DESC
       LIMIT ${Math.max(1, Math.min(filter.limit ?? 500, 2000))}`,
    )
    .all(...params);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => num(r.id));
  const filamentRows = db
    .prepare(`SELECT * FROM job_filaments WHERE job_id IN (${ids.map(() => '?').join(', ')}) ORDER BY slot`)
    .all(...ids);
  const filamentsByJob = new Map<number, JobFilament[]>();
  for (const f of filamentRows) {
    const list = filamentsByJob.get(num(f.job_id)) ?? [];
    list.push({
      slot: num(f.slot),
      filamentId: f.filament_id === null ? null : num(f.filament_id),
      material: text(f.material),
      colorName: text(f.color_name),
      colorHex: text(f.color_hex),
      grams: num(f.grams),
      usedGrams: f.used_grams === null ? null : num(f.used_grams),
    });
    filamentsByJob.set(num(f.job_id), list);
  }

  return rows.map((r) => {
    const id = num(r.id);
    const uploadId = text(r.upload_id);
    const estimateSource = (['sliced', 'slicer', 'makerworld', 'owner'].includes(text(r.estimate_source)) ? text(r.estimate_source) : 'geometry') as EstimateSource;
    const makerworld = r.mw_analysis ? ((JSON.parse(text(r.mw_analysis)) as ModelAnalysis).makerworld ?? null) : null;
    const model = text(r.printer_model);
    const forOther = isOtherPrinter(makerworld?.printer, model) && !versionFor(makerworld?.versions, { model, nozzle: num(r.printer_nozzle) });
    return {
      id,
      userId: num(r.user_id),
      userName: text(r.user_name),
      uploadId,
      filename: text(r.filename),
      format: text(r.format) as ModelFormat,
      hasThumbnail: fs.existsSync(path.join(uploadDir(uploadId), 'thumbnail.png')),
      printerId: r.printer_id === null ? null : num(r.printer_id),
      printerName: textOrNull(r.printer_name),
      title: text(r.title),
      notes: text(r.notes),
      sourceUrl: text(r.source_url),
      settings: JSON.parse(text(r.settings)) as PrintSettings,
      quantity: num(r.quantity),
      estTimeS: num(r.est_time_s),
      estGrams: num(r.est_grams),
      estimateSource,
      approximate: estimateSource === 'geometry' || (estimateSource === 'makerworld' && forOther),
      hasSlicedFile: !!r.slice_key && fs.existsSync(path.join(uploadDir(uploadId), 'slices', text(r.slice_key), 'out.gcode.3mf')),
      cost: JSON.parse(text(r.cost)) as CostBreakdown,
      price: num(r.price),
      status: text(r.status) as JobStatus,
      statusNote: text(r.status_note),
      paid: num(r.paid) === 1,
      createdAt: text(r.created_at),
      startedAt: textOrNull(r.started_at),
      finishedAt: textOrNull(r.finished_at),
      filaments: filamentsByJob.get(id) ?? [],
      makerworld,
      schedule: schedule.jobs.get(id) ?? null,
      change: r.change ? (JSON.parse(text(r.change)) as JobChange) : null,
      plates: toPlates(num(r.plates), r.plate_state),
    } satisfies Job;
  });
}

export function getJob(id: number): Job | null {
  return listJobs({ ids: [id] })[0] ?? null;
}
