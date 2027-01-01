// Sending a request from a Maker's page without an account: a name and an email address, and a link by
// email that sends it (pages/GuestPage.tsx).
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { ErrorNote, Field, Modal } from './ui.tsx';
import { getLang, t, tr } from '../lib/i18n.tsx';
import type { MakerPage, PageQuoteRequest } from '../../../shared/types.ts';

export function GuestRequest({ page, body, total, next, onClose }: { page: MakerPage; body: PageQuoteRequest; total: number; next: string; onClose: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const maker = page.maker.name;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/pages/${page.address}/request`, { body: { ...body, name, email, notes, expectedTotal: total, language: getLang() } });
      setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <Modal
        title={t('Check your email')}
        onClose={onClose}
        footer={
          <button type="button" className="btn" onClick={() => setSentTo(null)}>
            {t('Use another address')}
          </button>
        }
      >
        <div className="stack" role="status">
          <p>{tr('One more step: open the link we sent to <b>{email}</b>. {maker} gets your request after that.', { email: sentTo, maker })}</p>
          <p className="small muted">{t('The link works for 24 hours. Nothing after a few minutes? Look in your spam folder.')}</p>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      title={t('Send a request to {maker}', { maker })}
      onClose={onClose}
      footer={
        <button type="submit" form="guest-form" className="btn btn-primary" disabled={busy}>
          {busy ? <span className="spinner" /> : t('Email me the link')}
        </button>
      }
    >
      <form id="guest-form" className="stack-lg" onSubmit={submit}>
        <p className="muted">{t('You don’t need an account. We email you a link to confirm, and {maker} gets your request once you open it.', { maker })}</p>
        <Field label={t('Your name')}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} required autoFocus />
        </Field>
        <Field label={t('Email')} hint={t('For the link, and for news about your print.')}>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={200} required />
        </Field>
        <Field label={t('Anything {maker} should know? (optional)', { maker })}>
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("e.g. it's a gift, needed by Friday, print it upside down…")} maxLength={2000} />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <p className="small muted">
          {tr('Already have an account? <link>Sign in</link>', {}, {
            link: (c) => (
              <Link to="/login" state={{ from: next }}>
                {c}
              </Link>
            ),
          })}
        </p>
      </form>
    </Modal>
  );
}
