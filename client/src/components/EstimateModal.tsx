import { useState, type FormEvent } from 'react';
import { Field, Modal, Swatch } from './ui.tsx';
import { t } from '../lib/i18n.tsx';
import type { Job } from '../../../shared/types.ts';

/** What the owner sends when Bambu Studio shows other numbers than MakerWorld did. */
export interface EstimateChange {
  timeS: number;
  filaments: { slot: number; grams: number }[];
}

/** Lets the owner put Bambu Studio's time and filament on a MakerWorld print. */
export function EstimateModal({ job, busy, onClose, onSave }: { job: Job; busy: boolean; onClose: () => void; onSave: (estimate: EstimateChange) => void }) {
  const minutes = Math.round(job.estTimeS / 60);
  const [h, setH] = useState(String(Math.floor(minutes / 60)));
  const [min, setMin] = useState(String(minutes % 60));
  const [grams, setGrams] = useState<Record<number, string>>(() => Object.fromEntries(job.filaments.map((f) => [f.slot, String(Math.round(f.grams * 100) / 100)])));

  const timeS = (Number(h) * 60 + Number(min)) * 60;
  const valid = timeS >= 60 && job.filaments.every((f) => grams[f.slot] !== '' && Number(grams[f.slot]) >= 0) && job.filaments.some((f) => Number(grams[f.slot]) > 0);

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (valid) onSave({ timeS, filaments: job.filaments.map((f) => ({ slot: f.slot, grams: Number(grams[f.slot]) })) });
  };

  return (
    <Modal
      title={t('Correct “{title}”', { title: job.title })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" form="estimate-form" className="btn btn-primary" disabled={busy || !valid}>
            {t('Save')}
          </button>
        </>
      }
    >
      <form id="estimate-form" className="stack-lg" onSubmit={save}>
        <p className="muted small">
          {t("Enter what Bambu Studio shows after slicing. The queue and {name}'s page use these numbers. The price stays as agreed.", { name: job.userName })}
          {job.quantity > 1 && ` ${t('Enter the total for all {n} copies.', { n: job.quantity })}`}
        </p>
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
      </form>
    </Modal>
  );
}
