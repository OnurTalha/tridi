// The owner's own prints, seen on a connected printer without a request. The printer doesn't say
// how many grams a print used, so each one waits here until the owner counts it (or skips it).
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { clock, duration, grams } from '../lib/format.ts';
import { pct, t, tm } from '../lib/i18n.tsx';
import { Badge, ErrorNote, Swatch } from './ui.tsx';
import { IconInfo, IconPlus } from './icons.tsx';
import type { Filament, PrinterRun } from '../../../shared/types.ts';

/** Own prints printing now or waiting to be counted (owner only). */
export const useOwnPrints = (enabled: boolean) => useApi<PrinterRun[]>(enabled ? '/filaments/runs' : null, { poll: 60_000 });

const runTitle = (r: PrinterRun) => r.name.replace(/(\.gcode)?\.3mf$/i, '') || t('Untitled print');

/** "2 of your own prints need counting · Count". Renders nothing when there's nothing to count. */
export function OwnPrintsBanner({ runs }: { runs: PrinterRun[] | undefined }) {
  const n = (runs ?? []).filter((r) => r.status === 'to_count').length;
  if (!n) return null;
  return (
    <div className="banner">
      <IconInfo />
      <div className="grow">
        <strong>{n === 1 ? t('1 of your own prints needs its filament counted') : t('{n} of your own prints need their filament counted', { n })}</strong>
        <span className="small muted">{t('So your spools show what is really left.')}</span>
      </div>
      <Link to="/filament" className="btn btn-sm">
        {t('Count')}
      </Link>
    </div>
  );
}

interface Line {
  filamentId: string;
  grams: string;
  /** What the AMS reported, for a spool that isn't in the inventory. */
  seen: { label: string; color: string | null; type: string | null } | null;
}

function RunCard({ run, spools, onDone }: { run: PrinterRun; spools: Filament[]; onDone: () => void }) {
  const toast = useToast();
  const [lines, setLines] = useState<Line[]>(() => {
    const seen = run.spools.length ? run.spools : [null];
    return seen.map((s, i) => ({
      filamentId: s?.filamentId && spools.some((f) => f.id === s.filamentId) ? String(s.filamentId) : '',
      grams: run.lastTime?.[i] !== undefined ? String(run.lastTime[i]) : '',
      seen: s && !s.filamentId ? { label: s.label, color: s.color, type: s.type } : null,
    }));
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const time = run.startedAt && run.endedAt ? duration((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000) : null;

  async function count() {
    const items = lines.map((l) => ({ filamentId: l.filamentId ? Number(l.filamentId) : null, grams: Number(l.grams.replace(',', '.')) || 0 }));
    if (items.some((i) => i.grams > 0 && i.filamentId === null)) return setError(t('Pick the spool for each amount.'));
    if (!items.some((i) => i.grams > 0)) return setError(t('Enter the grams used, or skip this print.'));
    setBusy(true);
    setError(null);
    try {
      await api(`/filaments/runs/${run.id}/count`, { body: { items } });
      toast(t('{grams} taken off for “{title}”.', { grams: grams(items.reduce((s, i) => s + i.grams, 0)), title: runTitle(run) }));
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    setBusy(true);
    try {
      await api(`/filaments/runs/${run.id}/skip`, { body: {} });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="run">
      <div className="run-head">
        <div className="grow">
          <b>{runTitle(run)}</b>
          <div className="small muted">
            {[run.printerName, run.endedAt && t('ended {when}', { when: clock(run.endedAt) }), time].filter(Boolean).join(' · ')}
          </div>
        </div>
        {run.outcome === 'stopped' ? (
          <Badge tone="failed">{run.progress !== null ? t('Stopped at {pct}', { pct: pct(Math.round(run.progress * 100)) }) : t('Stopped')}</Badge>
        ) : (
          <Badge tone="done">{t('Finished')}</Badge>
        )}
      </div>
      <div className="run-lines">
        {lines.map((l, i) => {
          const f = spools.find((x) => String(x.id) === l.filamentId);
          return (
            <div className="run-line" key={i}>
              <Swatch hex={f?.colorHex ?? l.seen?.color ?? 'transparent'} size={22} />
              <select value={l.filamentId} onChange={(e) => set(i, { filamentId: e.target.value })} aria-label={t('Spool')}>
                <option value="">{l.seen ? t('Pick a spool ({slot}: {type})', { slot: tm(l.seen.label), type: l.seen.type ?? '?' }) : t('Pick a spool')}</option>
                {spools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.colorName} · {s.material}
                  </option>
                ))}
              </select>
              <div className="input-group">
                <input
                  type="text"
                  inputMode="decimal"
                  value={l.grams}
                  onChange={(e) => set(i, { grams: e.target.value })}
                  placeholder="0"
                  aria-label={t('Grams used')}
                />
                <span className="input-suffix">g</span>
              </div>
            </div>
          );
        })}
      </div>
      {run.lastTime && <div className="small muted">{t('Filled in from the last time you counted this print.')}</div>}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="row">
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => setLines((ls) => [...ls, { filamentId: '', grams: '', seen: null }])}>
          <IconPlus /> {t('Another spool')}
        </button>
        <span className="grow" />
        <button className="btn btn-sm" type="button" disabled={busy} onClick={skip}>
          {t('Skip')}
        </button>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={count}>
          {t('Deduct')}
        </button>
      </div>
    </div>
  );
}

/** The own prints section on the Filament page. Renders nothing when there are none. */
export function OwnPrints({ runs, spools, onChange }: { runs: PrinterRun[] | undefined; spools: Filament[]; onChange: () => void }) {
  const toCount = (runs ?? []).filter((r) => r.status === 'to_count');
  const printing = (runs ?? []).filter((r) => r.status === 'running');
  if (!toCount.length && !printing.length) return null;
  const active = spools.filter((s) => s.active);
  return (
    <section className="card section-card">
      <div className="section-head">
        <h2>{t('Your own prints')}</h2>
      </div>
      <p className="small muted">
        {t(
          'These ran on the printer without a request. The printer doesn’t report grams, so enter what each used (Bambu Studio shows it after slicing, MakerWorld for each plate) and it comes off the spools. Skip one that was a request: marking a request done takes its filament.',
        )}
      </p>
      {printing.map((r) => (
        <div key={r.id} className="run run-printing">
          <Badge tone="printing">{t('Printing')}</Badge>
          <span>
            <b>{runTitle(r)}</b>
            <span className="muted"> · {[r.printerName, r.progress !== null && pct(Math.round(r.progress * 100))].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="small muted">{t('Count it here when it ends.')}</span>
        </div>
      ))}
      {toCount.map((r) => (
        <RunCard key={r.id} run={r} spools={active} onDone={onChange} />
      ))}
    </section>
  );
}
