// Deleting one's own account, at the end of the account page. What goes and what stays: server/accounts.ts.
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth, useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { money } from '../lib/format.ts';
import { ErrorNote, Field, Loading, Modal, Notice } from './ui.tsx';
import { t, tm } from '../lib/i18n.tsx';
import type { AccountClosing } from '../../../shared/types.ts';

export function DeleteAccountCard() {
  const { isMaker } = useSession();
  const [open, setOpen] = useState(false);
  return (
    <section className="card stack section" style={{ maxWidth: 520 }}>
      <h2>{t('Delete your account')}</h2>
      <p className="card-sub">{isMaker ? t('Removes your account with your printers, filament, page and files, for good.') : t('Removes your account with your files and messages, for good.')}</p>
      <div>
        <button className="btn btn-danger" onClick={() => setOpen(true)}>
          {t('Delete my account')}
        </button>
      </div>
      {open && <DeleteAccount onClose={() => setOpen(false)} />}
    </section>
  );
}

function DeleteAccount({ onClose }: { onClose: () => void }) {
  const { refresh } = useAuth();
  const { user, isMaker } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const closing = useApi<AccountClosing>('/auth/me/closing');
  const [proof, setProof] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const c = closing.data;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/me', { method: 'DELETE', body: user.hasPassword ? { password: proof } : { email: proof } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      return;
    }
    toast(t('Your account is deleted.'));
    navigate('/', { replace: true });
    await refresh();
  }

  return (
    <Modal
      title={t('Delete your account?')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {c?.blocked ? t('Close') : t('Cancel')}
          </button>
          {c && !c.blocked && (
            <button type="submit" form="delete-form" className="btn btn-danger" disabled={busy || !proof.trim()}>
              {busy ? <span className="spinner" /> : t('Delete for good')}
            </button>
          )}
        </>
      }
    >
      {closing.error ? (
        <ErrorNote>{closing.error}</ErrorNote>
      ) : !c ? (
        <Loading />
      ) : c.blocked ? (
        <Notice>{tm(c.blocked)}</Notice>
      ) : (
        <form id="delete-form" className="stack-lg" onSubmit={submit}>
          <p>{t('This can’t be undone.')}</p>
          <ul className="bullets">
            <li>{t('Your name, email address, files, drafts and messages are deleted.')}</li>
            {isMaker && <li>{t('So are your printers, filament, prices, page and payment history.')}</li>}
            {c.cancels > 0 && <li>{t('Requests you sent that are still waiting ({n}) are cancelled. Their Makers get an email.', { n: c.cancels })}</li>}
            {c.declines > 0 && <li>{t('Requests waiting in your queue ({n}) are declined. The people who sent them get an email.', { n: c.declines })}</li>}
            {c.kept && <li>{t('Makers keep a record of what they printed for you, without your name or files.')}</li>}
          </ul>
          {c.owed.length > 0 && (
            <Notice small>
              {t('Not marked as paid yet: {list}. Settle it first, because the Maker can’t reach you afterwards.', { list: c.owed.map((o) => `${o.maker} ${money(o.amount)}`).join(', ') })}
            </Notice>
          )}
          {user.hasPassword ? (
            <Field label={t('Your password')}>
              <input type="password" value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="current-password" required />
            </Field>
          ) : (
            <Field label={t('Your email address')} hint={t('Type {email} to confirm.', { email: user.email })}>
              <input type="email" value={proof} onChange={(e) => setProof(e.target.value)} autoComplete="off" required />
            </Field>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
        </form>
      )}
    </Modal>
  );
}
