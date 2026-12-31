import { useState } from 'react';
import { Field, Swatch } from './ui.tsx';
import { t } from '../lib/i18n.tsx';
import type { Job } from '../../../shared/types.ts';

/** Time and grams per filament as Bambu Studio shows them, for all copies together. */
export interface PrintNumbers {
  timeS: number;
  filaments: { slot: number; grams: number }[];
}

/** State for EstimateFields; `numbers` is null while something is missing. */
export function usePrintNumbers(job: Job, start: PrintNumbers) {
  const minutes = Math.round(start.timeS / 60);
  const [h, setH] = useState(String(Math.floor(minutes / 60)));
  const [min, setMin] = useState(String(minutes % 60));
  const [grams, setGrams] = useState<Record<number, string>>(() => Object.fromEntries(start.filaments.map((f) => [f.slot, String(Math.round(f.grams * 100) / 100)])));

  const timeS = (Number(h) * 60 + Number(min)) * 60;
  const valid = timeS >= 60 && job.filaments.every((f) => grams[f.slot] !== '' && Number(grams[f.slot]) >= 0) && job.filaments.some((f) => Number(grams[f.slot]) > 0);
  const numbers: PrintNumbers | null = valid ? { timeS, filaments: job.filaments.map((f) => ({ slot: f.slot, grams: Number(grams[f.slot]) })) } : null;
  return { h, setH, min, setMin, grams, setGrams, numbers };
}

export function EstimateFields({ job, state }: { job: Job; state: ReturnType<typeof usePrintNumbers> }) {
  const { h, setH, min, setMin, grams, setGrams } = state;
  return (
    <>
      <Field label={t('Print time')} group>
        <div className="row">
          <div className="input-group" style={{ width: 110 }}>
            <input type="number" inputMode="numeric" min={0} max={999} step={1} value={h} onChange={(e) => setH(e.target.value)} aria-label={t('Hours')} />
            <span className="input-suffix">{t('h')}</span>
          </div>
          <div className="input-group" style={{ width: 120 }}>
            <input type="number" inputMode="numeric" min={0} max={59} step={1} value={min} onChange={(e) => setMin(e.target.value)} aria-label={t('Minutes')} />
            <span className="input-suffix">{t('min')}</span>
          </div>
        </div>
      </Field>
      <Field label={t('Filament')} group>
        <div className="stack">
          {job.filaments.map((f) => (
            <div key={f.slot} className="row-between">
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <Swatch hex={f.colorHex} />
                {f.colorName} {f.material}
              </span>
              <div className="input-group" style={{ width: 140 }}>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={grams[f.slot]}
                  onChange={(e) => setGrams((g) => ({ ...g, [f.slot]: e.target.value }))}
                  aria-label={t('Grams of {colour}', { colour: f.colorName })}
                />
                <span className="input-suffix">g</span>
              </div>
            </div>
          ))}
        </div>
      </Field>
    </>
  );
}
