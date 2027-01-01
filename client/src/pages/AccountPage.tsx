import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth, useSession } from '../lib/auth.tsx';
import { useToast } from '../lib/toast.tsx';
import { DeleteAccountCard } from '../components/DeleteAccount.tsx';
import { GoogleButton } from '../components/GoogleButton.tsx';
import { ErrorNote, Field, Segmented, Switch } from '../components/ui.tsx';
import { t, useLang } from '../lib/i18n.tsx';
import { useTheme, type Theme } from '../lib/theme.ts';
import { LANGUAGES, isLang } from '../../../shared/i18n.ts';

export function AccountPage() {
  const { me, refresh, chooseLanguage } = useAuth();
  const { lang } = useLang();
  const { theme, setTheme } = useTheme();
  const { user } = useSession();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [emailNotify, setEmailNotify] = useState(user.emailNotify);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api('/auth/me', { method: 'PATCH', body: { name, emailNotify, ...(newPassword ? { currentPassword, newPassword } : {}) } });
      setCurrent('');
      setNew('');
      await refresh();
      toast(t('Account updated.'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Your account')}</h1>
          <p>{user.email}</p>
        </div>
      </div>
      <form className="card stack-lg" style={{ maxWidth: 520 }} onSubmit={save}>
        <Field label={t('Name')}>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
        </Field>
        <Field label={t('Language')} hint={t('For the app and your emails.')}>
          <select value={lang} onChange={(e) => isLang(e.target.value) && chooseLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <Field group label={t('Theme')} hint={t('Saved on this device only.')}>
          <Segmented<Theme>
            label={t('Theme')}
            value={theme}
            options={[
              { value: 'system', label: t('Same as device') },
              { value: 'light', label: t('Always light') },
              { value: 'dark', label: t('Always dark') },
            ]}
            onChange={setTheme}
          />
        </Field>
        <Switch checked={emailNotify} onChange={setEmailNotify} label={t('Email me at {email} when my prints start, finish or need attention', { email: user.email })} />
        <div className="form-grid">
          {user.hasPassword && (
            <Field label={t('Current password')}>
              <input type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
            </Field>
          )}
          <Field label={t('New password')} hint={user.hasPassword ? t('Leave empty to keep it.') : user.guest ? t('Set one to sign in with your email any time. The links in your emails stop signing you in then.') : t('Set one to also sign in with your email.')}>
            <input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" minLength={6} autoFocus={location.hash === '#password'} />
          </Field>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div>
          <button className="btn btn-primary">{t('Save')}</button>
        </div>
      </form>
      <KindCard />
      {(me.google || user.google) && <GoogleCard />}
      <DeleteAccountCard />
    </>
  );
}

/** Maker or User, and changing from one to the other. */
function KindCard() {
  const { refresh } = useAuth();
  const { isMaker } = useSession();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);

  async function change() {
    if (isMaker && !confirm(t('Stop being a Maker? People can’t send you prints any more. Your printers and filament are kept in case you come back.'))) return;
    setError(null);
    try {
      await api('/auth/me', { method: 'PATCH', body: { kind: isMaker ? 'user' : 'maker' } });
      await refresh();
      toast(isMaker ? t('You’re a User now.') : t('You’re a Maker now. Add your printer next.'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="card stack section" style={{ maxWidth: 520 }}>
      <h2>{isMaker ? t('You’re a Maker') : t('You’re a User')}</h2>
      <p className="card-sub">
        {isMaker ? t('You have your own printers and take requests. You can send prints to other Makers too.') : t('You send prints to Makers. Got a 3D printer? Then you can take requests too.')}
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div>
        <button className="btn" onClick={change}>
          {isMaker ? t('Stop being a Maker') : t('Become a Maker')}
        </button>
      </div>
    </section>
  );
}

/** Connect Google to this account, or stop using it. */
function GoogleCard() {
  const { refresh } = useAuth();
  const { user } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  // Back from Google: say how it went once, then clean up the address.
  const result = params.get('google');
  useEffect(() => {
    if (!result) return;
    if (result === 'connected') toast(t('Google is connected.'));
    else if (result === 'taken') setError(t('That Google account is already connected to another account here.'));
    else if (result !== 'cancelled') setError(t("Connecting Google didn't work. Try again."));
    setParams({}, { replace: true });
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  async function disconnect() {
    setError(null);
    try {
      await api('/auth/google', { method: 'DELETE' });
      await refresh();
      toast(t('Google is disconnected.'));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="card stack section" style={{ maxWidth: 520 }}>
      <h2>{t('Sign in with Google')}</h2>
      <p className="card-sub">
        {!user.google
          ? t('Connect your Google account to sign in without your password.')
          : user.hasPassword
            ? t('Connected. You can sign in with Google or with your password.')
            : t('Connected. This is how you sign in. To disconnect it, set a password first.')}
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!user.google && (
        <div>
          <GoogleButton connect />
        </div>
      )}
      {user.google && user.hasPassword && (
        <div>
          <button className="btn" onClick={disconnect}>
            {t('Disconnect Google')}
          </button>
        </div>
      )}
    </section>
  );
}
