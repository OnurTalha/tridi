/**
 * The owner's own prints: anything a connected printer runs that isn't a request (sent from Bambu
 * Studio, Handy or MakerWorld). Each one is kept as a run, with the spools the AMS fed it from, so
 * its filament can be taken off those spools. The printer doesn't report grams, so when a run ends
 * it waits for the owner to count it (prefilled from the last time the same print was counted).
 *
 * Like the request tracker, it only acts on what it sees, and it keeps working across restarts:
 * a run still open when the app starts again is continued, or closed if the printer moved on.
 */
import { db, nowIso, tx } from './db.ts';
import { isBusy, liveEvents, type Transition } from './bambu.ts';
import { liveWithMatches } from './ams.ts';
import { matchQueuedJob, printingOn } from './tracker.ts';
import { logSpool } from './spools.ts';
import { badRequest, conflict, notFound, num, type Body } from './http.ts';
import type { PrinterRun, RunSpool } from '../shared/types.ts';

interface RunRow {
  id: number;
  printer_id: number | null;
  printer_name?: string | null;
  name: string;
  file: string;
  started_at: string | null;
  ended_at: string | null;
  outcome: 'finished' | 'stopped' | null;
  progress: number | null;
  status: PrinterRun['status'];
  spools: string;
}

const parseSpools = (s: string): RunSpool[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

function openRun(printerId: number): RunRow | undefined {
  return db.prepare("SELECT * FROM printer_runs WHERE printer_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1").get(printerId) as
    | RunRow
    | undefined;
}

/** The print belongs to a request, which the request tracker (or the owner) takes the filament for. */
function isRequest(t: Transition): boolean {
  return !!(printingOn(t.printerId) ?? matchQueuedJob(t.printerId, t.jobName) ?? matchQueuedJob(t.printerId, t.fileName));
}

function endRun(run: RunRow, outcome: 'finished' | 'stopped', progress: number | null) {
  db.prepare("UPDATE printer_runs SET status = 'to_count', ended_at = ?, outcome = ?, progress = ? WHERE id = ?").run(nowIso(), outcome, progress, run.id);
}

function onTransition(t: Transition) {
  if (t.printerId < 0) return;
  const name = t.jobName || t.fileName || '';
  const busy = isBusy(t.to);
  const open = openRun(t.printerId);
  if (open) {
    // Still the same print, also when the app reconnects after a restart.
    if (busy && !t.jobChanged && open.name === name) return;
    if (busy) {
      // Another print replaced it before the app saw it end.
      endRun(open, (open.progress ?? 0) >= 0.99 ? 'finished' : 'stopped', open.progress);
    } else {
      endRun(open, t.to === 'finished' ? 'finished' : 'stopped', t.to === 'finished' ? 1 : (t.progress ?? open.progress));
    }
  }
  const started = busy && (t.from === null || !isBusy(t.from) || t.jobChanged);
  if (!started || isRequest(t)) return;
  db.prepare('INSERT INTO printer_runs (printer_id, name, file, started_at, progress) VALUES (?, ?, ?, ?, ?)').run(
    t.printerId,
    name,
    t.fileName ?? '',
    t.from === null ? null : nowIso(),
    t.progress,
  );
}

const sameSpool = (s: RunSpool, filamentId: number | null, label: string, color: string | null, type: string | null) =>
  filamentId !== null ? s.filamentId === filamentId : s.filamentId === null && s.label === label && s.color === color && s.type === type;

/** While a run prints, remembers every spool the AMS feeds it from, and its progress. */
function onUpdate(printerId: number) {
  if (printerId < 0) return;
  const run = openRun(printerId);
  if (!run) return;
  const live = liveWithMatches(printerId);
  if (!live?.connected || !isBusy(live.state)) return;
  const spools = parseSpools(run.spools);
  let changed = false;
  const tray = live.trays.find((tr) => tr.active);
  if (tray && (tray.type || tray.color) && !spools.some((s) => sameSpool(s, tray.filamentId, tray.label, tray.color, tray.type))) {
    spools.push({ filamentId: tray.filamentId, label: tray.label, type: tray.type, color: tray.color });
    changed = true;
  }
  if (changed || (live.progress !== null && live.progress !== run.progress)) {
    db.prepare('UPDATE printer_runs SET spools = ?, progress = ? WHERE id = ?').run(JSON.stringify(spools), live.progress ?? run.progress, run.id);
  }
}

export function startRunTracker(): void {
  liveEvents.on('transition', (t: Transition) => {
    try {
      onTransition(t);
    } catch (err) {
      console.error('[runs]', err);
    }
  });
  liveEvents.on('update', (id: number) => {
    try {
      onUpdate(id);
    } catch (err) {
      console.error('[runs]', err);
    }
  });
}

// ---------- for the owner ----------

/** Grams per spool the last time a finished print with this name was counted. */
function lastTime(run: RunRow, spools: RunSpool[]): number[] | null {
  if (!run.name || run.outcome === 'stopped') return null;
  const prev = db
    .prepare("SELECT spools FROM printer_runs WHERE status = 'counted' AND outcome = 'finished' AND name = ? AND id != ? ORDER BY id DESC LIMIT 1")
    .get(run.name, run.id) as { spools: string } | undefined;
  if (!prev) return null;
  const grams = parseSpools(prev.spools).map((s) => s.grams ?? 0);
  const n = Math.max(1, spools.length);
  if (grams.length === n) return grams;
  if (n === 1 && grams.length) return [Math.round(grams.reduce((a, b) => a + b, 0) * 10) / 10];
  return null;
}

function toRun(r: RunRow): PrinterRun {
  const spools = parseSpools(r.spools);
  return {
    id: r.id,
    printerId: r.printer_id,
    printerName: r.printer_name ?? null,
    name: r.name,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    outcome: r.outcome,
    progress: r.progress,
    status: r.status,
    spools,
    lastTime: r.status === 'to_count' ? lastTime(r, spools) : null,
  };
}

/** Own prints still printing or waiting to be counted, newest first. */
export function pendingRuns(): PrinterRun[] {
  const rows = db
    .prepare(
      `SELECT r.*, p.name AS printer_name FROM printer_runs r LEFT JOIN printers p ON p.id = r.printer_id
       WHERE r.status IN ('running', 'to_count') ORDER BY r.id DESC LIMIT 50`,
    )
    .all() as unknown as RunRow[];
  return rows.map(toRun);
}

function requireRun(id: number): RunRow {
  const run = db.prepare('SELECT * FROM printer_runs WHERE id = ?').get(id) as RunRow | undefined;
  if (!run) throw notFound('That print is not in the list any more.');
  if (run.status === 'counted' || run.status === 'skipped') throw conflict('That print has already been counted.');
  return run;
}

/** Takes what the owner counted off the spools: items = [{ filamentId, grams }], in the run's spool order. */
export function countRun(id: number, items: Body[]): void {
  const run = requireRun(id);
  if (items.length > 16) throw badRequest('That is too many spools for one print.');
  const known = parseSpools(run.spools);
  const counted: RunSpool[] = [];
  const bySpool = new Map<number, number>();
  items.forEach((item, i) => {
    const grams = num(item.grams, 'Grams', { min: 0, max: 20000 });
    const filamentId = item.filamentId === null || item.filamentId === undefined || item.filamentId === '' ? null : num(item.filamentId, 'Spool', { int: true, min: 1 });
    if (grams > 0 && filamentId === null) throw badRequest('Pick the spool for each amount.');
    if (filamentId !== null && !db.prepare('SELECT 1 FROM filaments WHERE id = ?').get(filamentId)) throw notFound('Spool not found.');
    if (filamentId !== null && grams > 0) bySpool.set(filamentId, (bySpool.get(filamentId) ?? 0) + grams);
    const seen = known[i];
    counted.push({ filamentId, label: seen?.label ?? '', type: seen?.type ?? null, color: seen?.color ?? null, grams });
  });
  if (!bySpool.size) throw badRequest('Enter the grams used, or skip this print.');
  tx(() => {
    for (const [filamentId, grams] of bySpool) logSpool(filamentId, 'own', { delta: -grams, runId: run.id, note: run.name });
    db.prepare("UPDATE printer_runs SET status = 'counted', spools = ?, ended_at = COALESCE(ended_at, ?) WHERE id = ?").run(
      JSON.stringify(counted),
      nowIso(),
      run.id,
    );
  });
}

/** Leaves the spools as they are (e.g. it was a request after all). */
export function skipRun(id: number): void {
  const run = requireRun(id);
  db.prepare("UPDATE printer_runs SET status = 'skipped', ended_at = COALESCE(ended_at, ?) WHERE id = ?").run(nowIso(), run.id);
}
