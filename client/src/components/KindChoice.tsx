// Maker or User: asked when someone signs up, and once after a first sign-in with Google that didn't say.
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { t } from '../lib/i18n.tsx';
import { AuthFrame } from './AuthFrame.tsx';
import { ErrorNote } from './ui.tsx';
import type { Kind } from '../../../shared/types.ts';

const KINDS: { value: Kind; readonly title: string; readonly text: string }[] = [
  {
    value: 'user',
    get title() { return t('I want something printed'); },
    get text() { return t('You’ll be a User: pick a Maker, send a model and follow it until it’s ready.'); },
  },
  {
    value: 'maker',
    get title() { return t('I have a 3D printer'); },
    get text() { return t('You’ll be a Maker: add your printer and filament, set your prices and print what people send you.'); },
  },
];

export function KindChoice({ value, onChange }: { value: Kind | null; onChange: (kind: Kind) => void }) {
  return (
    <fieldset className="kind-choice">
      <legend className="field-label">{t('What brings you here?')}</legend>
      <div className="option-list">
        {KINDS.map((k) => (
          <label key={k.value} className={`option-card ${value === k.value ? 'on' : ''}`}>
            <input type="radio" name="kind" value={k.value} checked={value === k.value} onChange={() => onChange(k.value)} required />
            <span className="radio" aria-hidden="true" />
            <span className="grow">
              <b>{k.title}</b>
              <span className="small muted">{k.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The one question left before the app opens. */
export function KindPage() {
  const { me, refresh, logout } = useAuth();
  const [kind, setKind] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/me', { method: 'PATCH', body: { kind } });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthFrame>
      <form className="card stack-lg" onSubmit={save}>
        <div>
          <h1>{t('One question first')}</h1>
          <p className="lead">{t('You’re signed in as {email}. You can change your answer later on your account page.', { email: me.user!.email })}</p>
        </div>
        <KindChoice value={kind} onChange={setKind} />
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <span className="spinner" /> : t('Continue')}
        </button>
      </form>
      <p className="auth-switch">
        <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
          {t('Sign out')}
        </button>
      </p>
    </AuthFrame>
  );
}
