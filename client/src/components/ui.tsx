import { useEffect, useRef, type ReactNode } from 'react';
import { IconAlert, IconError, IconInfo, IconX } from './icons.tsx';
import { pct, t, tm } from '../lib/i18n.tsx';
import type { QuoteIssue } from '../../../shared/types.ts';

/**
 * Badge colours and glyphs, from the design system's StatusBadge. `queued`, `paused`, `warning`
 * and `neutral` share the neutral fill and differ by glyph; `neutral` has none.
 */
export type Tone = 'neutral' | 'draft' | 'queued' | 'printing' | 'done' | 'failed' | 'declined' | 'owes' | 'paused' | 'warning';
type Glyph = Exclude<Tone, 'neutral'>;

// 16px filled glyphs. draft…owes are the design system's own; paused and warning are drawn to match.
const GLYPHS: Record<Glyph, string> = {
  draft: 'M3 11.5V13h1.5L11 6.5 9.5 5 3 11.5zM10.5 4l1.5 1.5 1-1L11.5 3l-1 1z',
  queued: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm0 1.5a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm-.75 1.5v3.3l2.4 1.4.75-1.3-1.65-.95V5.5h-1.5z',
  printing: 'M2 3h12v3H2zM6 7.5h4V10H6zM6 11h4v2.5H6z',
  done: 'M6.6 10.6 3.9 7.9 2.8 9l3.8 3.8 6.6-6.6-1.1-1.1z',
  failed: 'M4.2 3.1 3.1 4.2 6.9 8l-3.8 3.8 1.1 1.1L8 9.1l3.8 3.8 1.1-1.1L9.1 8l3.8-3.8-1.1-1.1L8 6.9z',
  declined:
    'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm0 1.5a4 4 0 0 1 3.2 6.4L5.6 4.8A4 4 0 0 1 8 4zM4.8 5.6l5.6 5.6A4 4 0 0 1 4.8 5.6z',
  owes: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm.75 2v.9c.9.2 1.6.8 1.75 1.7H9c-.1-.4-.5-.7-1-.7-.6 0-1 .3-1 .7 0 .5.5.6 1.3.8 1.2.3 2.2.7 2.2 1.9 0 .9-.7 1.6-1.75 1.8v.9h-1.5v-.9c-1-.2-1.7-.9-1.8-1.9h1.5c.1.5.5.8 1.1.8.6 0 1.1-.3 1.1-.7 0-.5-.5-.6-1.3-.8C6.7 8.7 5.6 8.3 5.6 7.1c0-.8.6-1.5 1.65-1.7v-.9h1.5z',
  paused: 'M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z',
  warning: 'M8 1.8 15.2 14.2H.8zM7.25 6.2v4h1.5v-4zm0 5.1v1.5h1.5v-1.5z',
};

/** Status word with its glyph and colour. `glyph` overrides the tone's glyph; `plain` drops it. */
export function Badge({ tone = 'neutral', glyph, plain, children }: { tone?: Tone; glyph?: Glyph; plain?: boolean; children: ReactNode }) {
  const g = plain ? undefined : (glyph ?? (tone === 'neutral' ? undefined : tone));
  return (
    <span className={`badge badge-${tone}`}>
      {g && (
        <svg viewBox="0 0 16 16" fill="currentColor" fillRule="evenodd" aria-hidden="true">
          <path d={GLYPHS[g]} />
        </svg>
      )}
      {children}
    </span>
  );
}

/** A filament colour. From 20px it's drawn as a spool, with a hole. */
export function Swatch({ hex, size = 18, title }: { hex: string; size?: number; title?: string }) {
  return <span className={`swatch ${size >= 20 ? 'swatch-spool' : ''}`} style={{ background: hex, width: size, height: size }} title={title} />;
}

/** Plain bar: uploads (filament) and what's left on a spool (neutral, or failed when low). */
export function Meter({ value, max = 1, tone }: { value: number; max?: number; tone?: 'neutral' | 'failed' }) {
  const p = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={`meter ${tone ? `meter-${tone}` : ''}`} role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${p}%` }} />
    </div>
  );
}

/** Print progress as stacked layers: filled segments, the percentage, and optionally the layer. */
export function LayerProgress({ value, detail, segments = 24 }: { value: number; detail?: string | null; segments?: number }) {
  const p = Math.max(0, Math.min(100, Math.round(value * 100)));
  const on = Math.round((p / 100) * segments);
  return (
    <div className="layers" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label={t('Print progress')}>
      <div className="layers-track" aria-hidden="true">
        {Array.from({ length: segments }, (_, i) => (
          <span key={i} className={`layers-seg ${i < on ? 'on' : ''}`} />
        ))}
      </div>
      <div className="layers-meta">
        <b>{pct(p)}</b>
        {detail && <span>{detail}</span>}
      </div>
    </div>
  );
}

/**
 * A labelled control. `group` is for controls made of several buttons (Segmented): a <label> would
 * press the first button when its text is clicked.
 */
export function Field({ label, hint, children, className, group }: { label: string; hint?: ReactNode; children: ReactNode; className?: string; group?: boolean }) {
  const inner = (
    <>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </>
  );
  return group ? (
    <div className={`field ${className ?? ''}`} role="group" aria-label={label}>
      {inner}
    </div>
  ) : (
    <label className={`field ${className ?? ''}`}>{inner}</label>
  );
}

/** Empty state: three layer bars, a title and one sentence. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-layers" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading">
      <span className="spinner" />
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <div className="error-note">{children}</div>;
}

/** A short note in a box: warning (neutral, with a warning icon) or info. */
export function Notice({ tone = 'warning', small, children }: { tone?: 'warning' | 'info'; small?: boolean; children: ReactNode }) {
  return (
    <div className={`issue issue-${tone} ${small ? 'small' : ''}`}>
      {tone === 'info' ? <IconInfo /> : <IconAlert />}
      <span>{children}</span>
    </div>
  );
}

/** Native <dialog>; mount it to open, unmount to close. */
export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'wide' : ''}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t('Close')}>
          <IconX />
        </button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </dialog>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  label?: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
          {o.hint && <small>{o.hint}</small>}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={t('Fewer {thing}', { thing: label })}>
        −
      </button>
      <span>{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={t('More {thing}', { thing: label })}>
        +
      </button>
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function Issues({ issues }: { issues: QuoteIssue[] }) {
  if (!issues.length) return null;
  const order = { error: 0, warning: 1, info: 2 };
  return (
    <ul className="issues">
      {[...issues]
        .sort((a, b) => order[a.level] - order[b.level])
        .map((i, n) => (
          <li key={n} className={`issue issue-${i.level}`}>
            {i.level === 'info' ? <IconInfo /> : i.level === 'error' ? <IconError /> : <IconAlert />}
            <span>{tm(i.message)}</span>
          </li>
        ))}
    </ul>
  );
}
