/**
 * New details for a request: when the Maker finds another time, filament or price than the one the
 * person agreed to, they send the new numbers and the person decides. Until then the request stays
 * in the queue with its old numbers and can't be started. It ends when the person answers, when the
 * Maker takes it back, or when the request itself is declined or cancelled.
 */
import { db, nowIso, tx } from './db.ts';
import { badRequest, conflict, num, optStr, type Body } from './http.ts';
import { getFilament, getJob, getPrinter } from './repo.ts';
import { costOf, filamentCost } from './estimate.ts';
import { getMakerSettings } from './settings.ts';
import { cancelJob } from './jobs-service.ts';
import { notifyChange, notifyChangeAnswered, notifyChangeWithdrawn } from './notify.ts';
import type { CostBreakdown, Job, JobChange } from '../shared/types.ts';

export interface PrintNumbers {
  timeS: number;
  grams: number;
  filaments: { slot: number; grams: number }[];
}

/** The time and grams per filament the Maker typed in, for all copies together. */
export function readNumbers(job: Job, v: unknown): PrintNumbers {
  const b = (v && typeof v === 'object' ? v : {}) as Body;
  const given = Array.isArray(b.filaments) ? (b.filaments as Body[]) : [];
  const filaments = job.filaments.map((f) => ({
    slot: f.slot,
    grams: num(given.find((g) => Number(g?.slot) === f.slot)?.grams, 'Filament', { min: 0, max: 100_000 }),
  }));
  const grams = filaments.reduce((s, f) => s + f.grams, 0);
  if (grams <= 0) throw badRequest('Enter how much filament the print uses.');
  return { timeS: Math.round(num(b.timeS, 'Print time', { min: 60, max: 1000 * 3600 })), grams, filaments };
}

/** What a print with these numbers costs with its Maker's rates of today. */
export function costFor(job: Job, n: PrintNumbers): CostBreakdown {
  const app = getMakerSettings(job.maker?.id ?? null);
  let material = 0;
  for (const f of job.filaments) {
    const spool = f.filamentId === null ? null : getFilament(f.filamentId);
    if (!spool) {
      // A spool that was removed has no price any more: go by what the filament cost at first.
      material = job.estGrams > 0 ? (job.cost.material * n.grams) / job.estGrams : 0;
      break;
    }
    material += filamentCost(n.filaments.find((x) => x.slot === f.slot)!.grams, spool.costPerKg, app);
  }
  return costOf(material, n.timeS, job.printerId === null ? null : getPrinter(job.printerId), app);
}

function save(jobId: number, change: JobChange | null) {
  db.prepare('UPDATE jobs SET change = ?, updated_at = ? WHERE id = ?').run(change && JSON.stringify(change), nowIso(), jobId);
}

/** Sends new details to the person (again, when they haven't answered the last ones yet). */
export function sendChange(job: Job, b: Body): Job {
  if (job.status !== 'queued') throw conflict('Only prints that have not started yet can get new details.');
  const n = readNumbers(job, b);
  const price = Math.round(num(b.price, 'Price', { min: 0, max: 1_000_000 }) * 100) / 100;
  const note = optStr(b.note, 'Message', 1000);
  const same =
    Math.round(n.timeS / 60) === Math.round(job.estTimeS / 60) &&
    job.filaments.every((f) => Math.abs(f.grams - n.filaments.find((x) => x.slot === f.slot)!.grams) < 0.01) &&
    Math.abs(price - job.price) < 0.005;
  if (same && !note) throw badRequest('Change a number or write a message first.');
  const change: JobChange = { ...n, price, note, sentAt: nowIso(), emailed: true };
  save(job.id, change);
  const updated = getJob(job.id)!;
  change.emailed = notifyChange(updated, () => {
    // The mail server refused it later on: say so in the queue, unless this isn't the question any more.
    const now = getJob(job.id)?.change;
    if (now?.sentAt === change.sentAt) save(job.id, { ...now, emailed: false });
  });
  if (change.emailed) return updated;
  save(job.id, change);
  return getJob(job.id)!;
}

/** The Maker takes the new details back; the request goes on as it was sent. */
export function withdrawChange(job: Job): Job {
  if (!job.change) throw conflict('There are no new details to take back.');
  save(job.id, null);
  const updated = getJob(job.id)!;
  notifyChangeWithdrawn(updated);
  return updated;
}

/** The person's answer. `sentAt` says which details they saw, in case the Maker has sent others since. */
export function answerChange(job: Job, accept: boolean, sentAt: unknown): Job {
  const change = job.change;
  if (!change) throw conflict('These details are no longer waiting for your answer.');
  if (change.sentAt !== sentAt) throw conflict('The details changed again. Please check the new ones first.');
  if (!accept) {
    const cancelled = cancelJob(job, 'Cancelled after getting new details.');
    notifyChangeAnswered(cancelled, false);
    return cancelled;
  }
  tx(() => {
    db.prepare("UPDATE jobs SET est_time_s = ?, est_grams = ?, price = ?, cost = ?, estimate_source = 'owner', change = NULL, accepted_at = ?, updated_at = ? WHERE id = ?").run(
      change.timeS,
      change.grams,
      change.price,
      JSON.stringify(costFor(job, change)),
      job.acceptedAt ?? nowIso(), // both sides agree to these
      nowIso(),
      job.id,
    );
    for (const f of change.filaments) db.prepare('UPDATE job_filaments SET grams = ? WHERE job_id = ? AND slot = ?').run(f.grams, job.id, f.slot);
  });
  const updated = getJob(job.id)!;
  notifyChangeAnswered(updated, true);
  return updated;
}
