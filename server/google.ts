import crypto from 'node:crypto';
import type { Request } from 'express';
import { getSettings } from './settings.ts';

// Signing in with Google: OpenID Connect's authorization code flow, all on the server, so the pages
// load nothing from Google. https://developers.google.com/identity/openid-connect/openid-connect
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const TIMEOUT_MS = 12_000;

export interface GoogleProfile {
  /** Google's permanent id for the person. */
  sub: string;
  email: string;
  name: string;
}

/** What has to come back unchanged from Google; kept in a cookie meanwhile. */
export interface GoogleAttempt {
  state: string;
  nonce: string;
  verifier: string;
}

export function googleEnabled(): boolean {
  const s = getSettings();
  return s.googleClientId !== '' && s.googleClientSecret !== '';
}

/** Where people reach the app: the address in Settings, or the one they're using. */
export function appOrigin(req: Request): string {
  const { publicUrl } = getSettings();
  return publicUrl ? new URL(publicUrl).origin : `${req.protocol}://${req.get('host')}`;
}

/** Must match the address in Google's console exactly. */
const redirectUri = (origin: string) => `${origin}/api/auth/google/callback`;

const random = () => crypto.randomBytes(32).toString('base64url');

export function startGoogle(origin: string): { url: string; attempt: GoogleAttempt } {
  const attempt = { state: random(), nonce: random(), verifier: random() };
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: getSettings().googleClientId,
    redirect_uri: redirectUri(origin),
    response_type: 'code',
    scope: 'openid email profile',
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: crypto.createHash('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return { url: url.toString(), attempt };
}

/** Trades Google's code for who the person is. Throws when anything doesn't add up. */
export async function finishGoogle(origin: string, code: string, attempt: GoogleAttempt): Promise<GoogleProfile> {
  const s = getSettings();
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: s.googleClientId,
      client_secret: s.googleClientSecret,
      redirect_uri: redirectUri(origin),
      code_verifier: attempt.verifier,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  // Google's error code ("invalid_client", "redirect_uri_mismatch") says what to fix, and holds nothing secret.
  must(res.ok, `Google answered ${res.status} ${String(data?.error ?? '').slice(0, 100)}`);
  return readIdToken(data?.id_token, s.googleClientId, attempt.nonce);
}

function must(ok: boolean, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

/**
 * The token came straight from Google over HTTPS in exchange for our secret, so its signature needs no
 * check of its own (Google's docs say the same). Who it's for, how old it is and the nonce still do.
 */
function readIdToken(token: unknown, clientId: string, nonce: string): GoogleProfile {
  must(typeof token === 'string', 'no ID token');
  const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
  must(ISSUERS.includes(String(claims.iss)), 'wrong issuer');
  must(claims.aud === clientId, 'made for another app');
  must(typeof claims.exp === 'number' && claims.exp * 1000 > Date.now(), 'expired');
  must(claims.nonce === nonce, 'wrong nonce');
  must(typeof claims.sub === 'string' && claims.sub !== '' && claims.sub.length <= 255, 'no account id');
  const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
  must(/^[^\s@]+@[^\s@]+$/.test(email) && email.length <= 200, 'no email address');
  must(claims.email_verified === true, 'email address not verified');
  const name = typeof claims.name === 'string' ? claims.name.trim().slice(0, 80) : '';
  return { sub: claims.sub, email, name: name || email.split('@')[0].slice(0, 80) };
}

/** A path in this app to go to after signing in; anything else becomes the home page. */
export function localPath(v: unknown): string {
  if (typeof v !== 'string' || !v.startsWith('/') || v.length > 500) return '/';
  try {
    const url = new URL(v, 'http://app.invalid');
    const path = url.pathname + url.search + url.hash;
    return url.origin === 'http://app.invalid' && !path.startsWith('//') ? path : '/';
  } catch {
    return '/';
  }
}
