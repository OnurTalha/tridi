/** The links guests get by email: to confirm a request, and to come back to what they sent. See server/guests.ts. */
import { setTimeout } from 'node:timers/promises';
import { Router, type Request, type Response } from 'express';
import { db, tx } from '../db.ts';
import { currentUser, isGuest, startSession, toUser } from '../auth.ts';
import { HttpError, bodyOf, conflict, notFound } from '../http.ts';
import { limiter } from '../limit.ts';
import { claimLink, findLink, type GuestLink } from '../guests.ts';
import { saveMakerWorldImage } from '../makerworld.ts';
import { DEFAULT_PRINT_SETTINGS } from '../../shared/presets.ts';
import type { GuestLinkInfo, GuestSent, Job } from '../../shared/types.ts';
import { sendRequest } from './jobs.ts';
import { addMakerWorldUpload, thumbPath } from './uploads.ts';

export const guestRouter = Router();

const wrongLinks = limiter(20, 15 * 60_000, 'Too many attempts. Please wait a few minutes and try again.');

function linkOf(req: Request): GuestLink {
  const ip = req.ip ?? 'unknown';
  wrongLinks.check(ip);
  const link = findLink(bodyOf(req).token);
  if (link) return link;
  wrongLinks.add(ip);
  throw notFound('This link has expired.');
}

const byEmail = (email: string) => db.prepare('SELECT * FROM users WHERE email = ?').get(email);
const byId = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id)!;

function letIn(req: Request, res: Response, userId: number): void {
  if (currentUser(res)?.id === userId) return;
  startSession(res, req, userId);
  res.locals.user = toUser(byId(userId));
}

/** What a link is for. Changes nothing, because some mail programs open links by themselves. */
guestRouter.post('/look', (req, res) => {
  const { pending, userId } = linkOf(req);
  const user = pending ? byEmail(pending.email) : byId(userId!);
  const account = !!user && !isGuest(user);
  res.json({
    state: account ? 'account' : pending ? 'confirm' : 'open',
    email: pending?.email ?? String(user!.email),
    mine: !!user && currentUser(res)?.id === Number(user.id),
    request: pending?.shown ?? null,
    picks: pending?.picks ?? null,
  } satisfies GuestLinkInfo);
});

/** Lets a guest in again. */
guestRouter.post('/open', (req, res) => {
  const { pending, userId } = linkOf(req);
  if (pending) throw conflict('This request hasn’t been confirmed yet.');
  if (!isGuest(byId(userId!))) throw conflict('This email has an account now. Sign in to go on.');
  letIn(req, res, userId!);
  res.json({ ok: true });
});

/**
 * Confirms the email address and sends the request. When it can't be sent as it was agreed to (the
 * price changed, a spool ran out), it becomes a draft to look at.
 */
guestRouter.post('/confirm', async (req, res) => {
  const link = linkOf(req);
  const p = link.pending;
  if (!p) throw conflict('This request was already sent.');
  const userId = tx(() => {
    const known = byEmail(p.email);
    if (known && !isGuest(known)) throw conflict('This email has an account now. Sign in to go on.');
    let id = Number(known?.id);
    if (known) db.prepare('UPDATE users SET name = ?, language = ? WHERE id = ?').run(p.name, p.language, id);
    else id = Number(db.prepare("INSERT INTO users (name, email, password_hash, language, kind) VALUES (?, ?, '', ?, 'user')").run(p.name, p.email, p.language).lastInsertRowid);
    claimLink(link, id);
    return id;
  });
  letIn(req, res, userId);
  const { title, notes, printerId, quantity, filaments, expectedTotal } = p.send;
  const draft = { title, notes, printerId, quantity, filaments, settings: DEFAULT_PRINT_SETTINGS };
  const uploadId = addMakerWorldUpload(userId, p.analysis, draft);
  let job: Job | null = null;
  let problem = '';
  try {
    job = sendRequest({ ...draft, uploadId, expectedTotal }, res);
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    problem = err.message;
  }
  // It's sent, so MakerWorld being slow shouldn't keep them waiting long for the picture.
  if (p.image) await Promise.race([saveMakerWorldImage(p.image, thumbPath(uploadId)), setTimeout(3000)]);
  res.json({ jobId: job?.id ?? null, draftId: job ? null : uploadId, problem } satisfies GuestSent);
});
