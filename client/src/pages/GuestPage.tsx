// Where the links in a guest's emails lead (/request#…): to confirm a request, or to come back to what
// they sent. See server/guests.ts.
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useToast } from '../lib/toast.tsx';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { ErrorNote, Loading, Notice, Swatch } from '../components/ui.tsx';
import { money } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import type { GuestLinkInfo, GuestSent } from '../../../shared/types.ts';

export function GuestPage() {
  const { me, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  // The secret is after the #, which browsers keep to themselves.
  const token = useLocation().hash.slice(1);
  const [params] = useSearchParams();
  const wanted = params.get('to') ?? '';
  // Only ever a page of this app.
  const to = /^\/(?!\/)/.test(wanted) ? wanted : '/prints';
  const [info, setInfo] = useState<GuestLinkInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/guest/open', { body: { token } });
      await refresh();
      navigate(to, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }, [token, to, refresh, navigate]);

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setError(null);
    api<GuestLinkInfo>('/guest/look', { body: { token } })
      .then((i) => {
        if (cancelled) return;
        const next = i.picks ? `/new?${i.picks}` : to;
        if (i.mine && i.state !== 'confirm') navigate(next, { replace: true });
        else if (i.state === 'account' && !me.user) navigate('/login', { replace: true, state: { from: next } });
        else if (i.state === 'open' && !me.user) open();
        else setInfo(i);
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
    // Once per link: signing in on the way changes `me`, and shouldn't start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<GuestSent>('/guest/confirm', { body: { token } });
      await refresh();
      if (r.draftId) toast(tm(r.problem), 'error');
      else toast(t('Print request sent.'));
      navigate(r.draftId ? `/new?draft=${r.draftId}` : `/prints?new=${r.jobId}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function signOutFirst() {
    setBusy(true);
    await logout();
    navigate('/login', { replace: true, state: { from: info?.picks ? `/new?${info.picks}` : to } });
  }

  if (!info) {
    return (
      <AuthFrame>
        {error ? (
          <div className="card stack">
            <h1>{t('This link doesn’t work any more')}</h1>
            <p className="lead">{t('It may have expired, or part of it is missing. If you’ve sent a request before, set a password to see it again.')}</p>
            <Link to="/forgot" className="btn btn-primary btn-lg btn-block">
              {t('Set a password')}
            </Link>
          </div>
        ) : (
          <Loading />
        )}
      </AuthFrame>
    );
  }

  const r = info.request;
  const elsewhere = me.user && !info.mine && (
    <Notice>{tr('You’re signed in as <b>{name}</b> here. Going on signs you out of that account on this device.', { name: me.user.name })}</Notice>
  );
  return (
    <AuthFrame>
      {info.state === 'account' ? (
        <div className="card stack">
          <h1>{t('This is for another account')}</h1>
          <p className="lead">{tr('<b>{email}</b> has an account now. Sign in with it to go on.', { email: info.email })}</p>
          {elsewhere}
          <button className="btn btn-primary btn-lg btn-block" onClick={signOutFirst} disabled={busy}>
            {t('Sign in with the other account')}
          </button>
        </div>
      ) : r ? (
        <div className="card stack-lg">
          <div>
            <h1>{t('Send it to {maker}?', { maker: r.maker })}</h1>
            <p className="lead">{t('{maker} gets your request when you press the button.', { maker: r.maker })}</p>
          </div>
          <div className="mw-model">
            {r.imageUrl && <img src={r.imageUrl} alt="" referrerPolicy="no-referrer" />}
            <div className="stack" style={{ gap: 'var(--space-2)', minWidth: 0 }}>
              <h2 style={{ overflowWrap: 'anywhere' }}>{r.title}</h2>
              <div className="row" style={{ gap: 'var(--space-2)' }}>
                {r.colours.map((c, i) => (
                  <span key={i} className="chip">
                    <Swatch hex={c.colorHex} size={14} />
                    {c.colorName} {c.material}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <table className="cost-table">
            <tbody>
              <tr>
                <td>{t('Your name')}</td>
                <td className="guest-name">{r.name}</td>
              </tr>
              <tr>
                <td>{t('Printer')}</td>
                <td>{r.printer}</td>
              </tr>
              <tr>
                <td>{t('Copies')}</td>
                <td>{r.quantity}</td>
              </tr>
              <tr className="total">
                <td>{t('Total')}</td>
                <td>{money(r.total)}</td>
              </tr>
            </tbody>
          </table>
          {r.notes && (
            <div className="job-note">
              <b>{t('Note:')}</b> {r.notes}
            </div>
          )}
          {elsewhere}
          {error && <ErrorNote>{error}</ErrorNote>}
          <button className="btn btn-primary btn-lg btn-block" onClick={confirm} disabled={busy}>
            {busy ? <span className="spinner" /> : t('Send print request')}
          </button>
          <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>
            {t('Sent from {email}. Not what you meant to send? Close this page and nothing is sent.', { email: info.email })}
          </p>
        </div>
      ) : (
        <div className="card stack">
          <h1>{t('Open your requests')}</h1>
          <p className="lead">{tr('This link is for <b>{email}</b>.', { email: info.email })}</p>
          {elsewhere}
          {error && <ErrorNote>{error}</ErrorNote>}
          <button className="btn btn-primary btn-lg btn-block" onClick={open} disabled={busy}>
            {busy ? <span className="spinner" /> : t('Go on')}
          </button>
        </div>
      )}
    </AuthFrame>
  );
}
