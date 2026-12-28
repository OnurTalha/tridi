/**
 * Slicing on another computer, e.g. the owner's Mac when the app runs on a small server.
 *
 * The helper there (worker.ts) asks this server for work, so that computer accepts no connections.
 * It's let in by a token the owner creates in Settings; only the token's hash is kept. One helper
 * works at a time, on one print at a time. When it goes quiet, its work is dropped and quotes fall
 * back to estimates.
 */
import crypto from 'node:crypto';
import { db } from '../db.ts';
import { dropSlice, finishSlice, startSlice } from './store.ts';
import type { SliceInput } from './engine.ts';
import type { SlicedInfo, SlicerWorkerStatus } from '../../shared/types.ts';

/** Raise when the messages between server and helper change; an older helper is asked to update. */
export const WORKER_PROTOCOL = 2;
/** How long the helper's question for work is held open. Below the 100 s that proxies like Cloudflare allow. */
const HOLD_MS = 20_000;
/** No sign of life for this long: it's off or asleep. It reports at least every 20 s. */
const OFFLINE_AFTER_MS = 45_000;
/** A print the helper fails to finish (crash, restart) is handed out this many times. */
const MAX_TRIES = 2;

interface RemoteTask {
  key: string;
  input: SliceInput;
  tries: number;
}

const queue: RemoteTask[] = [];
let current: RemoteTask | null = null;
let wake: (() => void) | null = null;
let seen: { at: number; name: string; version: string | null; error: string | null } | null = null;

// ---------- the token ----------

const TOKEN_KEY = 'slicerWorkerToken'; // in the settings table, but not one of the settings sent to the app
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const storedHash = () => (db.prepare('SELECT value FROM settings WHERE key = ?').get(TOKEN_KEY) as { value: string } | undefined)?.value ?? null;

export const workerConfigured = () => storedHash() !== null;

/** Makes a token for a helper; an earlier one stops working. */
export function createWorkerToken(): string {
  const token = crypto.randomBytes(24).toString('base64url');
  removeWorker();
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(TOKEN_KEY, sha256(token));
  return token;
}

export function removeWorker(): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(TOKEN_KEY);
  for (const t of [...queue]) forgetRemote(t.key);
  if (current) forgetRemote(current.key);
  seen = null;
}

export function isWorkerToken(token: string): boolean {
  const hash = storedHash();
  return !!hash && crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(sha256(token)));
}

// ---------- presence ----------

export const workerOnline = () => !!seen && !seen.error && Date.now() - seen.at < OFFLINE_AFTER_MS;

export function workerStatus(): SlicerWorkerStatus | null {
  if (!workerConfigured()) return null;
  return {
    online: workerOnline(),
    name: seen?.name ?? null,
    version: seen?.version ?? null,
    error: seen && Date.now() - seen.at < 2 * 60_000 ? seen.error : null,
    lastSeenAt: seen ? new Date(seen.at).toISOString() : null,
  };
}

export function workerSeen(who?: { name: string; version: string | null; error: string | null }): void {
  if (who) seen = { ...who, at: Date.now() };
  else if (seen) seen.at = Date.now();
}

// ---------- work ----------

export function enqueueRemote(key: string, input: SliceInput): void {
  // Newer settings for the same upload replace anything still waiting.
  for (const t of queue.filter((q) => q.input.uploadId === input.uploadId)) forgetRemote(t.key);
  startSlice(key, input.uploadId);
  queue.push({ key, input, tries: 0 });
  wake?.();
}

export function forgetRemote(key: string): void {
  const i = queue.findIndex((t) => t.key === key);
  if (i !== -1) queue.splice(i, 1);
  if (current?.key === key) current = null;
  dropSlice(key);
}

/** The next print to slice, waiting a while for one. Null when there's none, or the helper hung up. */
export async function claimTask(gone: AbortSignal): Promise<RemoteTask | null> {
  if (current) {
    // It's asking for work, so it isn't slicing what it was given: it was restarted or lost the connection.
    const lost = current;
    current = null;
    if (lost.tries < MAX_TRIES) queue.unshift(lost);
    else finishSlice(lost.key, new Error('Slicing was interrupted.'));
  }
  if (queue.length === 0) {
    wake?.(); // only one question is held open at a time
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        gone.removeEventListener('abort', done);
        if (wake === done) wake = null;
        resolve();
      };
      const timer = setTimeout(done, HOLD_MS);
      gone.addEventListener('abort', done);
      wake = done;
    });
  }
  if (gone.aborted || current) return null;
  const task = queue.shift() ?? null;
  if (!task) return null;
  task.tries++;
  current = task;
  db.prepare("UPDATE slices SET status = 'running' WHERE key = ?").run(task.key);
  return task;
}

/** The print the helper is working on, if it's still wanted. */
export const currentTask = (key: string) => (current?.key === key ? current : null);

export function finishTask(key: string, outcome: SlicedInfo | Error): void {
  if (current?.key !== key) return;
  current = null;
  finishSlice(key, outcome);
}
