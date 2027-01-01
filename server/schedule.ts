import { db } from './db.ts';
import { getMakerSettings } from './settings.ts';
import { isBusy } from './bambu.ts';
import { liveWithMatches } from './ams.ts';
import type { PrinterAvailability, ScheduleEntry } from '../shared/types.ts';

export interface Schedule {
  printers: Map<number, PrinterAvailability>;
  jobs: Map<number, { startAt: string; endAt: string; progress?: number }>;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * What someone who isn't the printer's Maker may see of its timeline: when it's busy and until when,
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
 * Lays out each printer's timeline: the current print (or the Maker's own print the
 * printer reports, or a manual "busy until" block), then the queued jobs in submission
 * order, with a changeover gap between prints for clearing the plate.
 * Live printer data (time left, progress) wins over estimates when available.
 */
export function computeSchedule(now = Date.now()): Schedule {
  const gaps = new Map<number, number>();
  const gapOf = (makerId: number) => {
    if (!gaps.has(makerId)) gaps.set(makerId, getMakerSettings(makerId).changeoverMinutes * 60_000);
    return gaps.get(makerId)!;
  };
  const printers = db.prepare('SELECT id, maker_id, status, busy_until FROM printers WHERE active = 1').all() as {
    id: number;
    maker_id: number;
    status: string;
    busy_until: string | null;
  }[];
  const jobs = db
    .prepare(
      `SELECT j.id, j.title, j.user_id, u.name AS user_name, j.printer_id, j.status,
              COALESCE(j.change ->> 'timeS', j.est_time_s) AS est_time_s, j.started_at,
              j.plates, j.plate_state ->> 'done' AS plates_done, j.plate_state ->> 'waiting' AS plate_waiting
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
    plates: number;
    plates_done: number | null;
    plate_waiting: number | null;
  }[];

  const out: Schedule = { printers: new Map(), jobs: new Map() };

  for (const p of printers) {
    const gapMs = gapOf(p.maker_id);
    const available = p.status !== 'maintenance' && p.status !== 'offline';
    const mine = jobs.filter((j) => j.printer_id === p.id);
    const live = liveWithMatches(p.id);
    const liveBusy = !!live?.connected && isBusy(live.state);
    const liveEnd = liveBusy && live!.remainingMin !== null && live!.remainingMin > 0 ? now + live!.remainingMin * 60_000 : null;
    let cursor = now;
    let current: PrinterAvailability['current'] = null;
    let external: PrinterAvailability['external'] = null;

    const printing = mine.find((j) => j.status === 'printing' && !j.plate_waiting);
    if (printing) {
      const started = printing.started_at ? Date.parse(printing.started_at) : now;
      const done = printing.plates_done ?? 0;
      // The printer only knows the plate it's on; those still to come count with an equal share of the time.
      const left = printing.plates - done - 1;
      const later = left * ((printing.est_time_s * 1000) / printing.plates + gapMs);
      // Overdue prints are assumed to be wrapping up shortly.
      const end =
        liveEnd !== null ? liveEnd + later : Math.max(started + printing.est_time_s * 1000 + (printing.plates - 1) * gapMs, now + 5 * 60_000 + later);
      const progress =
        liveBusy && live!.progress !== null
          ? (done + live!.progress) / printing.plates
          : Math.min(0.99, Math.max(0, (now - started) / Math.max(1, end - started)));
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
      if (j === printing) continue;
      // A request that's between plates comes first, with the plates it still needs.
      const done = j.status === 'printing' ? (j.plates_done ?? 0) : 0;
      const ms = ((j.est_time_s * 1000) / j.plates) * (j.plates - done) + (j.status === 'printing' ? (j.plates - done - 1) * gapMs : 0);
      const entry: ScheduleEntry = {
        jobId: j.id,
        title: j.title,
        userId: j.user_id,
        userName: j.user_name,
        startAt: iso(cursor),
        endAt: iso(cursor + ms),
      };
      queue.push(entry);
      if (available) out.jobs.set(j.id, { startAt: entry.startAt, endAt: entry.endAt, ...(j.status === 'printing' ? { progress: done / j.plates } : {}) });
      cursor += ms + gapMs;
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
