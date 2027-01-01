import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { APP_NAME } from '../../../shared/presets.ts';
import { ErrorNote, Field, Notice } from '../components/ui.tsx';
import { GoogleButton } from '../components/GoogleButton.tsx';
import { LanguageSwitch, getLang, t, tr } from '../lib/i18n.tsx';

type Mode = 'login' | 'register' | 'setup';

/** What to say when someone comes back from Google without being signed in. Stopping there needs no message. */
function googleProblem(result: string | null): string | null {
  if (result === 'failed') return t("Signing in with Google didn't work. Try again, or use your email and password.");
  if (result === 'off') return t('Signing in with Google is off right now. Use your email and password.');
  if (result === 'busy') return t('Too many new accounts from here. Please wait an hour and try again.');
  return null;
}

export function AuthPage({ mode: requested }: { mode: 'login' | 'register' }) {
  const { me, refresh } = useAuth();
  const mode: Mode = me.needsSetup ? 'setup' : requested;
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [params, setParams] = useSearchParams();
  // Kept here, because the address is cleaned up straight away so a reload doesn't show an old message.
  const [googleResult, setGoogleResult] = useState(() => params.get('google'));
  useEffect(() => {
    if (params.has('google')) setParams({}, { replace: true });
  }, [params, setParams]);
  const connecting = mode === 'login' ? me.googleEmail : null;
  const [name, setName] = useState('');
  const [email, setEmail] = useState(connecting ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setGoogleResult(null);
    try {
      // New accounts start in the language they signed up in.
      const language = getLang();
      if (mode === 'setup') await api('/auth/setup', { body: { name, email, password, language } });
      else if (mode === 'register') await api('/auth/register', { body: { name, email, password, language } });
      else await api('/auth/login', { body: { email, password } });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const copy = {
    setup: { title: t('Set up your print desk'), lead: t('Create the owner account. You can add printers and filament next.'), button: t('Create owner account') },
    register: { title: t('Create your account'), lead: t('Make an account to send prints and follow them.'), button: t('Create account') },
    login: { title: t('Welcome back'), lead: t('Sign in to send a print or check on yours.'), button: t('Sign in') },
  }[mode];

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="row-between">
          <Link to="/" className="brand">
            <Logo />
            {me.shopName !== APP_NAME && <span className="brand-name">{me.shopName}</span>}
          </Link>
          <div className="auth-switches">
            <ThemeToggle />
            <LanguageSwitch />
          </div>
        </div>
        <form className="card stack-lg" onSubmit={submit}>
          <div>
            <h1>{copy.title}</h1>
            <p className="lead">{copy.lead}</p>
          </div>
          {connecting ? (
            <Notice tone="info">
              {tr('<b>{email}</b> already has an account here. Enter its password once to connect Google, and you won\'t need it again. Forgot it? Ask the printer owner for a new one.', {
                email: connecting,
              })}
            </Notice>
          ) : (
            me.google &&
            mode !== 'setup' && (
              <>
                <GoogleButton from={from} language={getLang()} block />
                <div className="or">{t('or with your email')}</div>
              </>
            )
          )}
          {mode !== 'login' && (
            <Field label={t('Your name')}>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
            </Field>
          )}
          <Field label={t('Email')}>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus={mode === 'login' && !connecting} />
          </Field>
          <Field label={t('Password')} hint={mode !== 'login' ? t('At least 6 characters.') : undefined}>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'login' ? undefined : 6}
              required
              autoFocus={!!connecting}
            />
          </Field>
          {(error ?? googleProblem(googleResult)) && <ErrorNote>{error ?? googleProblem(googleResult)}</ErrorNote>}
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? <span className="spinner" /> : copy.button}
          </button>
        </form>
        {mode === 'login' && (
          <p className="auth-switch">
            {tr('New here? <link>Create an account</link>', {}, { link: (c) => <Link to="/register">{c}</Link> })}
          </p>
        )}
        {mode === 'register' && (
          <p className="auth-switch">
            {tr('Already have an account? <link>Sign in</link>', {}, { link: (c) => <Link to="/login">{c}</Link> })}
          </p>
        )}
      </div>
    </div>
  );
}
