/** Messages on a request, between the person who sent it and its Maker. Nobody else can read them. */
import { db, nowIso } from './db.ts';
import { conflict } from './http.ts';
import { limiter } from './limit.ts';
import { getMaker } from './repo.ts';
import { notifyMessage } from './notify.ts';
import type { Job, JobThread, UnreadThread } from '../shared/types.ts';

export const MESSAGE_MAX = 2000;

// Each one is an email to the other person.
const perPerson = limiter(40, 60 * 60_000, 'That’s a lot of messages in a short time. Wait a while before you send more.');

function requireOther(job: Job): void {
  if (!job.maker) throw conflict('The Maker’s account was closed, so they can’t get messages.');
  if (job.userDeleted) throw conflict('Whoever sent this has deleted their account.');
  if (job.maker.id === job.userId) throw conflict('This is your own print, so there’s nobody to write to.');
}

/** The conversation as one side sees it. What the other side wrote counts as read from now on. */
export function readThread(job: Job, readerId: number): JobThread {
  requireOther(job);
  db.prepare('UPDATE messages SET read_at = ? WHERE job_id = ? AND user_id != ? AND read_at IS NULL').run(nowIso(), job.id, readerId);
  const rows = db.prepare('SELECT id, user_id, body, created_at FROM messages WHERE job_id = ? ORDER BY id').all(job.id) as {
    id: number;
    user_id: number;
    body: string;
    created_at: string;
  }[];
  return {
    jobId: job.id,
    title: job.title,
    other: readerId === job.userId ? job.maker!.name : job.userName,
    messages: rows.map((r) => ({ id: r.id, mine: r.user_id === readerId, text: r.body, at: r.created_at })),
  };
}

/** `emailed`: whether the other person gets an email about it. */
export function sendMessage(job: Job, senderId: number, text: string): { thread: JobThread; emailed: boolean } {
  requireOther(job);
  perPerson.take(String(senderId));
  db.prepare('INSERT INTO messages (job_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(job.id, senderId, text, nowIso());
  const emailed = notifyMessage(job, senderId !== job.userId, text);
  return { thread: readThread(job, senderId), emailed };
}

/** Requests where someone has written to this person since they last looked, newest first. */
export function unreadThreads(userId: number): UnreadThread[] {
  const rows = db
    .prepare(
      `SELECT j.id, j.title, j.maker_id, u.name, COUNT(*) AS count
       FROM messages m JOIN jobs j ON j.id = m.job_id JOIN users u ON u.id = j.user_id
       WHERE m.read_at IS NULL AND m.user_id != ? AND (j.user_id = ? OR j.maker_id = ?) AND j.user_id IS NOT j.maker_id
       GROUP BY j.id ORDER BY MAX(m.id) DESC`,
    )
    .all(userId, userId, userId) as { id: number; title: string; maker_id: number | null; name: string; count: number }[];
  return rows.map((r) => {
    const asMaker = r.maker_id === userId;
    return { jobId: r.id, title: r.title, count: r.count, asMaker, from: asMaker ? r.name : ((r.maker_id && getMaker(r.maker_id)?.name) || '') };
  });
}
