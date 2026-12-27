/**
 * Turns live printer transitions into job updates (when "autoTrack" is on):
 *  - a print starts on the printer → the matching queued job starts
 *    (matched by a "PD<id>" tag in the file/job name, or an exact name match)
 *  - the printer finishes → the running job completes and its filament is deducted
 *  - the printer fails/cancels → the running job is marked failed (partial filament deducted)
 *
 * Only transitions we actually observe are acted on, so a restart never closes jobs by guesswork.
 */
import { db, nowIso } from './db.ts';
import { isBusy, liveEvents, type Transition } from './bambu.ts';
import { getSettings } from './settings.ts';
import { listJobs } from './repo.ts';
import { completeJob, failJob, startJob } from './jobs-service.ts';
import type { Job } from '../shared/types.ts';

/** App jobs we have seen running on their printer. */
const watched = new Set<number>();

const normName = (s: string) =>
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

export function printingOn(printerId: number): Job | null {
  return listJobs({ statuses: ['printing'] }).find((j) => j.printerId === printerId) ?? null;
}

export function matchQueuedJob(printerId: number, jobName: string | null): Job | null {
  if (!jobName) return null;
  const queued = listJobs({ statuses: ['queued'] });
  // "PD12 Dragon", "PD12_dragon_plate_1": the tag may be followed by an underscore, which \b misses.
  const tag = jobName.match(/(?:^|[^a-z0-9])PD-?(\d+)(?!\d)/i);
  if (tag) {
    const hit = queued.find((j) => j.id === Number(tag[1]));
    if (hit) return hit;
  }
  const want = normName(jobName);
  if (!want) return null;
  const hits = queued.filter((j) => j.printerId === printerId && (normName(j.filename) === want || normName(j.title) === want));
  return hits.length === 1 ? hits[0] : null;
}

function handle(t: Transition): void {
  if (t.printerId < 0 || !getSettings().autoTrack) return;
  const running = printingOn(t.printerId);

  // First report after (re)connecting: just remember an app job that is mid-print.
  if (t.from === null) {
    if (isBusy(t.to) && running) watched.add(running.id);
    return;
  }

  const started = isBusy(t.to) && (!isBusy(t.from) || t.jobChanged);
  if (started) {
    if (running) {
      if (!isBusy(t.from)) db.prepare('UPDATE jobs SET started_at = ? WHERE id = ?').run(nowIso(), running.id);
      watched.add(running.id);
      return;
    }
    const match = matchQueuedJob(t.printerId, t.jobName) ?? matchQueuedJob(t.printerId, t.fileName);
    if (!match) return; // the owner's own print, shown as "busy"
    try {
      const job = startJob(match, t.printerId);
      watched.add(job.id);
      console.log(`[tracker] printer ${t.printerId} started "${t.jobName}" → job ${job.id}`);
    } catch (err) {
      console.warn(`[tracker] could not start job ${match.id}: ${(err as Error).message}`);
    }
    return;
  }

  if (!running || !watched.has(running.id) || !isBusy(t.from)) return;
  try {
    if (t.to === 'finished') {
      completeJob(running, undefined, '');
      console.log(`[tracker] job ${running.id} finished on printer ${t.printerId}`);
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
