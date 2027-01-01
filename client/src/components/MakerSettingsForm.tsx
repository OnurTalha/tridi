import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { firstName, money } from '../lib/format.ts';
import { t, tr } from '../lib/i18n.tsx';
import { ErrorNote, Field, Loading, Switch } from './ui.tsx';
import { CURRENCY_SYMBOL } from '../../../shared/presets.ts';
import type { MakerSettings } from '../../../shared/types.ts';

/** A Maker's own settings: what others see of them, their prices and their timing. */
export function MakerSettingsForm() {
  const { user } = useSession();
  const toast = useToast();
  const loaded = useApi<MakerSettings>('/maker');
  const [s, setS] = useState<MakerSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (loaded.data) setS(loaded.data);
  }, [loaded.data]);

  if (!s) return <Loading />;
  const set = <K extends keyof MakerSettings>(k: K, v: MakerSettings[K]) => setS({ ...s, [k]: v });
  const numInput = (k: keyof MakerSettings, step = 0.01) => (
    <input type="number" min={0} step={step} value={s[k] as number} onChange={(e) => set(k, Number(e.target.value) as never)} />
  );

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      setS(await api<MakerSettings>('/maker', { method: 'PUT', body: s }));
      toast(t('Settings saved.'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  // Worked example so the Maker can sanity-check their pricing.
  const ex = { grams: 50, perKg: 25, hours: 3, watts: 120 };
  const exMaterial = (ex.grams / 1000) * ex.perKg * (1 + s.wastePct / 100);
  const exPower = (ex.watts / 1000) * ex.hours * s.electricityPrice;
  let exTotal = (exMaterial + exPower) * (1 + s.markupPct / 100) + s.baseFee;
  exTotal = Math.max(exTotal, s.minCharge);
  if (s.roundTo > 0) exTotal = Math.ceil(exTotal / s.roundTo - 1e-9) * s.roundTo;

  return (
    <form className="stack-lg" onSubmit={save}>
      <section className="card stack">
        <h2>{t('What others see')}</h2>
        <p className="card-sub">{t('Everyone signed in sees your name and note next to your printers.')}</p>
        <div className="form-grid">
          <Field label={t('Name')} hint={t('Leave empty to use your first name.')} className="full">
            <input type="text" value={s.makerName} onChange={(e) => set('makerName', e.target.value)} placeholder={firstName(user.name)} maxLength={60} />
          </Field>
          <Field label={t('Note next to your printers')} hint={t('e.g. “Away until Sunday, prints start Monday.” Leave empty to hide.')} className="full">
            <textarea value={s.announcement} onChange={(e) => set('announcement', e.target.value)} maxLength={1000} />
          </Field>
        </div>
      </section>

      <section className="card stack">
        <h2>{t('For people who send you prints')}</h2>
        <p className="card-sub">{t('Only the people who sent you a request see how to reach you.')}</p>
        <div className="form-grid">
          <Field label={t('How to reach you')} hint={t('A phone number, Instagram or email, and where to pick up if you like. Shown with each request until it’s done and paid.')} className="full">
            <input type="text" value={s.contact} onChange={(e) => set('contact', e.target.value)} placeholder={t('e.g. Instagram @ayse.prints')} maxLength={300} />
          </Field>
          <Field label={t('How to pay')} hint={t('Shown before people confirm a print, on their prints page, and in the “ready” email.')} className="full">
            <textarea value={s.paymentInfo} onChange={(e) => set('paymentInfo', e.target.value)} placeholder={t('e.g. Cash on pickup, or bank transfer to …')} maxLength={1000} />
          </Field>
        </div>
      </section>

      <section className="card stack">
        <h2>{t('Pricing')}</h2>
        <p className="card-sub">{t("Each spool's price per kg is set on the Filament page, and a per-printer hourly rate is optional.")}</p>
        <div className="form-grid">
          <Field label={t('Electricity ({currency} per kWh)', { currency: CURRENCY_SYMBOL })}>{numInput('electricityPrice')}</Field>
          <Field label={t('Waste buffer (%)')} hint={t('Extra on filament for purge, supports and failed attempts.')}>
            {numInput('wastePct', 1)}
          </Field>
          <Field label={t('Markup (%)')} hint={t('Your margin on top of costs. 0 for at-cost.')}>
            {numInput('markupPct', 1)}
          </Field>
          <Field label={t('Handling fee per print ({currency})', { currency: CURRENCY_SYMBOL })}>{numInput('baseFee', 0.5)}</Field>
          <Field label={t('Minimum charge ({currency})', { currency: CURRENCY_SYMBOL })}>{numInput('minCharge', 0.5)}</Field>
          <Field label={t('Round prices up to ({currency})', { currency: CURRENCY_SYMBOL })} hint={t('e.g. 0.5 or 1. Use 0 for exact prices.')}>
            {numInput('roundTo', 0.05)}
          </Field>
        </div>
        <div className="job-note small">
          {tr('<b>Example:</b> a 3-hour print using 50 g of a {price}/kg spool on a 120 W printer costs <b>{total}</b> (before any per-printer hourly rate).', {
            price: money(ex.perKg),
            total: money(exTotal),
          })}
        </div>
      </section>

      <section className="card stack">
        <h2>{t('Timing')}</h2>
        <div className="form-grid">
          <Field label={t('Warm-up per print (minutes)')} hint={t('Heating and calibration, added to shape-based estimates.')}>
            {numInput('startupMinutes', 1)}
          </Field>
          <Field label={t('Gap between prints (minutes)')} hint={t('Time for you to clear the plate before the next one.')}>
            {numInput('changeoverMinutes', 5)}
          </Field>
        </div>
      </section>

      <Switch checked={s.notifyOwner} onChange={(v) => set('notifyOwner', v)} label={t('Email me about new requests, failed prints and low filament')} />

      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="row">
        <button className="btn btn-primary btn-lg" disabled={saving}>
          {saving ? <span className="spinner" /> : t('Save settings')}
        </button>
      </div>
    </form>
  );
}
