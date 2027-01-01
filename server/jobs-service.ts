/**
 * Job lifecycle, shared by the API routes and the live printer tracker so both follow
 * the same rules (filament deduction, printer state, notifications).
 */
import { db, nowIso, tx } from './db.ts';
import { HttpError, badRequest, conflict, num, type Body } from './http.ts';
import { getJob, printerInService, type PlateState } from './repo.ts';
import { notifyAccepted, notifyCancelled, notifyCompleted, notifyFailed, notifyLowStock, notifyPlateStopped, notifyRejected, notifyStarted } from './notify.ts';
import { logSpool, type SpoolChangeResult } from './spools.ts';
import type { Job, JobStatus } from '../shared/types.ts';

/** Every new status also ends a wait for an answer about new details (changes.ts), and starts counting plates from zero. */
function setStatus(id: number, status: JobStatus, extra: Record<string, string | number | null> = {}) {
  const cols = Object.keys(extra);
  db.prepare(`UPDATE jobs SET status = ?, change = NULL, plate_state = NULL, updated_at = ?${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ?`).run(
    status,
    nowIso(),
    ...cols.map((c) => extra[c]),
    id,
  );
}

/** Marks the printer idle once nothing is printing on it any more. */
function releasePrinter(printerId: number | null) {
  if (printerId === null) return;
  const printing = db.prepare("SELECT 1 FROM jobs WHERE printer_id = ? AND status = 'printing'").get(printerId);
  if (!printing) db.prepare("UPDATE printers SET status = 'idle' WHERE id = ? AND status IN ('printing', 'paused')").run(printerId);
}

/**
 * Deducts filament used by a finished or failed job. Explicit `used` grams win;
 * otherwise `fraction` of the estimate is used (1 = all of it, 0 = none).
 */
function deductFilament(job: Job, used: unknown, fraction: number) {
  const given = Array.isArray(used) ? (used as Body[]) : [];
  const low: SpoolChangeResult[] = [];
  const bySpool = new Map<number, number>(); // one history entry per spool, even when it fed several slots
  for (const f of job.filaments) {
    const entry = given.find((u) => Number(u.slot) === f.slot);
    const grams = entry ? num(entry.grams, 'Used grams', { min: 0, max: 100000 }) : Math.round(f.grams * fraction * 10) / 10;
    db.prepare('UPDATE job_filaments SET used_grams = ? WHERE job_id = ? AND slot = ?').run(grams, job.id, f.slot);
    if (f.filamentId !== null && grams > 0) bySpool.set(f.filamentId, (bySpool.get(f.filamentId) ?? 0) + grams);
  }
  for (const [filamentId, grams] of bySpool) {
    const r = logSpool(filamentId, 'print', { delta: -grams, jobId: job.id });
    if (r?.crossedLow) low.push(r);
  }
  return low;
}

/** The person hasn't agreed to the new details yet, so nothing may be printed or charged. */
function requireAnswer(job: Job) {
  if (job.change) throw conflict('This print is waiting for an answer about its new details.');
}

/** The Maker says they'll print it. */
export function acceptJob(job: Job): Job {
  if (job.status !== 'queued') throw conflict('Only waiting requests can be accepted.');
  if (job.acceptedAt) return job;
  requireAnswer(job);
  db.prepare('UPDATE jobs SET accepted_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), job.id);
  const updated = getJob(job.id)!;
  notifyAccepted(updated);
  return updated;
}

export function startJob(job: Job, printerId: number | null): Job {
  if (job.status !== 'queued') throw conflict('Only queued prints can be started.');
  requireAnswer(job);
  const printer = printerInService(printerId, job.maker?.id ?? null);
  if (!printer) throw badRequest('Assign this print to a printer first.');
  // One that's between plates leaves the printer free for another.
  if (db.prepare("SELECT 1 FROM jobs WHERE printer_id = ? AND status = 'printing' AND NOT COALESCE(plate_state ->> 'waiting', 0)").get(printer.id)) {
    throw conflict(`${printer.name} is already printing something. Finish that print first.`);
  }
  tx(() => {
    setStatus(job.id, 'printing', { started_at: nowIso(), printer_id: printer.id, accepted_at: job.acceptedAt ?? nowIso() });
    db.prepare("UPDATE printers SET status = 'printing', busy_until = NULL WHERE id = ?").run(printer.id);
  });
  const updated = getJob(job.id)!;
  notifyStarted(updated, updated.schedule?.endAt ?? null);
  return updated;
}

export function completeJob(job: Job, used: unknown, note: string): Job {
  if (job.status !== 'printing' && job.status !== 'queued') throw conflict('This print is not active.');
  requireAnswer(job);
  const low = tx(() => {
    const l = deductFilament(job, used, 1);
    setStatus(job.id, 'completed', { finished_at: nowIso(), status_note: note });
    releasePrinter(job.printerId);
    return l;
  });
  const updated = getJob(job.id)!;
  notifyCompleted(updated);
  low.forEach(notifyLowStock);
  return updated;
}

export function failJob(job: Job, note: string, used: unknown, opts: { byPrinter?: boolean; usedFraction?: number } = {}): Job {
  if (job.status !== 'printing') throw conflict('Only running prints can be marked as failed.');
  const low = tx(() => {
    const l = deductFilament(job, used, opts.usedFraction ?? 0);
    setStatus(job.id, 'failed', { finished_at: nowIso(), status_note: note });
    releasePrinter(job.printerId);
    return l;
  });
  const updated = getJob(job.id)!;
  notifyFailed(updated, !!opts.byPrinter);
  low.forEach(notifyLowStock);
  return updated;
}

// ---------- requests with several plates ----------

/** What the printer called the request's last plate ('' before the first). */
export function plateName(jobId: number): string {
  const r = db.prepare('SELECT plate_state FROM jobs WHERE id = ?').get(jobId) as { plate_state: string | null } | undefined;
  return r?.plate_state ? (JSON.parse(r.plate_state) as PlateState).name : '';
}

function savePlates(job: Job, change: Partial<PlateState>, note = '') {
  const state: PlateState = { done: job.plates?.done ?? 0, waiting: job.plates?.waiting ?? false, name: plateName(job.id), ...change };
  db.prepare('UPDATE jobs SET plate_state = ?, status_note = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(state), note, nowIso(), job.id);
}

/** The printer started one of the request's plates. */
export function plateStarted(job: Job, name: string): void {
  if (job.plates) savePlates(job, { waiting: false, name: name || plateName(job.id) });
}

/** What the printer runs now isn't the next plate after all. */
export function plateWaiting(job: Job): void {
  if (job.plates && !job.plates.waiting) savePlates(job, { waiting: true });
}

/** The printer finished one of the request's prints. The last one completes it. `waiting`: the next plate hasn't started yet. */
export function finishPlate(job: Job, waiting = true): Job {
  if (!job.plates || job.plates.done + 1 >= job.plates.total) return completeJob(job, undefined, '');
  savePlates(job, { done: job.plates.done + 1, waiting });
  return getJob(job.id)!;
}

/** The printer stopped a plate. The request stays open, so that plate can be printed again; what it used comes off the spools now. */
export function stopPlate(job: Job, progress: number | null): Job {
  const share = (progress ?? 0.5) / (job.plates?.total ?? 1);
  const pct = progress === null ? '' : ` at ${Math.round(progress * 100)}%`;
  const low = tx(() => {
    const bySpool = new Map<number, number>();
    for (const f of job.filaments) if (f.filamentId !== null) bySpool.set(f.filamentId, (bySpool.get(f.filamentId) ?? 0) + f.grams * share);
    const l: SpoolChangeResult[] = [];
    for (const [filamentId, grams] of bySpool) {
      const r = grams >= 0.05 ? logSpool(filamentId, 'print', { delta: -Math.round(grams * 10) / 10, jobId: job.id }) : null;
      if (r?.crossedLow) l.push(r);
    }
    savePlates(job, { waiting: true }, `One plate stopped on the printer${pct}, so it has to be printed again.`);
    return l;
  });
  const updated = getJob(job.id)!;
  notifyPlateStopped(updated);
  low.forEach(notifyLowStock);
  return updated;
}

export function rejectJob(job: Job, note: string): Job {
  if (job.status !== 'queued') throw conflict('Only queued prints can be declined.');
  setStatus(job.id, 'rejected', { finished_at: nowIso(), status_note: note });
  const updated = getJob(job.id)!;
  notifyRejected(updated);
  return updated;
}

export function cancelJob(job: Job, note: string): Job {
  if (job.status !== 'queued') throw conflict('Only prints that have not started yet can be cancelled.');
  setStatus(job.id, 'cancelled', { finished_at: nowIso(), status_note: note });
  const updated = getJob(job.id)!;
  // After new details, the Maker hears about it with the answer (changes.ts).
  if (job.acceptedAt && !job.change) notifyCancelled(updated);
  return updated;
}

export function requeueJob(job: Job): Job {
  if (job.status === 'queued' || job.status === 'printing') throw conflict('This print is already active.');
  if (job.userDeleted) throw conflict('Whoever sent this has deleted their account.');
  db.prepare('UPDATE job_filaments SET used_grams = NULL WHERE job_id = ?').run(job.id);
  // The Maker put it back themselves, so they mean to print it.
  setStatus(job.id, 'queued', { started_at: null, finished_at: null, status_note: '', accepted_at: job.acceptedAt ?? nowIso() });
  return getJob(job.id)!;
}

export function requireJob(id: number): Job {
  const job = getJob(id);
  if (!job) throw new HttpError(404, 'Print not found.');
  return job;
}
