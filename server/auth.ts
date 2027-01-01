import crypto from 'node:crypto';
import { isLang } from '../shared/i18n.ts';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import { SESSION_DAYS } from './config.ts';
import { HttpError } from './http.ts';
import type { User } from '../shared/types.ts';

const COOKIE = 'pd_session';
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(actual, expected);
}

/** For secrets that are looked up later: only this is stored. */
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Someone who can't sign in by themselves, only with the links in their emails. See guests.ts. */
export const isGuest = (r: Record<string, unknown>) => !r.password_hash && !r.google_sub;

export function toUser(r: Record<string, unknown>): User {
  return {
    id: Number(r.id),
    name: String(r.name),
    email: String(r.email),
    role: r.role === 'admin' ? 'admin' : 'user',
    kind: r.kind === 'maker' || r.kind === 'user' ? r.kind : null,
    emailNotify: Number(r.email_notify ?? 1) === 1,
    language: isLang(r.language) ? r.language : '',
    google: !!r.google_sub,
    hasPassword: !!r.password_hash,
    guest: isGuest(r),
    createdAt: String(r.created_at),
  };
}

export function startSession(res: Response, req: Request, userId: number): void {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, expires);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_DAYS * 86_400_000,
    path: '/',
  });
}

export function endSession(req: Request, res: Response): void {
  const token = readCookie(req, COOKIE);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
}

export function endAllSessions(userId: number): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

/** Attaches res.locals.user when a valid session cookie is present. */
export function loadUser(req: Request, res: Response, next: NextFunction): void {
  const token = readCookie(req, COOKIE);
  if (token) {
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(sha256(token), Date.now());
    if (row) res.locals.user = toUser(row);
  }
  next();
}

export function currentUser(res: Response): User | null {
  return (res.locals.user as User | undefined) ?? null;
}

/** The signed-in user; throws 401 otherwise. */
export function me(res: Response): User {
  const user = currentUser(res);
  if (!user) throw new HttpError(401, 'Please sign in.');
  return user;
}

export function requireUser(_req: Request, res: Response, next: NextFunction): void {
  me(res);
  next();
}

/** The site owner, for what concerns the site itself. */
export function requireAdmin(_req: Request, res: Response, next: NextFunction): void {
  if (me(res).role !== 'admin') throw new HttpError(403, 'Only the site owner can do this.');
  next();
}

/** For a Maker's own printers, spools and requests. Every route behind it must also check whose they are. */
export function requireMaker(_req: Request, res: Response, next: NextFunction): void {
  if (me(res).kind !== 'maker') throw new HttpError(403, 'Only Makers can do this.');
  next();
}

export function pruneSessions(): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(Date.now());
  db.prepare('DELETE FROM guest_links WHERE expires_at <= ?').run(Date.now());
}
