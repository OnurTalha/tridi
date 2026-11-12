/**
 * Languages. The English text in the code is the key; other languages map it to a translation
 * (see i18n-tr.ts). Missing translations fall back to English. `npm run i18n:check` lists them.
 *
 * Placeholders look like {name}. The server answers in English; the app translates those
 * messages with translateMessage(), which also understands templates like "{field} is required.".
 */
import { TR } from './i18n-tr.ts';

export type Lang = 'en' | 'tr';

export const LANGUAGES: { value: Lang; label: string; short: string }[] = [
  { value: 'en', label: 'English', short: 'EN' },
  { value: 'tr', label: 'Türkçe', short: 'TR' },
];

export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'tr';

/** Locale for dates and numbers. English keeps the browser's own format, as before. */
export const localeOf = (lang: Lang): string | undefined => (lang === 'tr' ? 'tr-TR' : undefined);

export type Vars = Record<string, string | number>;

const DICTS: Record<Lang, Record<string, string> | null> = { en: null, tr: TR };

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** Translates English source text, then fills in {placeholders}. */
export function translate(lang: Lang, text: string, vars?: Vars): string {
  return fill(DICTS[lang]?.[text] ?? text, vars);
}

interface Pattern {
  re: RegExp;
  key: string;
  names: string[];
}
const patternCache = new Map<Lang, Pattern[]>();

/** Dictionary keys with placeholders, as regexes; the most literal text first so the most specific one wins. */
function patternsFor(lang: Lang): Pattern[] {
  let list = patternCache.get(lang);
  if (!list) {
    list = Object.keys(DICTS[lang] ?? {})
      .filter((k) => /\{\w+\}/.test(k) && k.replace(/\{\w+\}/g, '').trim().length >= 4)
      .map((key) => {
        const names: string[] = [];
        const src = key
          .split(/(\{\w+\})/)
          .map((part) => {
            const m = part.match(/^\{(\w+)\}$/);
            if (m) {
              names.push(m[1]);
              return '(.+?)';
            }
            return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          })
          .join('');
        return { re: new RegExp(`^${src}$`, 's'), key, names };
      })
      .sort((a, b) => b.key.replace(/\{\w+\}/g, '').length - a.key.replace(/\{\w+\}/g, '').length);
    patternCache.set(lang, list);
  }
  return list;
}

/**
 * Translates a finished English message (a server error, a stored note). Exact matches first,
 * then templates; the parts filled into a template are translated too ("Name" in "Name is required.").
 */
export function translateMessage(lang: Lang, message: string, depth = 0): string {
  const dict = DICTS[lang];
  if (!dict || !message) return message;
  const exact = dict[message];
  if (exact !== undefined) return exact;
  if (depth > 2) return message;
  for (const p of patternsFor(lang)) {
    const m = message.match(p.re);
    if (!m) continue;
    const vars: Vars = {};
    p.names.forEach((n, i) => {
      vars[n] = translateMessage(lang, m[i + 1], depth + 1);
    });
    return fill(dict[p.key], vars);
  }
  return message;
}

/** "15%" / "%15". */
export const percent = (lang: Lang, n: number | string) => (lang === 'tr' ? `%${n}` : `${n}%`);

/** "1 h 36 min" / "1 sa 36 dk". */
export function formatDuration(lang: Lang, totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const u = lang === 'tr' ? { d: ' gün', h: ' sa', m: ' dk' } : { d: ' d', h: ' h', m: ' min' };
  if (d > 0) return h ? `${d}${u.d} ${h}${u.h}` : `${d}${u.d}`;
  if (h > 0) return m ? `${h}${u.h} ${m}${u.m}` : `${h}${u.h}`;
  if (m > 0) return `${m}${u.m}`;
  return s > 0 ? `<1${u.m}` : `0${u.m}`;
}
