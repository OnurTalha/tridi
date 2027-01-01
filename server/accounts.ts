/**
 * Deleting an account. Everything of theirs goes: name, email address, files, drafts, messages and, for a
 * Maker, printers, spools, prices and page. Requests that haven't started end, and the other side hears
 * about it by email.
 *
 * Makers keep what they printed for someone (title, colours, grams, price, paid or not), because it's in
 * their filament and payment history. It moves to one nameless user that stands for everyone who deleted
 * their account, so nothing that's left says who it was, or that two prints were for the same person.
 */
import fs from 'node:fs';
import { syncLinks } from './bambu.ts';
import { db, tx } from './db.ts';
import { failJob, rejectJob } from './jobs-service.ts';
import { notifyAccountDeleted, notifyCancelled } from './notify.ts';
import { listJobs, uploadDir } from './repo.ts';
import { DELETED_ACCOUNT } from '../shared/presets.ts';
import type { AccountClosing, Job, User } from '../shared/types.ts';

const ALL = 2000;
const sentToOthers = (userId: number) => listJobs({ userId, limit: ALL }).filter((j) => j.maker && j.maker.id !== userId);
const openFromOthers = (makerId: number) => listJobs({ makerId, statuses: ['queued', 'printing'], limit: ALL }).filter((j) => j.userId !== makerId);

/** The user that stands for deleted accounts. Nobody can sign up, sign in or get email with an empty address. */
function standIn(): number {
  db.prepare("INSERT OR IGNORE INTO users (name, email, password_hash, kind, email_notify) VALUES (?, '', '', 'user', 0)").run(DELETED_ACCOUNT);
  return Number(db.prepare("SELECT id FROM users WHERE email = ''").get()!.id);
}

/** Why someone can't delete their account right now, or ''. The site owner can still do it for them. */
function blocked(user: User, sent: Job[], received: Job[]): string {
  if (user.role === 'admin' && Number(db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get()!.c) <= 1) {
    return 'You’re the only site owner. Make someone else a site owner first, under Settings → The site → People.';
  }
  const mine = sent.find((j) => j.status === 'printing');
  if (mine) return `${mine.maker!.name} is printing “${mine.title}” for you. You can delete your account once it’s finished.`;
  const theirs = received.find((j) => j.status === 'printing');
  if (theirs) return `You’re printing “${theirs.title}” for someone. Mark it finished or failed in your queue first.`;
  return '';
}

/** What deleting the account would do, to show before someone decides. */
export function accountClosing(user: User): AccountClosing {
  const sent = sentToOthers(user.id);
  const received = openFromOthers(user.id);
  const owed = new Map<number, { maker: string; amount: number }>();
  for (const j of sent) {
    if (j.status !== 'completed' || j.paid || j.price <= 0) continue;
    const o = owed.get(j.maker!.id) ?? { maker: j.maker!.name, amount: 0 };
    o.amount += j.price;
    owed.set(j.maker!.id, o);
  }
  return {
    blocked: blocked(user, sent, received),
    cancels: sent.filter((j) => j.status === 'queued').length,
    declines: received.filter((j) => j.status === 'queued').length,
    kept: sent.some((j) => j.status === 'completed' || j.status === 'failed'),
    owed: [...owed.values()],
  };
}

/** `byThemselves`: they get a last email that it's done. */
export function deleteAccount(id: number, byThemselves: boolean): void {
  const r = db.prepare('SELECT name, email, language FROM users WHERE id = ?').get(id) as { name: string; email: string; language: string };
  // While the account is still there, because the emails name the Maker.
  for (const job of openFromOthers(id)) {
    const note = "The Maker's account was closed.";
    if (job.status === 'queued') rejectJob(job, note);
    else failJob(job, note, undefined);
  }
  const waiting = sentToOthers(id).filter((j) => j.status === 'queued');
  const files = (db.prepare('SELECT id FROM uploads WHERE user_id = ?').all(id) as { id: string }[]).map((u) => u.id);

  const kept = tx(() => {
    const jobs = db
      .prepare("SELECT id, upload_id FROM jobs WHERE user_id = ? AND maker_id != ? AND status IN ('printing', 'completed', 'failed')")
      .all(id, id) as { id: number; upload_id: string }[];
    const nobody = jobs.length > 0 ? standIn() : null;
    for (const j of jobs) {
      // What they or the Maker wrote can say who it was for.
      db.prepare("UPDATE jobs SET user_id = ?, notes = '', source_url = '', status_note = '' WHERE id = ?").run(nobody, j.id);
      db.prepare('DELETE FROM messages WHERE job_id = ?').run(j.id);
      db.prepare(
        `UPDATE uploads SET user_id = ?, filename = '', draft = NULL, draft_updated_at = NULL,
           analysis = CASE format WHEN 'makerworld' THEN analysis ELSE '{}' END WHERE id = ?`,
      ).run(nobody, j.upload_id);
      db.prepare('DELETE FROM slices WHERE upload_id = ?').run(j.upload_id);
    }
    // Takes everything else of theirs along (ON DELETE CASCADE).
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    // Requests they sent without an account and haven't confirmed.
    db.prepare("DELETE FROM guest_links WHERE user_id IS NULL AND request ->> 'email' = ?").run(r.email.toLowerCase());
    // Prints for deleted accounts that no Maker has in their history any more.
    db.exec(`DELETE FROM uploads WHERE user_id IN (SELECT id FROM users WHERE email = '')
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.upload_id = uploads.id AND j.maker_id IS NOT NULL)`);
    return jobs.length > 0;
  });

  syncLinks(); // a site owner's printers are connected to
  for (const f of files) fs.rmSync(uploadDir(f), { recursive: true, force: true });
  for (const job of waiting) notifyCancelled(job, true);
  if (byThemselves) notifyAccountDeleted(r, kept);
}
