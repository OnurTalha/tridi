import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useAuth, useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { firstName, money } from '../lib/format.ts';
import { t, tr } from '../lib/i18n.tsx';
import { ErrorNote, Field, Loading, Switch } from './ui.tsx';
import { IconCopy, IconLink } from './icons.tsx';
import { PAGE_ADDRESS_MAX, toPageAddress } from '../../../shared/page-address.ts';
import { CURRENCY_SYMBOL } from '../../../shared/presets.ts';
import type { MakerSettings } from '../../../shared/types.ts';

/** A Maker's own settings: what others see of them, their prices and their timing. */
export function MakerSettingsForm() {
  const { me } = useAuth();
  const { user } = useSession();
  const toast = useToast();
  const loaded = useApi<MakerSettings>('/maker');
  const [s, setS] = useState<MakerSettings | null>(null);
  const [saved, setSaved] = useState<MakerSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loaded.data) return;
    setS(loaded.data);
    setSaved(loaded.data);
  }, [loaded.data]);

  if (!s || !saved) return <Loading />;
  const set = <K extends keyof MakerSettings>(k: K, v: MakerSettings[K]) => setS({ ...s, [k]: v });
  const numInput = (k: keyof MakerSettings, step = 0.01) => (
    <input type="number" min={0} step={step} value={s[k] as number} onChange={(e) => set(k, Number(e.target.value) as never)} />
  );

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const now = await api<MakerSettings>('/maker', { method: 'PUT', body: s });
      setS(now);
      setSaved(now);
      toast(t('Settings saved.'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      toast(t('Link copied.'));
    } catch {
      prompt(t('Copy this link:'), link); // the clipboard only works over https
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

      <section className="card stack" id="page">
        <h2>{t('Your own page')}</h2>
        <p className="card-sub">
          {t('One link to share on Instagram or WhatsApp. People paste a MakerWorld link there, see your price and send you a request.')}
        </p>
        <Switch checked={s.pageOn} onChange={(v) => set('pageOn', v)} label={t('Anyone with the link can open my page')} />
        {/* Without email there's no way to check their address, so they need an account anyway. */}
        {s.pageOn && me.passwordReset && (
          <div className="stack" style={{ gap: 'var(--space-1)' }}>
            <Switch checked={s.pageGuests} onChange={(v) => set('pageGuests', v)} label={t('People can send a request without an account')} />
            <p className="small muted">{t('They confirm their email address first, so you don’t get requests from made-up ones.')}</p>
          </div>
        )}
        {(s.pageOn || s.pageAddress) && (
          <Field
            label={t('Address')}
            hint={saved.pageOn && s.pageAddress !== saved.pageAddress ? t('Links you’ve already shared stop working when you change it.') : t('Leave empty to make one from your name.')}
          >
            <span className="address-input">
              <span className="input-prefix">{location.host}/m/</span>
              <input
                type="text"
                value={s.pageAddress}
                onChange={(e) => set('pageAddress', e.target.value)}
                onBlur={() => set('pageAddress', toPageAddress(s.pageAddress))}
                maxLength={PAGE_ADDRESS_MAX}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </span>
          </Field>
        )}
        {saved.pageOn && s.pageOn ? (
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => copyLink(`${location.origin}/m/${saved.pageAddress}`)}>
              <IconCopy /> {t('Copy link')}
            </button>
            <a className="btn btn-sm" href={`/m/${saved.pageAddress}`} target="_blank" rel="noreferrer">
              <IconLink /> {t('Open your page')}
            </a>
          </div>
        ) : (
          s.pageOn && <p className="small muted">{t('Save your settings to get the link.')}</p>
        )}
        <p className="small muted">
          {t('It shows your name and note, your printers with when they’re next free, your filament colours and your prices. It doesn’t show what you’re printing, who for, how to reach you or how to pay.')}
        </p>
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

      <Switch checked={s.notifyOwner} onChange={(v) => set('notifyOwner', v)} label={t('Email me about requests, messages, failed prints and low filament')} />

      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="row">
        <button className="btn btn-primary btn-lg" disabled={saving}>
          {saving ? <span className="spinner" /> : t('Save settings')}
        </button>
      </div>
    </form>
  );
}
