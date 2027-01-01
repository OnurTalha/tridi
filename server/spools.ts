/**
 * Every change to a spool's grams goes through logSpool(), so the spool's history (spool_log)
 * always explains its number: prints, the Maker's own prints, weighing, corrections and new rolls.
 */
import { db, nowIso } from './db.ts';
import { LOW_STOCK_G } from '../shared/presets.ts';
import type { SpoolLogEntry, SpoolLogKind } from '../shared/types.ts';

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface SpoolChange {
  /** Grams to add (+) or take off (−). */
  delta?: number;
  /** Or: grams left from now on. */
  set?: number;
  jobId?: number | null;
  runId?: number | null;
  note?: string;
}

export interface SpoolChangeResult {
  makerId: number | null;
  before: number;
  after: number;
  /** Stock (roll + spares) just dropped below the low mark. */
  crossedLow: boolean;
  colorName: string;
  material: string;
}

/** Changes a spool's grams left and logs why. Run it inside a transaction with related writes. */
export function logSpool(filamentId: number, kind: SpoolLogKind, change: SpoolChange): SpoolChangeResult | null {
  const row = db.prepare('SELECT maker_id, remaining, spares, spool_weight, color_name, material FROM filaments WHERE id = ?').get(filamentId) as
    | { maker_id: number | null; remaining: number; spares: number; spool_weight: number; color_name: string; material: string }
    | undefined;
  if (!row) return null;
  const before = row.remaining;
  const after = round1(Math.max(0, change.set !== undefined ? change.set : before + (change.delta ?? 0)));
  const delta = round1(after - before);
  db.prepare('UPDATE filaments SET remaining = ? WHERE id = ?').run(after, filamentId);
  db.prepare('INSERT INTO spool_log (filament_id, at, kind, delta, remaining, job_id, run_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    filamentId,
    nowIso(),
    kind,
    delta,
    after,
    change.jobId ?? null,
    change.runId ?? null,
    change.note ?? '',
  );
  const spare = row.spares * row.spool_weight;
  return {
    makerId: row.maker_id,
    before,
    after,
    crossedLow: before + spare >= LOW_STOCK_G && after + spare < LOW_STOCK_G,
    colorName: row.color_name,
    material: row.material,
  };
}

/** A spool's history, newest first. */
export function spoolLog(filamentId: number, limit = 200): SpoolLogEntry[] {
  const rows = db
    .prepare(
      `SELECT l.*, j.title AS job_title FROM spool_log l LEFT JOIN jobs j ON j.id = l.job_id
       WHERE l.filament_id = ? ORDER BY l.at DESC, l.id DESC LIMIT ?`,
    )
    .all(filamentId, limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    at: String(r.at),
    kind: String(r.kind) as SpoolLogKind,
    delta: Number(r.delta),
    remaining: r.remaining === null ? null : Number(r.remaining),
    jobId: r.job_id === null ? null : Number(r.job_id),
    jobTitle: r.job_title === null || r.job_title === undefined ? null : String(r.job_title),
    runId: r.run_id === null ? null : Number(r.run_id),
    note: String(r.note ?? ''),
  }));
}

const USED_KINDS = "('print', 'own')";

/** Per spool: grams used by prints in the last 30 days, and when a print last used it. */
export function usageBySpool(): Map<number, { used30d: number; lastUsedAt: string | null }> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = db
    .prepare(
      `SELECT filament_id AS id,
              SUM(CASE WHEN at >= ? THEN -delta ELSE 0 END) AS used,
              MAX(at) AS last
       FROM spool_log WHERE kind IN ${USED_KINDS} AND delta < 0
       GROUP BY filament_id`,
    )
    .all(since) as { id: number; used: number; last: string | null }[];
  return new Map(rows.map((r) => [r.id, { used30d: round1(r.used ?? 0), lastUsedAt: r.last }]));
}
