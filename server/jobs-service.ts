/**
 * Job lifecycle, shared by the API routes and the live printer tracker so both follow
 * the same rules (filament deduction, printer state, notifications).
 */
import { db, nowIso, tx } from './db.ts';
import { HttpError, badRequest, conflict, num, type Body } from './http.ts';
import { getJob, getPrinter } from './repo.ts';
import { notifyCompleted, notifyFailed, notifyLowStock, notifyRejected, notifyStarted } from './notify.ts';
import { logSpool } from './spools.ts';
import type { Job, JobStatus } from '../shared/types.ts';

/** Every new status also ends a wait for an answer about new details (changes.ts). */
function setStatus(id: number, status: JobStatus, extra: Record<string, string | number | null> = {}) {
  const cols = Object.keys(extra);
  db.prepare(`UPDATE jobs SET status = ?, change = NULL, updated_at = ?${cols.map((c) => `, ${c} = ?`).join('')} WHERE id = ?`).run(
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
  const low: { colorName: string; material: string; remaining: number }[] = [];
  const bySpool = new Map<number, number>(); // one history entry per spool, even when it fed several slots
  for (const f of job.filaments) {
    const entry = given.find((u) => Number(u.slot) === f.slot);
    const grams = entry ? num(entry.grams, 'Used grams', { min: 0, max: 100000 }) : Math.round(f.grams * fraction * 10) / 10;
    db.prepare('UPDATE job_filaments SET used_grams = ? WHERE job_id = ? AND slot = ?').run(grams, job.id, f.slot);
    if (f.filamentId !== null && grams > 0) bySpool.set(f.filamentId, (bySpool.get(f.filamentId) ?? 0) + grams);
  }
  for (const [filamentId, grams] of bySpool) {
    const r = logSpool(filamentId, 'print', { delta: -grams, jobId: job.id });
    if (r?.crossedLow) low.push({ colorName: r.colorName, material: r.material, remaining: r.after });
  }
  return low;
}

/** The person hasn't agreed to the new details yet, so nothing may be printed or charged. */
function requireAnswer(job: Job) {
  if (job.change) throw conflict('This print is waiting for an answer about its new details.');
}

export function startJob(job: Job, printerId: number | null): Job {
  if (job.status !== 'queued') throw conflict('Only queued prints can be started.');
  requireAnswer(job);
  const printer = printerId ? getPrinter(printerId) : null;
  if (!printer || !printer.active) throw badRequest('Assign this print to a printer first.');
  if (db.prepare("SELECT 1 FROM jobs WHERE printer_id = ? AND status = 'printing'").get(printer.id)) {
    throw conflict(`${printer.name} is already printing something. Finish that print first.`);
  }
  tx(() => {
    setStatus(job.id, 'printing', { started_at: nowIso(), printer_id: printer.id });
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
  return getJob(job.id)!;
}

export function requeueJob(job: Job): Job {
  if (job.status === 'queued' || job.status === 'printing') throw conflict('This print is already active.');
  db.prepare('UPDATE job_filaments SET used_grams = NULL WHERE job_id = ?').run(job.id);
  setStatus(job.id, 'queued', { started_at: null, finished_at: null, status_note: '' });
  return getJob(job.id)!;
}

export function requireJob(id: number): Job {
  const job = getJob(id);
  if (!job) throw new HttpError(404, 'Print not found.');
  return job;
}
