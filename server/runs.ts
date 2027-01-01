/**
 * A Maker's own prints: anything a connected printer runs that isn't a request (sent from Bambu
 * Studio, Handy or MakerWorld). Each one is kept as a run, with the spools the AMS fed it from, so
 * its filament can be taken off those spools. The printer doesn't report grams, so when a run ends
 * it waits for the Maker to count it (prefilled from the last time the same print was counted).
 *
 * Like the request tracker, it only acts on what it sees, and it keeps working across restarts:
 * a run still open when the app starts again is continued, or closed if the printer moved on.
 *
 * Some of these are requests after all: a print opened from MakerWorld has no request number in its
 * name, and plates can have names of their own. While such a request waits, the queue asks the Maker
 * whether the run is that request (unknownPrints), and the answer hands the run to the tracker.
 */
import { db, nowIso, tx } from './db.ts';
import { isBusy, liveEvents, type Transition } from './bambu.ts';
import { liveWithMatches } from './ams.ts';
import { follow, matchQueuedJob, normName, printingOn } from './tracker.ts';
import { finishPlate, plateStarted, requireJob, startJob } from './jobs-service.ts';
import { getJob, listJobs } from './repo.ts';
import { getSettings } from './settings.ts';
import { logSpool } from './spools.ts';
import { badRequest, conflict, notFound, num, type Body } from './http.ts';
import type { Job, PrinterRun, RunSpool, UnknownPrint } from '../shared/types.ts';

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
  /** 1 once the Maker said it's their own print. */
  own: number;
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

/** The print belongs to a request, which the request tracker (or the Maker) takes the filament for. */
function isRequest(t: Transition): boolean {
  // The tracker has seen it first, so a request it recognised is the one the printer is on.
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

// ---------- is it a request after all? ----------

/** Whether the Maker may say that this run is (a plate of) this request. */
function couldBe(run: RunRow, job: Job): boolean {
  if (run.own || run.printer_id === null || job.printerId !== run.printer_id || job.change) return false;
  const printing = run.status === 'running';
  if (!printing && !(run.status === 'to_count' && run.outcome === 'finished')) return false;
  // A request sent after the print started can't be it.
  if (run.started_at && Date.parse(job.createdAt) > Date.parse(run.started_at)) return false;
  if (job.status === 'printing') {
    if (!job.plates) return false;
    return printing ? job.plates.waiting : job.plates.done + (job.plates.waiting ? 0 : 1) < job.plates.total;
  }
  // Files from the queue have the request's number in their name; only MakerWorld prints come without one.
  if (job.status !== 'queued' || !job.makerworld) return false;
  // Two requests can't be printing on one printer, but one that's finished can still be closed.
  return !printingOn(run.printer_id) || (!printing && !job.plates);
}

const alike = (run: RunRow, job: Job): boolean => {
  const name = normName(run.name);
  return !!name && [job.title, job.makerworld?.designTitle ?? '', job.makerworld?.profileTitle ?? ''].map(normName).some((n) => !!n && (name.includes(n) || n.includes(name)));
};

/** Prints without a request that may be one of those waiting for this Maker, newest first. */
export function unknownPrints(makerId: number): UnknownPrint[] {
  if (!getSettings().autoTrack) return [];
  const runs = db
    .prepare(
      `SELECT r.*, p.name AS printer_name FROM printer_runs r JOIN printers p ON p.id = r.printer_id
       WHERE p.maker_id = ? AND r.own = 0 AND (r.status = 'running' OR (r.status = 'to_count' AND r.outcome = 'finished')) ORDER BY r.id DESC LIMIT 20`,
    )
    .all(makerId) as unknown as RunRow[];
  if (!runs.length) return [];
  // In the order they're printed: a request that has started first, then the queue.
  const jobs = listJobs({ makerId, statuses: ['printing', 'queued'] }).sort((a, b) => Number(b.status === 'printing') - Number(a.status === 'printing') || a.id - b.id);
  return runs
    .map((run) => ({
      runId: run.id,
      printerName: run.printer_name ?? '',
      name: run.name,
      printing: run.status === 'running',
      jobs: jobs
        .filter((j) => couldBe(run, j))
        .sort((a, b) => Number(alike(run, b)) - Number(alike(run, a)))
        .map((j) => ({ id: j.id, title: j.title, userName: j.userName, nextPlate: j.status === 'printing' })),
    }))
    .filter((r) => r.jobs.length > 0);
}

/** The run was the request's: the request gets its times and its filament, so there's nothing to count here. */
function giveTo(run: RunRow, jobId: number): void {
  let job = requireJob(jobId);
  const began = job.status === 'queued';
  if (run.status === 'running') {
    if (began) job = startJob(job, run.printer_id);
    follow(job, run.name);
  } else {
    if (began && job.plates) job = startJob(job, run.printer_id);
    if (job.plates?.waiting || began) plateStarted(job, run.name);
    const waiting = began || !!job.plates?.waiting;
    job = finishPlate(requireJob(jobId), waiting);
    if (job.status === 'completed') db.prepare('UPDATE jobs SET finished_at = COALESCE(?, finished_at) WHERE id = ?').run(run.ended_at, jobId);
  }
  if (began && run.started_at) db.prepare('UPDATE jobs SET started_at = ? WHERE id = ?').run(run.started_at, jobId);
  db.prepare("UPDATE printer_runs SET status = 'skipped' WHERE id = ?").run(run.id);
}

/** The Maker says which request a run is, or that it's their own print (null). */
export function answerUnknown(makerId: number, runId: number, jobId: number | null): Job | null {
  const run = requireRun(makerId, runId);
  if (jobId === null) {
    db.prepare('UPDATE printer_runs SET own = 1 WHERE id = ?').run(run.id);
    return null;
  }
  // Only requests on the run's own printer can be it, so never another Maker's.
  if (!couldBe(run, requireJob(jobId))) throw conflict("That print can't be this request any more. Reload the page to see what changed.");
  giveTo(run, jobId);
  // Its other plates have the same name, so they don't need an answer of their own.
  const name = normName(run.name);
  const others = db.prepare("SELECT * FROM printer_runs WHERE printer_id = ? AND own = 0 AND status IN ('running', 'to_count') ORDER BY id").all(run.printer_id) as unknown as RunRow[];
  for (const other of others) {
    const job = getJob(jobId);
    if (name && job?.status === 'printing' && normName(other.name) === name && couldBe(other, job)) giveTo(other, jobId);
  }
  return getJob(jobId);
}

/** The Maker starts a request in the queue. If the printer is already printing something Tridi couldn't place, that's it. */
export function startByHand(job: Job, printerId: number | null): Job {
  const started = startJob(job, printerId);
  const live = liveWithMatches(started.printerId!);
  if (!live?.connected || !isBusy(live.state)) return started;
  const run = openRun(started.printerId!);
  if (run && (run.own || (run.started_at && Date.parse(job.createdAt) > Date.parse(run.started_at)))) return started;
  follow(started, run?.name ?? live.jobName);
  if (run) {
    db.prepare("UPDATE printer_runs SET status = 'skipped' WHERE id = ?").run(run.id);
    if (run.started_at) db.prepare('UPDATE jobs SET started_at = ? WHERE id = ?').run(run.started_at, job.id);
  }
  return getJob(job.id)!;
}

// ---------- for the Maker ----------

/** Grams per spool the last time the same Maker counted a finished print with this name. */
function lastTime(run: RunRow, spools: RunSpool[]): number[] | null {
  if (!run.name || run.outcome === 'stopped') return null;
  const prev = db
    .prepare(
      `SELECT r.spools FROM printer_runs r JOIN printers p ON p.id = r.printer_id
       WHERE r.status = 'counted' AND r.outcome = 'finished' AND r.name = ? AND r.id != ?
         AND p.maker_id = (SELECT maker_id FROM printers WHERE id = ?)
       ORDER BY r.id DESC LIMIT 1`,
    )
    .get(run.name, run.id, run.printer_id) as { spools: string } | undefined;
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
export function pendingRuns(makerId: number): PrinterRun[] {
  const rows = db
    .prepare(
      `SELECT r.*, p.name AS printer_name FROM printer_runs r JOIN printers p ON p.id = r.printer_id
       WHERE p.maker_id = ? AND r.status IN ('running', 'to_count') ORDER BY r.id DESC LIMIT 50`,
    )
    .all(makerId) as unknown as RunRow[];
  return rows.map(toRun);
}

function requireRun(makerId: number, id: number): RunRow {
  const run = db.prepare('SELECT r.* FROM printer_runs r JOIN printers p ON p.id = r.printer_id WHERE r.id = ? AND p.maker_id = ?').get(id, makerId) as RunRow | undefined;
  if (!run) throw notFound('That print is not in the list any more.');
  if (run.status === 'counted' || run.status === 'skipped') throw conflict('That print has already been counted.');
  return run;
}

/** Takes what the Maker counted off their spools: items = [{ filamentId, grams }], in the run's spool order. */
export function countRun(makerId: number, id: number, items: Body[]): void {
  const run = requireRun(makerId, id);
  if (items.length > 16) throw badRequest('That is too many spools for one print.');
  const known = parseSpools(run.spools);
  const counted: RunSpool[] = [];
  const bySpool = new Map<number, number>();
  items.forEach((item, i) => {
    const grams = num(item.grams, 'Grams', { min: 0, max: 20000 });
    const filamentId = item.filamentId === null || item.filamentId === undefined || item.filamentId === '' ? null : num(item.filamentId, 'Spool', { int: true, min: 1 });
    if (grams > 0 && filamentId === null) throw badRequest('Pick the spool for each amount.');
    if (filamentId !== null && !db.prepare('SELECT 1 FROM filaments WHERE id = ? AND maker_id = ?').get(filamentId, makerId)) throw notFound('Spool not found.');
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
export function skipRun(makerId: number, id: number): void {
  const run = requireRun(makerId, id);
  db.prepare("UPDATE printer_runs SET status = 'skipped', ended_at = COALESCE(ended_at, ?) WHERE id = ?").run(nowIso(), run.id);
}
