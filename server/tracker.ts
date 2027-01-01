/**
 * Turns live printer transitions into job updates (when "autoTrack" is on):
 *  - a print starts on the printer → the matching queued job starts
 *    (matched by a "PD<id>" tag in the file/job name, or an exact name match)
 *  - the printer finishes → the running job completes and its filament is deducted
 *  - the printer fails/cancels → the running job is marked failed (partial filament deducted)
 *
 * A job with several plates is several prints on the printer. It stays open until the last one is
 * done; a stopped plate is printed again. Between plates, a print with another name isn't taken for
 * the next plate: the Maker is asked (runs.ts), as for a MakerWorld print whose name doesn't match.
 *
 * Only transitions we actually observe are acted on, so a restart never closes jobs by guesswork.
 */
import { db, nowIso } from './db.ts';
import { isBusy, liveEvents, type Transition } from './bambu.ts';
import { getSettings } from './settings.ts';
import { getPrinter, listJobs } from './repo.ts';
import { failJob, finishPlate, plateName, plateStarted, plateWaiting, startJob, stopPlate } from './jobs-service.ts';
import type { Job } from '../shared/types.ts';

/** App jobs we have seen running on their printer. */
const watched = new Set<number>();

/** A print's name without its file type, plate number, accents, spaces and signs. '' when nothing else is left. */
export const normName = (s: string) =>
  s
    .replace(/(\.gcode)?\.(3mf|stl|obj|gcode)$/i, '')
    .replace(/[_\s-]*plate[_\s-]*\d+$/i, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // ignore accents: ş → s, ğ → g, é → e
    .replace(/ı/g, 'i') // Turkish dotless i (I lowercases to i)
    .replace(/[^\p{L}\p{N}]/gu, ''); // keep letters in any script (咖啡…)

export function jobTag(id: number): string {
  return `PD${id}`;
}

const startedOn = (printerId: number) => listJobs({ statuses: ['printing'] }).filter((j) => j.printerId === printerId);

/** The job the printer is on. One that's between plates isn't, so another can print meanwhile. */
export const printingOn = (printerId: number): Job | null => startedOn(printerId).find((j) => !j.plates?.waiting) ?? null;

/** The request number in a print's name. "PD12 Dragon", "PD12_dragon_plate_1": it may be followed by an underscore, which \b misses. */
function tagIn(name: string): number | null {
  const m = name.match(/(?:^|[^a-z0-9])PD-?(\d+)(?!\d)/i);
  return m ? Number(m[1]) : null;
}

export function matchQueuedJob(printerId: number, jobName: string | null): Job | null {
  const makerId = getPrinter(printerId)?.makerId;
  if (!jobName || makerId === undefined) return null;
  const queued = listJobs({ makerId, statuses: ['queued'] });
  const tag = tagIn(jobName);
  const tagged = tag === null ? undefined : queued.find((j) => j.id === tag);
  if (tagged) return tagged;
  const want = normName(jobName);
  if (!want) return null;
  const hits = queued.filter((j) => j.printerId === printerId && (normName(j.filename) === want || normName(j.title) === want));
  return hits.length === 1 ? hits[0] : null;
}

/** Whether a print is another plate of a job that has started, going by its number or name. */
function isPlateOf(job: Job, t: Transition): boolean {
  const names = [t.jobName, t.fileName].filter((n): n is string => !!n);
  const tag = names.map(tagIn).find((n) => n !== null);
  if (tag !== undefined) return tag === job.id;
  const known = [plateName(job.id), job.title, job.filename].map(normName).filter(Boolean);
  return names.some((n) => known.includes(normName(n)));
}

/** The printer is printing this job now: its end closes the job, or counts as one of its plates. */
export function follow(job: Job, name: string | null): void {
  plateStarted(job, name ?? '');
  watched.add(job.id);
}

/** The started job this print belongs to: the one the printer is on, or one whose next plate this is. */
function startedJobFor(t: Transition): Job | null {
  const running = printingOn(t.printerId);
  if (running?.plates?.done && !isPlateOf(running, t)) {
    // The name came in after the state, and it's another print.
    plateWaiting(running);
    watched.delete(running.id);
  } else if (running) return running;
  return startedOn(t.printerId).find((j) => j.plates?.waiting && isPlateOf(j, t)) ?? null;
}

function handle(t: Transition): void {
  if (t.printerId < 0 || !getSettings().autoTrack) return;

  // First report after (re)connecting: just remember an app job that is mid-print.
  if (t.from === null) {
    const job = isBusy(t.to) ? startedJobFor(t) : null;
    if (job) follow(job, t.jobName ?? t.fileName);
    return;
  }

  const started = isBusy(t.to) && (!isBusy(t.from) || t.jobChanged);
  if (started) {
    const job = startedJobFor(t);
    if (job) {
      const first = !job.plates?.waiting && !job.plates?.done;
      if (first && !isBusy(t.from)) db.prepare('UPDATE jobs SET started_at = ? WHERE id = ?').run(nowIso(), job.id);
      follow(job, t.jobName ?? t.fileName);
      return;
    }
    const match = matchQueuedJob(t.printerId, t.jobName) ?? matchQueuedJob(t.printerId, t.fileName);
    if (!match) return; // the Maker's own print, shown as "busy"
    try {
      const job = startJob(match, t.printerId);
      follow(job, t.jobName ?? t.fileName);
      console.log(`[tracker] printer ${t.printerId} started "${t.jobName}" → job ${job.id}`);
    } catch (err) {
      console.warn(`[tracker] could not start job ${match.id}: ${(err as Error).message}`);
    }
    return;
  }

  const running = printingOn(t.printerId);
  if (!running || !watched.has(running.id) || !isBusy(t.from)) return;
  try {
    if (t.to === 'finished') {
      const { status, plates } = finishPlate(running);
      console.log(`[tracker] job ${running.id} finished on printer ${t.printerId}${status === 'printing' ? ` (${plates?.done} of ${plates?.total} plates)` : ''}`);
    } else if ((t.to === 'failed' || t.to === 'idle') && running.plates) {
      stopPlate(running, t.progress);
      console.log(`[tracker] a plate of job ${running.id} stopped on printer ${t.printerId}`);
    } else if (t.to === 'failed' || t.to === 'idle') {
      const pct = t.progress !== null ? Math.round(t.progress * 100) : null;
      failJob(running, `Stopped on the printer${pct !== null ? ` at ${pct}%` : ''}.`, undefined, {
        byPrinter: true,
        usedFraction: t.progress ?? 0.5,
      });
      console.log(`[tracker] job ${running.id} stopped on printer ${t.printerId}`);
    } else {
      return;
    }
    watched.delete(running.id);
  } catch (err) {
    console.warn(`[tracker] could not update job ${running.id}: ${(err as Error).message}`);
  }
}

export function startTracker(): void {
  liveEvents.on('transition', (t: Transition) => {
    try {
      handle(t);
    } catch (err) {
      console.error('[tracker]', err);
    }
  });
}
