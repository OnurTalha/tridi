// What New print and a Maker's own page have in common: pasting a MakerWorld link, picking a printer
// and spools, and the price with what it's made of.
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api.ts';
import { Badge, Field, Issues, Notice, Swatch } from './ui.tsx';
import { findMakerWorldLink } from './MakerWorldPicker.tsx';
import { availabilityText } from './PrinterCard.tsx';
import { clock, decimal, duration, grams, money, relative } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import type { Filament, MakerWorldModel, ModelSlot, PagePrinter, Quote, QuoteSlot } from '../../../shared/types.ts';

/** Paste a MakerWorld link. Pasting one goes straight on. */
export function LinkCard({ onLink, filesHere = true }: { onLink: (link: string) => void; filesHere?: boolean }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const go = (text: string) => {
    const link = findMakerWorldLink(text);
    if (link) onLink(link);
    else if (!text.trim()) setError(t('Paste a link to a model on makerworld.com.'));
    else if (/https?:\/\//i.test(text) && filesHere) setError(t('Tridi can only read MakerWorld links. For other sites, download the file and upload it here.'));
    else if (/https?:\/\//i.test(text)) setError(t('Prices here are for MakerWorld links only. To send a file from another site, create an account and upload it.'));
    else setError(t('Paste a link to a model on makerworld.com.'));
  };
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        go(value);
      }}
    >
      <div>
        <h2>{t('Paste a MakerWorld link')}</h2>
        <p className="card-sub" style={{ marginBottom: 0 }}>
          {tr('Open the model on <b>makerworld.com</b> and copy its address, or tap <b>Share</b> and <b>Copy link</b> in the MakerWorld app.')}
        </p>
      </div>
      <Field label={t('MakerWorld link')} hint={error ?? undefined} className={error ? 'has-error' : ''}>
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://makerworld.com/en/models/…"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text');
            const link = findMakerWorldLink(text);
            if (link) {
              e.preventDefault();
              setValue(link);
              onLink(link);
            }
          }}
        />
      </Field>
      <div>
        <button className="btn btn-primary">{t('Continue')}</button>
      </div>
    </form>
  );
}

/** Where a signed-in person's MakerWorld models come from. */
export const modelPath = (link: string) => `/makerworld?link=${encodeURIComponent(link)}`;

/** Loads a MakerWorld model's profiles from `path` (null: not now); null while loading. `retry` asks again after an error. */
export function useMakerWorldModel(path: string | null) {
  const [model, setModel] = useState<MakerWorldModel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setModel(null);
    setError(null);
    if (!path) return;
    api<MakerWorldModel>(path)
      .then((m) => !cancelled && setModel(m))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [path, attempt]);
  return { model, error, retry: () => setAttempt((n) => n + 1) };
}

/** One printer to pick, with when it could start. */
export function PrinterOption({ printer: p, on, onPick }: { printer: PagePrinter; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`option-card ${on ? 'on' : ''}`} onClick={onPick} aria-pressed={on}>
      <span className="radio" />
      <span className="grow">
        <b>{p.name}</b> {p.model && <span className="small muted">· {p.model}</span>}
        <span className="small muted" style={{ display: 'block' }}>
          {availabilityText(p)}
          {p.maxColors > 1 ? ` · ${t('up to {n} colours', { n: p.maxColors })}` : ''}
        </span>
      </span>
      {p.availability.freeNow && <Badge tone="done">{t('Free')}</Badge>}
    </button>
  );
}

/** A spool to pick from. What's left on it is only known to people who are signed in. */
export interface SpoolOption extends Pick<Filament, 'id' | 'material' | 'colorName' | 'colorHex'> {
  /** In a printer's AMS right now. */
  loaded: boolean;
  inStock: boolean;
  left?: number;
  loadedIn?: string | null;
}

export const spoolHint = (slots: number, anyLoaded: boolean) =>
  (slots > 1 ? t('This model uses {n} filaments. Pick a spool for each.', { n: slots }) : t('Pick the colour you want. Greyed-out spools have run out.')) +
  (anyLoaded ? ` ${t('Spools marked AMS are loaded right now.')}` : '');

/** A spool for each colour of the model. */
export function SpoolPicker({
  slots,
  spools,
  picks,
  onPick,
  needs,
  fromProfile,
}: {
  slots: ModelSlot[];
  spools: SpoolOption[];
  picks: Record<number, number | null>;
  onPick: (slot: number, spoolId: number) => void;
  needs?: QuoteSlot[];
  /** The colours come from a MakerWorld profile, not from a file. */
  fromProfile: boolean;
}) {
  const multi = slots.length > 1;
  return slots.map((slot) => {
    const need = needs?.find((s) => s.slot === slot.slot)?.grams ?? 0;
    return (
      <div className="slot" key={slot.slot}>
        {(multi || slot.color || slot.type) && (
          <div className="slot-head">
            <b>{multi ? t('Colour {n}', { n: slot.slot }) : fromProfile ? t('The profile uses') : t('Your file uses')}</b>
            {slot.color && <Swatch hex={slot.color} size={16} />}
            {slot.type && <span className="small muted">{slot.type}</span>}
            {need > 0 && <span className="small muted">· {t('needs about {grams}', { grams: grams(need) })}</span>}
          </div>
        )}
        <div className="swatch-grid">
          {spools.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`swatch-option ${picks[slot.slot] === f.id ? 'on' : ''}`}
              aria-pressed={picks[slot.slot] === f.id}
              disabled={!f.inStock}
              onClick={() => onPick(slot.slot, f.id)}
              title={[
                `${f.colorName} ${f.material}${f.left === undefined ? '' : `: ${t('{grams} available', { grams: grams(Math.max(0, f.left)) })}`}`,
                f.loadedIn ? t('loaded in {place}', { place: tm(f.loadedIn) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              <Swatch hex={f.colorHex} size={26} />
              <span className="t">
                <b>{f.colorName}</b>
                <span>
                  {f.loaded && <span className="ams">AMS · </span>}
                  {[f.material, f.inStock ? (f.left === undefined ? null : grams(f.left)) : t('out')].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  });
}

export const isSlicing = (q: Quote | null) => q?.slicing.status === 'queued' || q?.slicing.status === 'running';

/** The numbers of a quote: time, filament, when it's ready, and the price with what it's made of. */
export function QuoteDetails({ quote: q, spools, quantity }: { quote: Quote; spools: Pick<SpoolOption, 'id' | 'material' | 'colorName' | 'colorHex'>[]; quantity: number }) {
  const c = q.cost;
  const parts = c.material + c.electricity + c.machine + c.markup + c.fee;
  const rounding = !q.agreed && !c.minimumApplied && c.total - parts > 0.005 ? c.total - parts : 0;
  const multi = q.slots.length > 1;
  const slicing = isSlicing(q);
  const badge = q.agreed
    ? { tone: 'neutral' as const, text: t('As agreed') }
    : q.source === 'slicer'
      ? { tone: 'done' as const, text: t('Exact (sliced by Bambu Studio)') }
      : q.approximate && slicing
        ? { tone: 'queued' as const, text: t('Calculating exact numbers…') }
        : q.source === 'geometry'
          ? { tone: 'neutral' as const, text: t('Estimate') }
          : q.approximate
            ? { tone: 'neutral' as const, text: t('Approximate') }
            : q.source === 'makerworld'
              ? { tone: 'neutral' as const, text: t('From MakerWorld') }
              : { tone: 'done' as const, text: t('Exact (from your file)') };

  return (
    <>
      <div className="row-between">
        <h2>{t('Summary')}</h2>
        <Badge tone={badge.tone}>{badge.text}</Badge>
      </div>
      {slicing && (
        <div className="slicing-note">
          <span className="spinner" />
          <span>{t("Slicing with the printer's settings for the exact time, filament and price. This usually takes a few seconds.")}</span>
        </div>
      )}

      <div className="stats">
        <div className="stat">
          <div className="label">{t('Print time')}</div>
          <div className="value">{duration(q.timeS)}</div>
          {quantity > 1 && <div className="sub">{t('{time} per copy', { time: duration(q.unitTimeS) })}</div>}
        </div>
        <div className="stat">
          <div className="label">{t('Filament')}</div>
          <div className="value">{grams(q.grams)}</div>
          <div className="sub">{decimal(q.meters, 1)} m</div>
        </div>
        <div className="stat">
          <div className="label">{t('Ready around')}</div>
          <div className="value">{clock(q.endAt)}</div>
          {q.startAt && <div className="sub">{t('starts {rel}', { rel: relative(q.startAt) })}</div>}
        </div>
      </div>

      <table className="cost-table">
        <tbody>
          {q.agreed ? null : multi ? (
            q.slots.map((s) => {
              const f = spools.find((x) => x.id === s.filamentId);
              return (
                <tr key={s.slot}>
                  <td>
                    <span className="row" style={{ gap: 'var(--space-2)' }}>
                      {f && <Swatch hex={f.colorHex} size={14} />}
                      {f ? `${f.colorName} ${f.material}` : t('Colour {n}', { n: s.slot })} <span className="muted small fig">{grams(s.grams)}</span>
                    </span>
                  </td>
                  <td>{money(s.cost)}</td>
                </tr>
              );
            })
          ) : (
            <tr>
              <td>{t('Filament ({grams})', { grams: grams(q.grams) })}</td>
              <td>{money(c.material)}</td>
            </tr>
          )}
          {!q.agreed && c.electricity > 0 && (
            <tr>
              <td>{t('Electricity')}</td>
              <td>{money(c.electricity)}</td>
            </tr>
          )}
          {!q.agreed && c.machine > 0 && (
            <tr>
              <td>{t('Printer time ({time})', { time: duration(q.timeS) })}</td>
              <td>{money(c.machine)}</td>
            </tr>
          )}
          {!q.agreed && c.markup > 0 && (
            <tr>
              <td>{t('Service')}</td>
              <td>{money(c.markup)}</td>
            </tr>
          )}
          {!q.agreed && c.fee > 0 && (
            <tr>
              <td>{t('Handling')}</td>
              <td>{money(c.fee)}</td>
            </tr>
          )}
          {!q.agreed && c.minimumApplied && (
            <tr className="sub">
              <td>{t('Minimum charge applies')}</td>
              <td />
            </tr>
          )}
          {rounding > 0 && (
            <tr className="sub">
              <td>{t('Rounded up')}</td>
              <td>{money(rounding)}</td>
            </tr>
          )}
          <tr className="total">
            <td>{t('Total')}</td>
            <td>{money(c.total)}</td>
          </tr>
        </tbody>
      </table>

      {q.agreed && <Notice tone="info">{t('These are the numbers you agreed on. They only change with the printer, filament, copies or settings.')}</Notice>}
      <Issues issues={q.issues} />
    </>
  );
}
