// Adding spools to the inventory from what's loaded in the AMS. The owner is asked about each
// spool that isn't in the inventory yet; spools they add stay after they leave the AMS.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { pct, t, tm } from '../lib/i18n.tsx';
import { Badge, ErrorNote, Field, Modal, Segmented, Swatch } from './ui.tsx';
import { IconInfo } from './icons.tsx';
import { baseMaterial, basicColorName } from '../../../shared/color.ts';
import { CURRENCY_SYMBOL, MATERIAL_PRESETS } from '../../../shared/presets.ts';
import type { AmsCandidate } from '../../../shared/types.ts';

/** The AMS spools of connected printers (owner only). Refreshes every 30 s. */
export const useAmsCandidates = (enabled: boolean) => useApi<AmsCandidate[]>(enabled ? '/filaments/ams' : null, { poll: 30_000 });

/** Spools to ask about: new ones, and Bambu spools that look like an inventory spool without a tag. */
export const needsAnswer = (c: AmsCandidate) => !c.skipped && (c.status === 'new' || (c.status === 'similar' && c.tagged));

/** "3 spools in the AMS aren't in your inventory · Review". Renders nothing when there's nothing to ask. */
export function AmsBanner({ candidates, onReview, to }: { candidates: AmsCandidate[] | undefined; onReview?: () => void; to?: string }) {
  const n = (candidates ?? []).filter(needsAnswer).length;
  if (!n) return null;
  const action: ReactNode = to ? (
    <Link to={to} className="btn btn-sm">
      {t('Review')}
    </Link>
  ) : (
    <button type="button" className="btn btn-sm" onClick={onReview}>
      {t('Review')}
    </button>
  );
  return (
    <div className="banner ams-banner">
      <IconInfo />
      <div className="grow">
        <strong>{n === 1 ? t("1 spool in the AMS isn't in your inventory") : t("{n} spools in the AMS aren't in your inventory", { n })}</strong>
        <span className="small muted">{t('Choose whether to save them, so people can pick them for their prints.')}</span>
      </div>
      {action}
    </div>
  );
}

type Choice = 'add' | 'skip' | 'same' | 'none';
interface Form {
  colorName: string;
  material: string;
  brand: string;
  spoolWeight: string;
  remaining: string;
  costPerKg: string;
}

function densityFor(material: string): number {
  const exact = MATERIAL_PRESETS.find((m) => m.name.toLowerCase() === material.trim().toLowerCase());
  if (exact) return exact.density;
  const base = baseMaterial(material);
  return MATERIAL_PRESETS.find((m) => m.name.toUpperCase() === base)?.density ?? 1.24;
}

const spoolLabel = (m: NonNullable<AmsCandidate['match']>) => `${m.colorName} ${m.material}`;

function initialChoice(c: AmsCandidate): Choice {
  if (c.status === 'known') return 'none';
  if (c.status === 'similar') return 'same';
  return c.skipped ? 'skip' : 'add';
}

function initialForm(c: AmsCandidate): Form {
  const s = c.suggest;
  return {
    colorName: s.colorName || t(basicColorName(s.colorHex)),
    material: s.material,
    brand: s.brand,
    spoolWeight: String(s.spoolWeight),
    remaining: String(s.remaining),
    costPerKg: s.costPerKg !== null ? String(s.costPerKg) : '',
  };
}

const problems = (f: Form) => ({
  colorName: f.colorName.trim() ? null : t('Enter a colour name.'),
  material: f.material.trim() ? null : t('Enter the material.'),
  costPerKg: f.costPerKg.trim() !== '' && Number(f.costPerKg) >= 0 ? null : t('Enter the price per kg.'),
});

/** The review list: one row per AMS spool, each with its own choice. */
export function AmsImportModal({ candidates, onClose, onSaved }: { candidates: AmsCandidate[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(candidates.map((c) => [c.key, initialChoice(c)])));
  const [forms, setForms] = useState<Record<string, Form>>(() => Object.fromEntries(candidates.map((c) => [c.key, initialForm(c)])));
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setForm = (key: string, patch: Partial<Form>) => setForms((f) => ({ ...f, [key]: { ...f[key], ...patch } }));
  const adding = candidates.filter((c) => choices[c.key] === 'add');
  const invalid = adding.some((c) => Object.values(problems(forms[c.key])).some(Boolean));

  /** A price typed for one spool fills the others that are still empty. */
  const sharePrice = (from: string) => {
    const price = forms[from].costPerKg.trim();
    if (!price) return;
    setForms((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k !== from && !v.costPerKg.trim() ? { ...v, costPerKg: price } : v])));
  };

  async function save() {
    if (invalid) {
      setShowErrors(true);
      setError(t('Fill in the missing details above.'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const add = adding.map((c) => {
        const f = forms[c.key];
        return {
          key: c.key,
          material: f.material.trim(),
          brand: f.brand.trim(),
          colorName: f.colorName.trim(),
          colorHex: c.colorHex,
          spoolWeight: Number(f.spoolWeight) || 1000,
          remaining: Number(f.remaining) || 0,
          costPerKg: Number(f.costPerKg),
          density: densityFor(f.material),
        };
      });
      const link = candidates.filter((c) => c.tagged && c.status === 'similar' && choices[c.key] === 'same').map((c) => ({ key: c.key, filamentId: c.match!.filamentId }));
      const skip = candidates.filter((c) => choices[c.key] === 'skip' && !c.skipped).map((c) => c.key);
      await api('/filaments/ams/import', { body: { add, link, skip } });
      toast(add.length === 0 ? t('Saved.') : add.length === 1 ? t('1 spool added.') : t('{n} spools added.', { n: add.length }));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      wide
      title={t('Spools in the AMS')}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>
            {busy ? <span className="spinner" /> : t('Save')}
          </button>
        </>
      }
    >
      <div className="stack-lg">
        <p className="muted">{t('Choose which spools to save to your inventory. Spools you save stay in your inventory after you take them out of the AMS.')}</p>
        <div className="ams-list">
          {candidates.map((c) => {
            const choice = choices[c.key];
            const f = forms[c.key];
            const errs = showErrors && choice === 'add' ? problems(f) : { colorName: null, material: null, costPerKg: null };
            const title = c.status === 'known' && c.match ? spoolLabel(c.match) : `${f.colorName} ${f.material}`.trim();
            return (
              <section className="ams-row" key={c.key}>
                <div className="ams-row-head">
                  <Swatch hex={c.colorHex} size={32} />
                  <div className="grow">
                    <div className="ams-row-title">{title}</div>
                    <div className="small muted">
                      <span className="fig-sm">
                        {c.printerName} · {tm(c.label)}
                      </span>
                      {' · '}
                      {c.tagged ? (c.remainPct !== null ? t('Bambu spool · {pct} left', { pct: pct(c.remainPct) }) : t('Bambu spool')) : t('No Bambu tag')}
                    </div>
                  </div>
                  {c.status === 'known' ? (
                    <Badge tone="done">{t('In your inventory')}</Badge>
                  ) : c.status === 'similar' ? (
                    <Segmented
                      label={title}
                      value={choice}
                      options={[
                        { value: 'same', label: t('Same spool') },
                        { value: 'add', label: t('Add as new') },
                      ]}
                      onChange={(v) => setChoices((x) => ({ ...x, [c.key]: v }))}
                    />
                  ) : (
                    <Segmented
                      label={title}
                      value={choice}
                      options={[
                        { value: 'add', label: t('Add') },
                        { value: 'skip', label: t("Don't add") },
                      ]}
                      onChange={(v) => setChoices((x) => ({ ...x, [c.key]: v }))}
                    />
                  )}
                </div>
                {c.status === 'similar' && c.match && <p className="small muted">{t('Looks like your {spool}.', { spool: spoolLabel(c.match) })}</p>}
                {c.status === 'new' && c.skipped && choice === 'skip' && <p className="small muted">{t('You chose not to add this before.')}</p>}
                {choice === 'add' && (
                  <div className="form-grid ams-fields">
                    <Field label={t('Colour name')} hint={errs.colorName ?? undefined} className={errs.colorName ? 'has-error' : ''}>
                      <input type="text" value={f.colorName} onChange={(e) => setForm(c.key, { colorName: e.target.value })} maxLength={60} />
                    </Field>
                    <Field label={t('Material')} hint={errs.material ?? undefined} className={errs.material ? 'has-error' : ''}>
                      <input type="text" value={f.material} onChange={(e) => setForm(c.key, { material: e.target.value })} maxLength={40} />
                    </Field>
                    <Field label={t('Brand')}>
                      <input type="text" value={f.brand} onChange={(e) => setForm(c.key, { brand: e.target.value })} placeholder={t('e.g. Bambu, Polymaker')} maxLength={60} />
                    </Field>
                    <Field
                      label={t('Price per kg')}
                      hint={errs.costPerKg ?? t('Used to price prints. Only you can see it.')}
                      className={errs.costPerKg ? 'has-error' : ''}
                    >
                      <div className="input-group">
                        <input type="number" min={0} step={0.5} value={f.costPerKg} onChange={(e) => setForm(c.key, { costPerKg: e.target.value })} onBlur={() => sharePrice(c.key)} />
                        <span className="input-suffix">{CURRENCY_SYMBOL}</span>
                      </div>
                    </Field>
                    <Field label={t('Spool size')} hint={t('Filament weight when new.')}>
                      <div className="input-group">
                        <input type="number" min={1} step={50} value={f.spoolWeight} onChange={(e) => setForm(c.key, { spoolWeight: e.target.value })} />
                        <span className="input-suffix">g</span>
                      </div>
                    </Field>
                    <Field
                      label={t('Left on the spool')}
                      hint={c.tagged && c.remainPct !== null ? t("From the spool's tag.") : t("The AMS can't tell how much is left on spools without a Bambu tag.")}
                    >
                      <div className="input-group">
                        <input type="number" min={0} step={10} value={f.remaining} onChange={(e) => setForm(c.key, { remaining: e.target.value })} />
                        <span className="input-suffix">g</span>
                      </div>
                    </Field>
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
