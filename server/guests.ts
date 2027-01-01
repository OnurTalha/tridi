/**
 * People who send a request from a Maker's page with only a name and an email address. Nothing reaches
 * the Maker before they open the link we email them, so the address is known to be theirs.
 *
 * From then on they're a user without a way to sign in (`isGuest` in auth.ts): the links in their emails
 * let them in. Once they set a password or connect Google it's an account like any other, and the links
 * stop letting anyone in.
 */
import crypto from 'node:crypto';
import { db } from './db.ts';
import { sha256 } from './auth.ts';
import type { Lang } from '../shared/i18n.ts';
import type { GuestRequest, ModelAnalysis, QuoteRequest } from '../shared/types.ts';

/** How long someone has to confirm their email address. */
export const CONFIRM_HOURS = 24;
/** How long the links in a guest's other emails let them in. */
const FOLLOW_DAYS = 90;
const HOUR = 3_600_000;
const followUntil = () => Date.now() + FOLLOW_DAYS * 24 * HOUR;

/** A request that waits for its sender to confirm their email address. */
export interface PendingRequest {
  email: string;
  name: string;
  language: Lang | '';
  /** What the page after the link shows. */
  shown: GuestRequest;
  /** New print with the same picks, in case the address got an account in the meantime. */
  picks: string;
  analysis: ModelAnalysis;
  image: string | null;
  send: { title: string; notes: string; printerId: number; quantity: number; filaments: QuoteRequest['filaments']; expectedTotal: number };
}

export interface GuestLink {
  hash: string;
  /** Whose link it is; null until they've confirmed. */
  userId: number | null;
  pending: PendingRequest | null;
}

function add(userId: number | null, pending: PendingRequest | null, until: number): string {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO guest_links (token_hash, user_id, request, expires_at) VALUES (?, ?, ?, ?)').run(
    sha256(token),
    userId,
    pending && JSON.stringify(pending),
    until,
  );
  return token;
}

/** Where a link leads. The secret is after the #, so it never reaches a server log. */
const pathOf = (token: string, to?: string) => `/request${to ? `?${new URLSearchParams({ to })}` : ''}#${token}`;

/** Keeps a request until its sender confirms it. Answers with the path for their email. */
export const holdRequest = (pending: PendingRequest) => pathOf(add(null, pending, Date.now() + CONFIRM_HOURS * HOUR));

/** A page of the app, as a link that lets this guest in. */
export const guestPath = (userId: number, to: string) => pathOf(add(userId, null, followUntil()), to);

export function findLink(token: unknown): GuestLink | null {
  const hash = sha256(typeof token === 'string' ? token : '');
  const r = db.prepare('SELECT user_id, request FROM guest_links WHERE token_hash = ? AND expires_at > ?').get(hash, Date.now()) as
    | { user_id: number | null; request: string | null }
    | undefined;
  return r ? { hash, userId: r.user_id, pending: r.request === null ? null : (JSON.parse(r.request) as PendingRequest) } : null;
}

/** The request was confirmed: from now on its link opens what they sent. */
export function claimLink(link: GuestLink, userId: number): void {
  db.prepare('UPDATE guest_links SET user_id = ?, request = NULL, expires_at = ? WHERE token_hash = ?').run(userId, followUntil(), link.hash);
}
