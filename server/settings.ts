/** Two sets of settings: the site's own, for the site owner, and each Maker's, for their printers and prices. */
import { db } from './db.ts';
import type { MakerSettings, Settings } from '../shared/types.ts';
import { APP_NAME } from '../shared/presets.ts';

const DEFAULT_SETTINGS: Settings = {
  shopName: APP_NAME,
  publicUrl: '',
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: '',
  autoTrack: true,
  slicerEnabled: true,
  slicerPath: '',
  googleClientId: '',
  googleClientSecret: '',
};

const DEFAULT_MAKER_SETTINGS: MakerSettings = {
  makerName: '',
  contact: '',
  announcement: '',
  paymentInfo: '',
  startupMinutes: 6,
  changeoverMinutes: 15,
  electricityPrice: 0.15,
  baseFee: 0,
  markupPct: 0,
  minCharge: 0,
  roundTo: 0.5,
  wastePct: 5,
  notifyOwner: true,
  pageOn: false,
  pageAddress: '',
  pageGuests: true,
};

type Rows = { key: string; value: string }[];

/** Stored values over the defaults, each in the type its default has. */
function fill<T extends object>(defaults: T, rows: Rows): T {
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const out = { ...defaults } as Record<string, unknown>;
  for (const [key, def] of Object.entries(defaults)) {
    const raw = stored.get(key);
    if (raw === undefined) continue;
    if (typeof def === 'number') out[key] = Number(raw) || 0;
    else if (typeof def === 'boolean') out[key] = raw === 'true' || raw === '1';
    else out[key] = raw;
  }
  return out as T;
}

const changes = <T extends object>(defaults: T, patch: Partial<T>) => Object.entries(patch).filter(([key, value]) => key in defaults && value !== undefined);

export function getSettings(): Settings {
  return fill(DEFAULT_SETTINGS, db.prepare('SELECT key, value FROM settings').all() as Rows);
}

export function saveSettings(patch: Partial<Settings>): void {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [key, value] of changes(DEFAULT_SETTINGS, patch)) stmt.run(key, String(value));
}

/** A Maker's settings. Without a Maker (their account was deleted), the defaults. */
export function getMakerSettings(makerId: number | null): MakerSettings {
  const rows = makerId === null ? [] : (db.prepare('SELECT key, value FROM maker_settings WHERE maker_id = ?').all(makerId) as Rows);
  return fill(DEFAULT_MAKER_SETTINGS, rows);
}

export function saveMakerSettings(makerId: number, patch: Partial<MakerSettings>): void {
  const stmt = db.prepare(
    'INSERT INTO maker_settings (maker_id, key, value) VALUES (?, ?, ?) ON CONFLICT(maker_id, key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, value] of changes(DEFAULT_MAKER_SETTINGS, patch)) stmt.run(makerId, key, String(value));
}
