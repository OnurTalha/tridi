import { db } from './db.ts';
import { getSettings } from './settings.ts';
import { isBusy } from './bambu.ts';
import { liveWithMatches } from './ams.ts';
import type { PrinterAvailability, ScheduleEntry } from '../shared/types.ts';

export interface Schedule {
  printers: Map<number, PrinterAvailability>;
  jobs: Map<number, { startAt: string; endAt: string; progress?: number }>;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * What someone who isn't the owner may see of a printer's timeline: when it's busy and until when,
 * but not whose prints those are or what they're called, except their own. Anyone can sign up, so
 * every place a print's name can appear is cleared here, including the printer's own job name.
 */
export function availabilityFor(userId: number, a: PrinterAvailability): PrinterAvailability {
  const hide = <T extends ScheduleEntry>(e: T): T => (e.userId === userId ? e : { ...e, jobId: null, title: null, userId: null, userName: null });
  return {
    ...a,
    current: a.current && hide(a.current),
    external: a.external && { ...a.external, title: null },
    queue: a.queue.map(hide),
    // Raw connection errors can name the printer's address.
    live: a.live && { ...a.live, error: null, jobName: null },
  };
}

/**
 * Lays out each printer's timeline: the current print (or the owner's own print the
 * printer reports, or a manual "busy until" block), then the queued jobs in submission
 * order, with a changeover gap between prints for clearing the plate.
 * Live printer data (time left, progress) wins over estimates when available.
 */
export function computeSchedule(now = Date.now()): Schedule {
  const gapMs = getSettings().changeoverMinutes * 60_000;
  const printers = db.prepare('SELECT id, status, busy_until FROM printers WHERE active = 1').all() as {
    id: number;
    status: string;
    busy_until: string | null;
  }[];
  const jobs = db
    .prepare(
      `SELECT j.id, j.title, j.user_id, u.name AS user_name, j.printer_id, j.status,
              COALESCE(j.change ->> 'timeS', j.est_time_s) AS est_time_s, j.started_at
       FROM jobs j JOIN users u ON u.id = j.user_id
       WHERE j.status IN ('printing', 'queued') AND j.printer_id IS NOT NULL
       ORDER BY CASE j.status WHEN 'printing' THEN 0 ELSE 1 END, j.id`,
    )
    .all() as {
    id: number;
    title: string;
    user_id: number;
    user_name: string;
    printer_id: number;
    status: string;
    est_time_s: number;
    started_at: string | null;
  }[];

  const out: Schedule = { printers: new Map(), jobs: new Map() };

  for (const p of printers) {
    const available = p.status !== 'maintenance' && p.status !== 'offline';
    const mine = jobs.filter((j) => j.printer_id === p.id);
    const live = liveWithMatches(p.id);
    const liveBusy = !!live?.connected && isBusy(live.state);
    const liveEnd = liveBusy && live!.remainingMin !== null && live!.remainingMin > 0 ? now + live!.remainingMin * 60_000 : null;
    let cursor = now;
    let current: PrinterAvailability['current'] = null;
    let external: PrinterAvailability['external'] = null;

    const printing = mine.find((j) => j.status === 'printing');
    if (printing) {
      const started = printing.started_at ? Date.parse(printing.started_at) : now;
      // Overdue prints are assumed to be wrapping up shortly.
      const end = liveEnd ?? Math.max(started + printing.est_time_s * 1000, now + 5 * 60_000);
      const progress =
        liveBusy && live!.progress !== null ? live!.progress : Math.min(0.99, Math.max(0, (now - started) / Math.max(1, end - started)));
      current = {
        jobId: printing.id,
        title: printing.title,
        userId: printing.user_id,
        userName: printing.user_name,
        startAt: iso(started),
        endAt: iso(end),
        progress,
      };
      cursor = end + gapMs;
      out.jobs.set(printing.id, { startAt: current.startAt, endAt: current.endAt, progress });
    } else if (liveBusy) {
      const end = liveEnd ?? now + 30 * 60_000;
      external = { title: live!.jobName || 'Another print', progress: live!.progress, endAt: iso(end) };
      cursor = end + gapMs;
    }

    const busyUntil = p.busy_until && Date.parse(p.busy_until) > now ? p.busy_until : null;
    if (busyUntil) cursor = Math.max(cursor, Date.parse(busyUntil) + gapMs);

    const queue: ScheduleEntry[] = [];
    for (const j of mine) {
      if (j.status !== 'queued') continue;
      const entry: ScheduleEntry = {
        jobId: j.id,
        title: j.title,
        userId: j.user_id,
        userName: j.user_name,
        startAt: iso(cursor),
        endAt: iso(cursor + j.est_time_s * 1000),
      };
      queue.push(entry);
      if (available) out.jobs.set(j.id, { startAt: entry.startAt, endAt: entry.endAt });
      cursor += j.est_time_s * 1000 + gapMs;
    }

    const paused = p.status === 'paused' || live?.state === 'paused';
    out.printers.set(p.id, {
      available,
      freeNow: available && !printing && !external && !busyUntil && queue.length === 0 && !paused,
      nextFreeAt: available ? iso(cursor) : null,
      current,
      busyUntil,
      external,
      queue,
      live,
    });
  }
  return out;
}
