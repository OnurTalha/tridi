import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useAuth, useSession } from '../lib/auth.tsx';
import { useToast } from '../lib/toast.tsx';
import { ErrorNote, Field, Switch } from '../components/ui.tsx';
import { t, useLang } from '../lib/i18n.tsx';
import { LANGUAGES, isLang } from '../../../shared/i18n.ts';

export function AccountPage() {
  const { refresh, chooseLanguage } = useAuth();
  const { lang } = useLang();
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
        <Switch checked={emailNotify} onChange={setEmailNotify} label={t('Email me at {email} when my prints start, finish or need attention', { email: user.email })} />
        <div className="form-grid">
          <Field label={t('Current password')}>
            <input type="password" value={currentPassword} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label={t('New password')} hint={t('Leave empty to keep it.')}>
            <input type="password" value={newPassword} onChange={(e) => setNew(e.target.value)} autoComplete="new-password" minLength={6} />
          </Field>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div>
          <button className="btn btn-primary">{t('Save')}</button>
        </div>
      </form>
    </>
  );
}
