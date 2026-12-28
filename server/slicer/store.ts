// The `slices` table: one row per configuration that was sliced or is waiting to be.
import path from 'node:path';
import { db, nowIso } from '../db.ts';
import { uploadDir } from '../repo.ts';
import type { SlicedInfo } from '../../shared/types.ts';

export const sliceDir = (uploadId: string, key: string) => path.join(uploadDir(uploadId), 'slices', key);

export function startSlice(key: string, uploadId: string): void {
  db.prepare("INSERT INTO slices (key, upload_id, status) VALUES (?, ?, 'queued')").run(key, uploadId);
}

/** Forgets a slice that hasn't finished. */
export function dropSlice(key: string): void {
  db.prepare("DELETE FROM slices WHERE key = ? AND status IN ('queued', 'running')").run(key);
}

export function finishSlice(key: string, outcome: SlicedInfo | Error): void {
  if (outcome instanceof Error) {
    db.prepare("UPDATE slices SET status = 'failed', error = ?, finished_at = ? WHERE key = ?").run(outcome.message, nowIso(), key);
  } else {
    db.prepare("UPDATE slices SET status = 'done', result = ?, finished_at = ? WHERE key = ?").run(JSON.stringify(outcome), nowIso(), key);
  }
}
