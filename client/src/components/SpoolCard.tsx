import type { ReactNode } from 'react';
import { Badge, Meter, Swatch } from './ui.tsx';
import { grams } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import type { Filament } from '../../../shared/types.ts';

export const LOW_STOCK_G = 150;

export function stockTone(f: Filament): 'success' | 'warning' | 'danger' {
  if (f.available <= 0) return 'danger';
  if (f.available < LOW_STOCK_G) return 'warning';
  return 'success';
}

export function SpoolCard({ filament: f, extra, actions }: { filament: Filament; extra?: ReactNode; actions?: ReactNode }) {
  const tone = stockTone(f);
  return (
    <div className="card spool-card" style={{ opacity: f.active ? 1 : 0.55 }}>
      <div className="spool">
        <span className="spool-big" style={{ background: f.colorHex }} />
        <div className="info">
          <div className="name">{f.colorName}</div>
          <div className="meta">
            {f.material}
            {f.brand && ` · ${f.brand}`}
          </div>
        </div>
        {!f.active ? (
          <Badge>{t('Archived')}</Badge>
        ) : f.loadedIn ? (
          <Badge>{t('Loaded')}</Badge>
        ) : tone === 'danger' ? (
          <Badge tone="failed">{t('Out')}</Badge>
        ) : tone === 'warning' ? (
          <Badge tone="failed" glyph="warning">
            {t('Low')}
          </Badge>
        ) : null}
      </div>
      <div className="stack" style={{ gap: 'var(--space-2)' }}>
        <Meter value={f.remaining} max={f.spoolWeight} tone={tone === 'success' ? 'neutral' : 'failed'} />
        <div className="row-between small">
          <span className={`figs ${tone === 'success' ? '' : 'stock-low'}`}>{tr('<b>{grams}</b> <muted>available</muted>', { grams: grams(Math.max(0, f.available)) }, { muted: (c) => <span className="muted">{c}</span> })}</span>
          {f.reserved > 0 && <span className="muted fig">{t('{grams} reserved', { grams: grams(f.reserved) })}</span>}
        </div>
        {f.loadedIn && (
          <div className="small muted">
            {t('In {place}', { place: tm(f.loadedIn) })}
            {tone !== 'success' ? ` · ${tone === 'danger' ? t('out') : t('running low')}` : ''}
          </div>
        )}
      </div>
      {extra}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

/** Compact one-line spool row for the home page. */
export function SpoolRow({ filament: f }: { filament: Filament }) {
  const tone = stockTone(f);
  return (
    <div className="spool">
      <Swatch hex={f.colorHex} size={26} />
      <div className="info">
        <div className="name">
          {f.colorName}
          {f.loadedIn && <span className="mini-badge">AMS</span>}
        </div>
        <div className="meta">{f.material}</div>
      </div>
      {tone === 'success' ? (
        <span className="small nowrap fig">{grams(f.available)}</span>
      ) : (
        <Badge tone="failed" glyph={tone === 'warning' ? 'warning' : undefined}>
          {tone === 'danger' ? t('Out') : <span className="fig">{grams(f.available)}</span>}
        </Badge>
      )}
    </div>
  );
}
