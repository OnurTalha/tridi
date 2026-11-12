import type { JobStatus, PrinterStatus } from '../../../shared/types.ts';
import type { Tone } from '../components/ui.tsx';
import { formatDuration } from '../../../shared/i18n.ts';
import { CURRENCY } from '../../../shared/presets.ts';
import { getLang, locale, t } from './i18n.tsx';

/** "1 h 36 min" / "1 sa 36 dk". */
export const duration = (totalSeconds: number) => formatDuration(getLang(), totalSeconds);

/** Number with fixed decimals: "11.0" / "11,0". */
export const decimal = (n: number, digits: number) => fixed(n, digits);
function fixed(n: number, digits: number): string {
  return getLang() === 'en' ? n.toFixed(digits) : n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

const moneyFormats = new Map<string, Intl.NumberFormat>();
/** Turkish lira: "₺184.50" in English, "₺184,50" in Turkish. */
export function money(value: number): string {
  const lang = getLang();
  let f = moneyFormats.get(lang);
  if (!f) {
    f = new Intl.NumberFormat(locale(), { style: 'currency', currency: CURRENCY, currencyDisplay: 'narrowSymbol' });
    moneyFormats.set(lang, f);
  }
  return f.format(value);
}

export function grams(g: number): string {
  if (g >= 1000) return `${fixed(g / 1000, 2)} kg`;
  if (g >= 100) return `${Math.round(g)} g`;
  return `${fixed(g, 1)} g`;
}

export function mm(n: number): string {
  return n >= 100 ? Math.round(n).toString() : fixed(n, 1).replace(/[.,]0$/, '');
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** "18:40", "tomorrow 09:10", "Tue 09:10", "12 Nov 09:10". */
export function clock(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return t('tomorrow {time}', { time });
  if (days === -1) return t('yesterday {time}', { time });
  if (days > 1 && days < 7) return `${d.toLocaleDateString(locale(), { weekday: 'short' })} ${time}`;
  return `${d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })} ${time}`;
}

/** "in 2h 10m", "5m ago", "now". */
export function relative(iso: string | null | undefined): string {
  if (!iso) return '';
  const diff = Date.parse(iso) - Date.now();
  if (Math.abs(diff) < 60_000) return t('now');
  return diff > 0 ? t('in {time}', { time: duration(diff / 1000) }) : t('{time} ago', { time: duration(-diff / 1000) });
}

export function date(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

export function fileSize(bytes: number): string {
  if (bytes >= 1048576) return `${fixed(bytes / 1048576, 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Labels are getters so they're read in the current language. Tones follow the design system's status colours.
export const JOB_STATUS: Record<JobStatus, { readonly label: string; tone: Tone }> = {
  queued: { get label() { return t('Queued'); }, tone: 'queued' },
  printing: { get label() { return t('Printing'); }, tone: 'printing' },
  completed: { get label() { return t('Ready'); }, tone: 'done' },
  failed: { get label() { return t('Failed'); }, tone: 'failed' },
  cancelled: { get label() { return t('Cancelled'); }, tone: 'declined' },
  rejected: { get label() { return t('Declined'); }, tone: 'declined' },
};

export const PRINTER_STATUS: Record<PrinterStatus, { readonly label: string; tone: Tone }> = {
  idle: { get label() { return t('Idle'); }, tone: 'done' },
  printing: { get label() { return t('Printing'); }, tone: 'printing' },
  paused: { get label() { return t('Paused'); }, tone: 'paused' },
  maintenance: { get label() { return t('Maintenance'); }, tone: 'warning' },
  offline: { get label() { return t('Offline'); }, tone: 'neutral' },
};

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/** "cute-dragon_v2.gcode.3mf" -> "Cute dragon v2" */
export function titleFromFilename(filename: string): string {
  const base = filename.replace(/(\.gcode)?\.(3mf|stl|obj|gcode|gco|g)$/i, '').replace(/[_-]+/g, ' ').trim();
  return base ? base.charAt(0).toLocaleUpperCase(locale()) + base.slice(1) : t('My print');
}

/** "https://makerworld.com/en/models/123456-cute-dragon#profileId-1" -> "Cute dragon" */
export function titleFromUrl(url: string): string | null {
  const m = url.match(/\/models\/\d+-([a-z0-9-]+)/i);
  if (!m) return null;
  const text = m[1].replace(/-/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : null;
}
