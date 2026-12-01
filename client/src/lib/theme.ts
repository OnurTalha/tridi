// Light or dark colours. Tridi follows the device's setting unless the person picks light or dark,
// which is saved in this browser only. client/index.html applies the saved choice before the first
// paint; tokens.css does the rest through [data-theme] on <html>.
import { useSyncExternalStore } from 'react';

export type Theme = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

/** Also read by the inline script in client/index.html. */
const STORAGE_KEY = 'tridi.theme';
const CHANGED = 'tridi:theme';
/** Browser bar colours: each theme's `plate`, as in the theme-color tags in client/index.html. */
const BAR: Record<Scheme, string> = { light: '#F7F3EC', dark: '#15130F' };

const isScheme = (v: unknown): v is Scheme => v === 'light' || v === 'dark';
const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

function saved(): Theme {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (isScheme(v)) return v;
  } catch {
    /* storage blocked */
  }
  return 'system';
}

let current: Theme = saved();

function apply() {
  const root = document.documentElement;
  if (current === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', current);
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = BAR[current === 'system' ? (meta.media.includes('dark') ? 'dark' : 'light') : current];
  }
}

export const getTheme = () => current;
/** The colours on screen now. */
export const currentScheme = (): Scheme => (current === 'system' ? (darkQuery().matches ? 'dark' : 'light') : current);

export function setTheme(next: Theme) {
  if (next === current) return;
  current = next;
  try {
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* storage blocked: the choice still applies until reload */
  }
  apply();
  window.dispatchEvent(new Event(CHANGED));
}

if (typeof window !== 'undefined') {
  apply();
  // Changed in another tab.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return;
    current = saved();
    apply();
    window.dispatchEvent(new Event(CHANGED));
  });
}

function subscribe(onChange: () => void) {
  const mq = darkQuery();
  mq.addEventListener('change', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    mq.removeEventListener('change', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The chosen theme and the colours on screen; re-renders when either changes. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme);
  const scheme = useSyncExternalStore(subscribe, currentScheme);
  return { theme, scheme, setTheme };
}
