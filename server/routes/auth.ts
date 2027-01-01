import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { db, tx } from '../db.ts';
import {
  currentUser,
  endAllSessions,
  endSession,
  hashPassword,
  isGuest,
  me,
  readCookie,
  requireUser,
  sha256,
  startSession,
  toUser,
  verifyPassword,
} from '../auth.ts';
import { appOrigin, finishGoogle, googleEnabled, localPath, startGoogle, type GoogleAttempt, type GoogleProfile } from '../google.ts';
import { HttpError, badRequest, bodyOf, conflict, emailOf, oneOf, str } from '../http.ts';
import { accountClosing, deleteAccount } from '../accounts.ts';
import { limiter } from '../limit.ts';
import { RESET_MINUTES, canEmailLinks, notifyPasswordReset } from '../notify.ts';
import { LANGUAGES, isLang } from '../../shared/i18n.ts';
import { getSettings } from '../settings.ts';
import type { Kind, MeResponse } from '../../shared/types.ts';

const LANGS = LANGUAGES.map((l) => l.value);

export const authRouter = Router();

const userCount = () => (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;

function readPassword(v: unknown, field = 'Password'): string {
  if (typeof v !== 'string' || v.length < 6) throw badRequest(`${field} must be at least 6 characters.`);
  if (v.length > 200) throw badRequest(`${field} is too long.`);
  return v;
}

/** Maker or User. null when they haven't said: the app asks on their first visit. */
const readKind = (v: unknown): Kind | null => (v === 'maker' || v === 'user' ? v : null);

const MINUTE = 60_000;
// Basic brute-force protection for sign-in: 10 failures per 15 minutes per IP.
const failures = limiter(10, 15 * MINUTE, 'Too many attempts. Please wait a few minutes and try again.');
// Anyone can sign up, so limit new accounts to 5 per hour per IP address against bulk sign-ups.
const signups = limiter(5, 60 * MINUTE, 'Too many new accounts from here. Please wait an hour and try again.');
// Asking for a new password sends an email, so nobody should be able to fill someone's inbox with them.
const resetsAsked = limiter(10, 60 * MINUTE, 'Too many attempts. Please wait a few minutes and try again.');
const resetsPerAccount = limiter(3, 60 * MINUTE, '');

authRouter.get('/me', (req, res) => {
  const user = currentUser(res);
  const body: MeResponse = {
    user,
    needsSetup: userCount() === 0,
    google: googleEnabled(),
    googleEmail: user ? null : (waitingFor(req)?.email ?? null),
    passwordReset: canEmailLinks(),
    shopName: getSettings().shopName,
  };
  res.json(body);
});

/** First run: create the site owner's account. They're a Maker too. */
authRouter.post('/setup', (req, res) => {
  if (userCount() > 0) throw conflict('Setup is already complete.');
  const b = bodyOf(req);
  const name = str(b.name, 'Name', { max: 80 });
  const email = emailOf(b.email);
  const password = readPassword(b.password);
  const r = db
    .prepare("INSERT INTO users (name, email, password_hash, role, kind, language) VALUES (?, ?, ?, 'admin', 'maker', ?)")
    .run(name, email, hashPassword(password), isLang(b.language) ? b.language : '');
  startSession(res, req, Number(r.lastInsertRowid));
  res.status(201).json({ ok: true });
});

/** Anyone can create an account (there's no invite code). */
authRouter.post('/register', (req, res) => {
  const ip = req.ip ?? 'unknown';
  signups.check(ip);
  const b = bodyOf(req);
  const name = str(b.name, 'Name', { max: 80 });
  const email = emailOf(b.email);
  const password = readPassword(b.password);
  const known = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (known && isGuest(known) && canEmailLinks()) {
    // What they sent is theirs to see, so they first show that the address is.
    signups.add(ip);
    emailReset(Number(known.id));
    throw conflict('You’ve already sent a request with this email. We’ve emailed you a link to set your password.');
  }
  if (known) throw conflict('An account with this email already exists. Try signing in.');
  const r = db
    .prepare('INSERT INTO users (name, email, password_hash, language, kind) VALUES (?, ?, ?, ?, ?)')
    .run(name, email, hashPassword(password), isLang(b.language) ? b.language : '', readKind(b.kind));
  signups.add(ip);
  startSession(res, req, Number(r.lastInsertRowid));
  res.status(201).json({ ok: true });
});

authRouter.post('/login', (req, res) => {
  const ip = req.ip ?? 'unknown';
  failures.check(ip);
  const b = bodyOf(req);
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row || !verifyPassword(password, String(row.password_hash))) {
    failures.add(ip);
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  failures.forget(ip);
  connectWaiting(req, res, row);
  startSession(res, req, Number(row.id));
  res.json({ user: toUser(row) });
});

// ---------- forgotten password ----------

function emailReset(userId: number): void {
  const key = String(userId);
  if (resetsPerAccount.full(key)) return;
  resetsPerAccount.add(key);
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + RESET_MINUTES * MINUTE);
  notifyPasswordReset(userId, token);
}

/** Emails a link for a new password. The answer is the same for an email without an account, so it doesn't tell who has one. */
authRouter.post('/forgot', (req, res) => {
  const email = emailOf(bodyOf(req).email);
  if (!canEmailLinks()) throw conflict('This site can’t send that email yet. Ask the site owner for a new password.');
  resetsAsked.take(req.ip ?? 'unknown');
  const row = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
  if (row) emailReset(row.id);
  res.json({ ok: true });
});

/** Sets the new password and signs them in, everywhere else they're signed out. A link works once. */
authRouter.post('/reset', (req, res) => {
  const ip = req.ip ?? 'unknown';
  failures.check(ip);
  const b = bodyOf(req);
  const password = readPassword(b.password);
  const row = db
    .prepare('SELECT u.id, u.email FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = ? AND r.expires_at > ?')
    .get(sha256(typeof b.token === 'string' ? b.token : ''), Date.now());
  if (!row) {
    failures.add(ip);
    throw badRequest('This link has expired or was already used. Ask for a new one.');
  }
  const id = Number(row.id);
  tx(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(id);
    endAllSessions(id);
  });
  connectWaiting(req, res, row);
  startSession(res, req, id);
  res.json({ ok: true });
});

// ---------- Google ----------

const TEN_MINUTES = 10 * 60_000;
const ATTEMPT_COOKIE = 'pd_google';
const WAITING_COOKIE = 'pd_google_wait';

interface Attempt extends GoogleAttempt {
  /** Where to go afterwards. */
  from: string;
  language: string;
  /** What they picked on the sign-up page, for when this makes a new account. */
  kind: Kind | null;
  /** Set when a signed-in person is connecting Google to this account. */
  connect: number | null;
}

const cookie = (req: Request, path: string) => ({ httpOnly: true, sameSite: 'lax' as const, secure: req.secure, path });

const setGoogle = (userId: number, sub: string | null) => db.prepare('UPDATE users SET google_sub = ? WHERE id = ?').run(sub, userId);

/**
 * People whose Google email already has an account here. Email addresses aren't checked when someone signs
 * up with a password, so whoever made that account may not own the address: they connect by entering its
 * password once. Kept in memory for ten minutes.
 */
const waiting = new Map<string, { sub: string; email: string; until: number }>();

function waitingFor(req: Request) {
  const w = waiting.get(readCookie(req, WAITING_COOKIE) ?? '');
  return w && w.until > Date.now() ? w : null;
}

function wait(req: Request, res: Response, { sub, email }: GoogleProfile): void {
  const now = Date.now();
  for (const [key, w] of waiting) if (w.until < now) waiting.delete(key);
  const key = crypto.randomBytes(32).toString('base64url');
  waiting.set(key, { sub, email, until: now + TEN_MINUTES });
  res.cookie(WAITING_COOKIE, key, { ...cookie(req, '/api/auth'), maxAge: TEN_MINUTES });
}

function stopWaiting(req: Request, res: Response): void {
  const key = readCookie(req, WAITING_COOKIE);
  if (!key) return;
  waiting.delete(key);
  res.clearCookie(WAITING_COOKIE, { path: '/api/auth' });
}

/** They've shown the account is theirs, so the Google sign-in that was waiting for that is connected to it. */
function connectWaiting(req: Request, res: Response, account: Record<string, unknown>): void {
  const google = waitingFor(req);
  if (google && google.email === String(account.email).toLowerCase()) setGoogle(Number(account.id), google.sub);
  stopWaiting(req, res);
}

/** Off to Google. ?connect=1 adds Google to the account that's signed in. */
authRouter.get('/google', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!googleEnabled() || userCount() === 0) return res.redirect('/login?google=off');
  // Google sends people back to the app's own address, so that's where the cookie has to be.
  const origin = appOrigin(req);
  if (new URL(origin).host !== req.get('host') && !req.query.moved) {
    const q = new URLSearchParams(req.originalUrl.split('?')[1]);
    q.set('moved', '1');
    return res.redirect(`${origin}/api/auth/google?${q}`);
  }
  const connect = req.query.connect ? (currentUser(res)?.id ?? null) : null;
  if (req.query.connect && connect === null) return res.redirect('/login');
  const { url, attempt } = startGoogle(origin);
  const value: Attempt = { ...attempt, from: localPath(req.query.from), language: isLang(req.query.language) ? req.query.language : '', kind: readKind(req.query.kind), connect };
  res.cookie(ATTEMPT_COOKIE, Buffer.from(JSON.stringify(value)).toString('base64url'), { ...cookie(req, '/api/auth/google'), maxAge: TEN_MINUTES });
  res.redirect(url);
});

function readAttempt(req: Request): Attempt | null {
  try {
    const a = JSON.parse(Buffer.from(readCookie(req, ATTEMPT_COOKIE) ?? '', 'base64url').toString('utf8')) as Attempt;
    return a.state && a.state === req.query.state ? a : null;
  } catch {
    return null;
  }
}

/** Back from Google. Always answers with a page of the app; `google` in its address says what to tell the person. */
authRouter.get('/google/callback', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const attempt = readAttempt(req);
  res.clearCookie(ATTEMPT_COOKIE, { path: '/api/auth/google' });
  const user = currentUser(res);
  const page = attempt?.connect ? '/account' : '/login';
  const back = (result: string) => res.redirect(`${page}?google=${result}`);
  if (!googleEnabled()) return back('off');
  if (req.query.error === 'access_denied') return back('cancelled');
  if (!attempt || typeof req.query.code !== 'string') return back('failed');

  let profile: GoogleProfile;
  try {
    profile = await finishGoogle(appOrigin(req), req.query.code, attempt);
  } catch (err) {
    console.warn(`[google] sign-in failed: ${(err as Error).message}`);
    return back('failed');
  }
  const known = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(profile.sub);

  if (attempt.connect) {
    if (user?.id !== attempt.connect) return back('failed');
    if (known && Number(known.id) !== user.id) return back('taken');
    setGoogle(user.id, profile.sub);
    return back('connected');
  }
  if (known) {
    startSession(res, req, Number(known.id));
    return res.redirect(localPath(attempt.from));
  }
  const sameEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(profile.email);
  if (sameEmail && isGuest(sameEmail)) {
    // A guest's address was confirmed by email, and Google says it's this person's too.
    setGoogle(Number(sameEmail.id), profile.sub);
    startSession(res, req, Number(sameEmail.id));
    return res.redirect(localPath(attempt.from));
  }
  if (sameEmail) {
    wait(req, res, profile);
    return res.redirect('/login');
  }
  const ip = req.ip ?? 'unknown';
  if (signups.full(ip)) return back('busy');
  const r = db
    .prepare("INSERT INTO users (name, email, password_hash, language, kind, google_sub) VALUES (?, ?, '', ?, ?, ?)")
    .run(profile.name, profile.email, attempt.language, readKind(attempt.kind), profile.sub);
  signups.add(ip);
  startSession(res, req, Number(r.lastInsertRowid));
  res.redirect(localPath(attempt.from));
});

/** Stop signing in with Google. Needs a password, or the person couldn't get back in. */
authRouter.delete('/google', requireUser, (_req, res) => {
  const user = me(res);
  if (!user.hasPassword) throw conflict('Set a password first, so you can still sign in.');
  setGoogle(user.id, null);
  res.json({ ok: true });
});

authRouter.post('/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

/** Change own name, password and other choices. */
authRouter.patch('/me', requireUser, (req, res) => {
  const user = me(res);
  const b = bodyOf(req);
  if (b.name !== undefined) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(str(b.name, 'Name', { max: 80 }), user.id);
  }
  if (b.kind !== undefined) {
    const kind = oneOf(b.kind, 'Kind', ['maker', 'user'] as const);
    if (kind === 'maker' && user.guest) throw conflict('Set a password first, then you can become a Maker.');
    if (kind === 'user' && user.kind === 'maker') {
      // Their printers and spools are kept, in case they come back, but nobody can send them anything.
      const open = db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE maker_id = ? AND status IN ('queued', 'printing')").get(user.id) as { c: number };
      if (open.c > 0) throw conflict('There are still requests in your queue. Finish or decline them first.');
    }
    db.prepare('UPDATE users SET kind = ? WHERE id = ?').run(kind, user.id);
  }
  if (b.emailNotify !== undefined) {
    db.prepare('UPDATE users SET email_notify = ? WHERE id = ?').run(b.emailNotify === true ? 1 : 0, user.id);
  }
  if (b.language !== undefined) {
    db.prepare('UPDATE users SET language = ? WHERE id = ?').run(oneOf(b.language, 'Language', LANGS), user.id);
  }
  if (b.newPassword !== undefined) {
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    // An account made with Google has no password yet, so there's none to ask for.
    if (!row || (row.password_hash !== '' && !verifyPassword(String(b.currentPassword ?? ''), String(row.password_hash)))) {
      throw badRequest('Your current password is incorrect.');
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(readPassword(b.newPassword, 'New password')), user.id);
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id);
    endAllSessions(user.id);
    startSession(res, req, user.id);
  }
  res.json({ user: toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)!) });
});

/** What deleting their account would do. */
authRouter.get('/me/closing', requireUser, (_req, res) => {
  res.json(accountClosing(me(res)));
});

/** Deletes their own account, for good. Takes the password, or the email address when they have none. */
authRouter.delete('/me', requireUser, (req, res) => {
  const user = me(res);
  const ip = req.ip ?? 'unknown';
  failures.check(ip);
  const b = bodyOf(req);
  if (user.hasPassword) {
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id)!;
    if (typeof b.password !== 'string' || !verifyPassword(b.password, String(row.password_hash))) {
      failures.add(ip);
      throw badRequest('Your password is incorrect.');
    }
  } else if (typeof b.email !== 'string' || b.email.trim().toLowerCase() !== user.email.toLowerCase()) {
    throw badRequest('That isn’t the email address of this account.');
  }
  const { blocked } = accountClosing(user);
  if (blocked) throw conflict(blocked);
  deleteAccount(user.id, true);
  endSession(req, res);
  res.json({ ok: true });
});
