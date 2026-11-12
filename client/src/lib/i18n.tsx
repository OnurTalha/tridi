import { Fragment, createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { LANGUAGES, isLang, localeOf, percent, translate, translateMessage, type Lang, type Vars } from '../../../shared/i18n.ts';

const STORAGE_KEY = 'printdesk.lang';

/** Saved choice on this device, else the browser's language. */
function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* storage blocked */
  }
  const prefs = typeof navigator !== 'undefined' ? (navigator.languages ?? [navigator.language]) : [];
  return prefs.some((l) => /^tr\b/i.test(l)) ? 'tr' : 'en';
}

// The current language lives here so plain functions (formatters, labels) can translate too.
// Changing it re-mounts the app (see LanguageProvider), so every screen re-renders in the new language.
let current: Lang = detect();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export const getLang = () => current;
/** Locale for Intl / toLocale…String; undefined keeps the browser's own format. */
export const locale = () => localeOf(current);

/** Translated text with {placeholders} filled in. */
export const t = (text: string, vars?: Vars) => translate(current, text, vars);
/** Translates a finished English message from the server (errors, notes). */
export const tm = (message: string) => translateMessage(current, message);
/** "15%" / "%15". */
export const pct = (n: number | string) => percent(current, n);

type Tag = (children: ReactNode) => ReactNode;
const DEFAULT_TAGS: Record<string, Tag> = {
  b: (c) => <b>{c}</b>,
  strong: (c) => <strong>{c}</strong>,
  mono: (c) => <span className="mono">{c}</span>,
};

function withVars(text: string, vars: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const m = part.match(/^\{(\w+)\}$/);
    return <Fragment key={i}>{m && m[1] in vars ? vars[m[1]] : part}</Fragment>;
  });
}

/**
 * Translated text that can contain markup: <b>…</b>, <mono>…</mono> or custom tags (e.g. a link),
 * and {placeholders} holding text or React elements.
 */
export function tr(text: string, vars: Record<string, ReactNode> = {}, tags: Record<string, Tag> = {}): ReactNode {
  const s = translate(current, text);
  const out: ReactNode[] = [];
  // split() returns [text, <tag>…</tag>, tagName, text, …]; every third item is the tag-name capture.
  s.split(/(<(\w+)>[\s\S]*?<\/\2>)/).forEach((part, i) => {
    if (i % 3 === 2 || !part) return;
    const m = part.match(/^<(\w+)>([\s\S]*)<\/\1>$/);
    if (m) {
      const tag = tags[m[1]] ?? DEFAULT_TAGS[m[1]] ?? ((c: ReactNode) => c);
      out.push(<Fragment key={i}>{tag(withVars(m[2], vars))}</Fragment>);
    } else {
      out.push(<Fragment key={i}>{withVars(part, vars)}</Fragment>);
    }
  });
  return out;
}

interface LangValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
}
const LangContext = createContext<LangValue>({ lang: current, setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current);
  const setLang = useCallback((next: Lang) => {
    if (next === current) return;
    current = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage blocked: the choice still applies until reload */
    }
    document.documentElement.lang = next;
    setState(next);
  }, []);
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

/** Re-mounts its children when the language changes, so everything re-renders translated. */
export function LangBoundary({ children }: { children: ReactNode }) {
  const { lang } = useLang();
  return <Fragment key={lang}>{children}</Fragment>;
}

/** EN / TR switch. `onChange` runs after switching (e.g. to save the choice to the account). */
export function LanguageSwitch({ onChange }: { onChange?: (lang: Lang) => void }) {
  const { lang, setLang } = useLang();
  return (
    <div className="lang-switch" role="group" aria-label={t('Language')}>
      {LANGUAGES.map((l) => (
        <button
          key={l.value}
          type="button"
          className={l.value === lang ? 'on' : ''}
          aria-pressed={l.value === lang}
          title={l.label}
          onClick={() => {
            setLang(l.value);
            onChange?.(l.value);
          }}
        >
          {l.short}
        </button>
      ))}
    </div>
  );
}
