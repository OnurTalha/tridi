import { db } from './db.ts';
import type { PublicSettings, Settings } from '../shared/types.ts';
import { APP_NAME } from '../shared/presets.ts';

export const DEFAULT_SETTINGS: Settings = {
  shopName: APP_NAME,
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
  publicUrl: '',
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: '',
  smtpPass: '',
  smtpFrom: '',
  notifyOwner: true,
  autoTrack: true,
  slicerEnabled: true,
  slicerPath: '',
  googleClientId: '',
  googleClientSecret: '',
};

export function getSettings(): Settings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    const raw = stored.get(key);
    if (raw === undefined) continue;
    if (typeof def === 'number') out[key] = Number(raw) || 0;
    else if (typeof def === 'boolean') out[key] = raw === 'true' || raw === '1';
    else out[key] = raw;
  }
  return out as unknown as Settings;
}

export function saveSettings(patch: Partial<Settings>): void {
  const stmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS) || value === undefined) continue;
    stmt.run(key, String(value));
  }
}

export function publicSettings(s: Settings = getSettings()): PublicSettings {
  return {
    shopName: s.shopName,
    announcement: s.announcement,
    paymentInfo: s.paymentInfo,
    startupMinutes: s.startupMinutes,
    changeoverMinutes: s.changeoverMinutes,
  };
}
