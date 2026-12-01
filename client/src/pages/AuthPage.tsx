import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { APP_NAME } from '../../../shared/presets.ts';
import { ErrorNote, Field } from '../components/ui.tsx';
import { LanguageSwitch, getLang, t, tr } from '../lib/i18n.tsx';

type Mode = 'login' | 'register' | 'setup';

export function AuthPage({ mode: requested }: { mode: 'login' | 'register' }) {
  const { me, refresh } = useAuth();
  const [params] = useSearchParams();
  const mode: Mode = me.needsSetup ? 'setup' : requested;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(params.get('code') ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // New accounts start in the language they signed up in.
      const language = getLang();
      if (mode === 'setup') await api('/auth/setup', { body: { name, email, password, language } });
      else if (mode === 'register') await api('/auth/register', { body: { name, email, password, inviteCode, language } });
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
    register: { title: t('Create your account'), lead: t('You need the invite code from the printer owner.'), button: t('Create account') },
    login: { title: t('Welcome back'), lead: t('Sign in to send a print or check on yours.'), button: t('Sign in') },
  }[mode];

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="row-between">
          <div className="brand">
            <Logo />
            {me.shopName !== APP_NAME && <span className="brand-name">{me.shopName}</span>}
          </div>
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
          {mode !== 'login' && (
            <Field label={t('Your name')}>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
            </Field>
          )}
          <Field label={t('Email')}>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required autoFocus={mode === 'login'} />
          </Field>
          <Field label={t('Password')} hint={mode !== 'login' ? t('At least 6 characters.') : undefined}>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'login' ? undefined : 6}
              required
            />
          </Field>
          {mode === 'register' && (
            <Field label={t('Invite code')}>
              <input type="text" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} placeholder="ABCD-1234" required className="mono" />
            </Field>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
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
