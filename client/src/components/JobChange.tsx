// New details for a request: the Maker sends another time, filament or price, and the person who
// sent the print continues with them or cancels. See server/changes.ts.
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { EstimateFields, usePrintNumbers, type PrintNumbers } from './EstimateFields.tsx';
import { ErrorNote, Field, Modal } from './ui.tsx';
import { duration, grams, money, relative } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { CURRENCY_SYMBOL } from '../../../shared/presets.ts';
import type { Job, JobChange } from '../../../shared/types.ts';

export interface NewDetails extends PrintNumbers {
  price: number;
  note: string;
}

/** The old and new details side by side, on the request's card. `mine`: the reader is the one who answers. */
export function ChangeDetails({ job, change: c, mine }: { job: Job; change: JobChange; mine: boolean }) {
  const about = job.approximate ? '~' : '';
  const rows: [string, string, string][] = [
    [t('Time'), about + duration(job.estTimeS), duration(c.timeS)],
    [t('Filament'), about + grams(job.estGrams), grams(c.grams)],
    [t('Price'), money(job.price), money(c.price)],
  ];
  return (
    <div className="job-change">
      <div>
        <b>{mine ? t('{maker} sent new details for this print', { maker: job.maker?.name ?? t('The Maker') }) : t("Waiting for {name}'s answer", { name: job.userName })}</b>
        <div className="small muted">
          {mine
            ? t('It won’t be printed until you say whether to continue.')
            : c.emailed
              ? t('Email sent {ago}. The print can’t start until they answer.', { ago: Date.now() - Date.parse(c.sentAt) < 60_000 ? t('just now') : relative(c.sentAt) })
              : t('{name} got no email about it, so let them know yourself. They can answer on their My prints page.', { name: job.userName })}
        </div>
      </div>
      <table className="change-table">
        <thead>
          <tr>
            <td />
            <th scope="col">{t('Agreed')}</th>
            <th scope="col">{t('New')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, before, after]) => {
            const same = before.replace('~', '') === after;
            return (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td className="muted">{before}</td>
                <td className={same ? 'muted' : 'changed'}>{after}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {c.note && <div className="change-note">“{c.note}”</div>}
    </div>
  );
}

/** Where the owner fills in the new details. The price follows their rates until they type one. */
export function ChangeModal({ job, busy, onClose, onSend }: { job: Job; busy: boolean; onClose: () => void; onSend: (details: NewDetails) => void }) {
  const sent = job.change;
  const state = usePrintNumbers(job, sent ?? { timeS: job.estTimeS, filaments: job.filaments });
  const [price, setPrice] = useState(String(sent?.price ?? job.price));
  const [typed, setTyped] = useState(!!sent);
  const [note, setNote] = useState(sent?.note ?? '');
  const [rate, setRate] = useState<{ key: string; price: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const n = state.numbers;
  const key = n ? JSON.stringify(n) : '';
  const asAgreed =
    !!n && Math.round(n.timeS / 60) === Math.round(job.estTimeS / 60) && n.filaments.every((f) => Math.abs(f.grams - (job.filaments.find((x) => x.slot === f.slot)?.grams ?? 0)) < 0.01);

  useEffect(() => {
    if (!key || asAgreed) return;
    let stale = false;
    const timer = setTimeout(() => {
      api<{ price: number }>(`/jobs/${job.id}/price`, { body: JSON.parse(key) })
        .then((r) => !stale && (setRate({ key, price: r.price }), setError(null)))
        .catch((err) => !stale && setError(errorMessage(err)));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [job.id, key, asAgreed]);

  const byRates = asAgreed ? null : rate?.key === key ? rate.price : null;
  const shown = typed ? price : asAgreed ? String(job.price) : byRates !== null ? String(byRates) : '';
  const amount = Number(shown.replace(',', '.'));
  const ready = !!n && shown.trim() !== '' && Number.isFinite(amount) && amount >= 0 && (!asAgreed || Math.abs(amount - job.price) >= 0.005 || note.trim() !== '');

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (n && ready) onSend({ ...n, price: amount, note: note.trim() });
  };

  return (
    <Modal
      title={t('New details for “{title}”', { title: job.title })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" form="change-form" className="btn btn-primary" disabled={busy || !ready}>
            {t('Send to {name}', { name: job.userName })}
          </button>
        </>
      }
    >
      <form id="change-form" className="stack-lg" onSubmit={send}>
        <p className="muted small">
          {t('{name} gets an email with the old and new details, and decides whether to continue. The print waits until then.', { name: job.userName })}
          {job.quantity > 1 && ` ${t('Enter the total for all {n} copies.', { n: job.quantity })}`}
        </p>
        <EstimateFields job={job} state={state} />
        <Field
          label={t('Price')}
          hint={
            byRates === null
              ? t('Agreed: {agreed}.', { agreed: money(job.price) })
              : t('Agreed: {agreed}. Your rates give {price} for these numbers.', { agreed: money(job.price), price: money(byRates) })
          }
        >
          <div className="input-group" style={{ width: 170 }}>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              value={shown}
              onChange={(e) => {
                setTyped(true);
                setPrice(e.target.value);
              }}
            />
            <span className="input-suffix">{CURRENCY_SYMBOL}</span>
          </div>
        </Field>
        <Field label={t('Message (optional, shown to them)')}>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={t('e.g. it needs supports, so it takes longer')} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Modal>
  );
}
