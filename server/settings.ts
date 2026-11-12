import crypto from 'node:crypto';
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
  inviteCode: '',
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
};

export function newInviteCode(): string {
  // Short, readable, no ambiguous characters.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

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
  const settings = out as unknown as Settings;
  if (!settings.inviteCode) {
    settings.inviteCode = newInviteCode();
    saveSettings({ inviteCode: settings.inviteCode });
  }
  return settings;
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
