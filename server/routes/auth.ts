import { Router } from 'express';
import { db } from '../db.ts';
import {
  currentUser,
  endAllSessions,
  endSession,
  hashPassword,
  me,
  requireUser,
  startSession,
  toUser,
  verifyPassword,
} from '../auth.ts';
import { HttpError, badRequest, bodyOf, conflict, oneOf, str } from '../http.ts';
import { LANGUAGES, isLang } from '../../shared/i18n.ts';
import { getSettings, publicSettings } from '../settings.ts';
import type { MeResponse } from '../../shared/types.ts';

const LANGS = LANGUAGES.map((l) => l.value);

export const authRouter = Router();

const userCount = () => (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;

function readEmail(v: unknown): string {
  const email = str(v, 'Email', { max: 200 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw badRequest('That email address does not look right.');
  return email;
}

function readPassword(v: unknown, field = 'Password'): string {
  if (typeof v !== 'string' || v.length < 6) throw badRequest(`${field} must be at least 6 characters.`);
  if (v.length > 200) throw badRequest(`${field} is too long.`);
  return v;
}

// Basic brute-force protection for sign-in: 10 failures per 15 minutes per IP.
const failures = new Map<string, { count: number; resetAt: number }>();
function checkRate(ip: string) {
  const f = failures.get(ip);
  if (f && f.resetAt > Date.now() && f.count >= 10) {
    throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  }
}
function recordFailure(ip: string) {
  const f = failures.get(ip);
  if (!f || f.resetAt < Date.now()) failures.set(ip, { count: 1, resetAt: Date.now() + 15 * 60_000 });
  else f.count++;
}

// Anyone can sign up, so limit new accounts to 5 per hour per IP address against bulk sign-ups.
const signups = new Map<string, { count: number; resetAt: number }>();
function checkSignupRate(ip: string) {
  const now = Date.now();
  for (const [key, s] of signups) if (s.resetAt < now) signups.delete(key);
  const s = signups.get(ip);
  if (s && s.count >= 5) throw new HttpError(429, 'Too many new accounts from here. Please wait an hour and try again.');
}
function recordSignup(ip: string) {
  const s = signups.get(ip);
  if (!s || s.resetAt < Date.now()) signups.set(ip, { count: 1, resetAt: Date.now() + 60 * 60_000 });
  else s.count++;
}

authRouter.get('/me', (_req, res) => {
  const user = currentUser(res);
  const settings = getSettings();
  const body: MeResponse = {
    user,
    needsSetup: userCount() === 0,
    shopName: settings.shopName,
    settings: user ? publicSettings(settings) : null,
  };
  res.json(body);
});

/** First run: create the owner account. */
authRouter.post('/setup', (req, res) => {
  if (userCount() > 0) throw conflict('Setup is already complete.');
  const b = bodyOf(req);
  const name = str(b.name, 'Name', { max: 80 });
  const email = readEmail(b.email);
  const password = readPassword(b.password);
  const r = db
    .prepare("INSERT INTO users (name, email, password_hash, role, language) VALUES (?, ?, ?, 'admin', ?)")
    .run(name, email, hashPassword(password), isLang(b.language) ? b.language : '');
  startSession(res, req, Number(r.lastInsertRowid));
  res.status(201).json({ ok: true });
});

/** Anyone can create an account (there's no invite code). */
authRouter.post('/register', (req, res) => {
  const ip = req.ip ?? 'unknown';
  checkSignupRate(ip);
  const b = bodyOf(req);
  const name = str(b.name, 'Name', { max: 80 });
  const email = readEmail(b.email);
  const password = readPassword(b.password);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw conflict('An account with this email already exists. Try signing in.');
  }
  const r = db
    .prepare('INSERT INTO users (name, email, password_hash, language) VALUES (?, ?, ?, ?)')
    .run(name, email, hashPassword(password), isLang(b.language) ? b.language : '');
  recordSignup(ip);
  startSession(res, req, Number(r.lastInsertRowid));
  res.status(201).json({ ok: true });
});

authRouter.post('/login', (req, res) => {
  const ip = req.ip ?? 'unknown';
  checkRate(ip);
  const b = bodyOf(req);
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!row || !verifyPassword(password, String(row.password_hash))) {
    recordFailure(ip);
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  failures.delete(ip);
  startSession(res, req, Number(row.id));
  res.json({ user: toUser(row) });
});

authRouter.post('/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

/** Change own name and/or password. */
authRouter.patch('/me', requireUser, (req, res) => {
  const user = me(res);
  const b = bodyOf(req);
  if (b.name !== undefined) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(str(b.name, 'Name', { max: 80 }), user.id);
  }
  if (b.emailNotify !== undefined) {
    db.prepare('UPDATE users SET email_notify = ? WHERE id = ?').run(b.emailNotify === true ? 1 : 0, user.id);
  }
  if (b.language !== undefined) {
    db.prepare('UPDATE users SET language = ? WHERE id = ?').run(oneOf(b.language, 'Language', LANGS), user.id);
  }
  if (b.newPassword !== undefined) {
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    if (!row || !verifyPassword(String(b.currentPassword ?? ''), String(row.password_hash))) {
      throw badRequest('Your current password is incorrect.');
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(readPassword(b.newPassword, 'New password')), user.id);
    endAllSessions(user.id);
    startSession(res, req, user.id);
  }
  res.json({ user: toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)!) });
});
