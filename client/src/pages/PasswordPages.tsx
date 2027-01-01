// A forgotten password: asking for a link by email, and the page that link opens.
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { ErrorNote, Field } from '../components/ui.tsx';
import { t, tr } from '../lib/i18n.tsx';

const backToSignIn = (state?: unknown) => (
  <p className="auth-switch">
    <Link to="/login" state={state}>
      {t('Back to sign in')}
    </Link>
  </p>
);

export function ForgotPage() {
  const state = useLocation().state as { from?: string; email?: string } | null;
  const [email, setEmail] = useState(state?.email ?? '');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/forgot', { body: { email } });
      setSentTo(email.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      {sentTo ? (
        <div className="card stack" role="status">
          <h1>{t('Check your email')}</h1>
          <p className="lead">{tr('If <b>{email}</b> has an account here, a link for a new password is on its way. It works once, for one hour.', { email: sentTo })}</p>
          <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>
            {t('Nothing after a few minutes? Look in your spam folder, or check the address and try again.')}
          </p>
          <button type="button" className="btn btn-block" onClick={() => setSentTo(null)}>
            {t('Try again')}
          </button>
        </div>
      ) : (
        <form className="card stack-lg" onSubmit={submit}>
          <div>
            <h1>{t('Forgot your password?')}</h1>
            <p className="lead">{t('Enter your email and you’ll get a link to set a new one.')}</p>
          </div>
          <Field label={t('Email')}>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus />
          </Field>
          {error && <ErrorNote>{error}</ErrorNote>}
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? <span className="spinner" /> : t('Send the link')}
          </button>
        </form>
      )}
      {backToSignIn(state)}
    </AuthFrame>
  );
}

export function ResetPage() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  // The secret is after the #, which browsers keep to themselves.
  const token = useLocation().hash.slice(1);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/reset', { body: { token, password } });
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <form className="card stack-lg" onSubmit={submit}>
        <div>
          <h1>{t('Set a new password')}</h1>
          <p className="lead">{t('You’ll be signed in here, and signed out everywhere else.')}</p>
        </div>
        <Field label={t('New password')} hint={t('At least 6 characters.')}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={6} required autoFocus />
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <span className="spinner" /> : t('Save and sign in')}
        </button>
      </form>
      {me.user ? null : error ? (
        <p className="auth-switch">
          <Link to="/forgot">{t('Ask for a new link')}</Link>
        </p>
      ) : (
        backToSignIn()
      )}
    </AuthFrame>
  );
}
