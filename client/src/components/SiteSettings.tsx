import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useAuth, useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { date } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import { Badge, ErrorNote, Field, Loading, Notice, Switch } from './ui.tsx';
import { SlicerWorker } from './SlicerWorker.tsx';
import type { OwnerSettings, SlicerWorkerStatus, UserSummary } from '../../../shared/types.ts';

/** The site itself: its name and address, emails, Google, automation and accounts. Only for the site owner. */
export function SiteSettings() {
  const { refresh } = useAuth();
  const { user: me } = useSession();
  const toast = useToast();
  const loaded = useApi<OwnerSettings>('/settings');
  const users = useApi<UserSummary[]>('/users');
  const worker = useApi<SlicerWorkerStatus | null>('/slicer/worker', { poll: 5_000 });
  const [s, setS] = useState<OwnerSettings | null>(null);
  const [newPass, setNewPass] = useState('');
  const [newSecret, setNewSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (loaded.data) setS(loaded.data);
  }, [loaded.data]);

  if (!s) return <Loading />;
  const set = <K extends keyof OwnerSettings>(k: K, v: OwnerSettings[K]) => setS({ ...s, [k]: v });

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { slicer: _s, emailError: _e, smtpPassSet: _p, smtpPass: _pw, googleClientSecretSet: _gs, googleClientSecret: _g, ...rest } = s!;
      const next = await api<OwnerSettings>('/settings', { method: 'PUT', body: { ...rest, ...(newPass ? { smtpPass: newPass } : {}), ...(newSecret ? { googleClientSecret: newSecret } : {}) } });
      setS(next);
      setNewPass('');
      setNewSecret('');
      await refresh();
      toast(t('Settings saved.'));
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function testEmail() {
    if (!(await save())) return;
    setTesting(true);
    try {
      const r = await api<{ ok: boolean; to?: string; error?: string }>('/settings/test-email', { body: {} });
      if (r.ok) toast(t('Test email sent to {email}.', { email: r.to ?? '' }));
      else toast(t('Email failed: {error}', { error: r.error ?? '' }), 'error');
      loaded.reload();
    } finally {
      setTesting(false);
    }
  }

  const origin = s.publicUrl || location.origin;
  const signupLink = `${origin}/register`;
  const googleAddress = `${origin.replace(/^(https?:\/\/[^/]+).*/i, '$1')}/api/auth/google/callback`;
  const googleWorksHere = /^(https:\/\/|http:\/\/localhost(:|\/|$))/i.test(origin);
  const localOnly = !s.publicUrl && /^(localhost|127\.|\[::1\])/.test(location.hostname);

  return (
    <>
      <form className="stack-lg" onSubmit={save}>
        <section className="card stack">
          <h2>{t('General')}</h2>
          <div className="form-grid">
            <Field label={t('Name of the site')} className="full">
              <input type="text" value={s.shopName} onChange={(e) => set('shopName', e.target.value)} maxLength={60} />
            </Field>
            <Field label={t('App address')} hint={t('The address others use to open this app. Used for links in emails and the sign-up link.')} className="full">
              <input type="url" value={s.publicUrl} onChange={(e) => set('publicUrl', e.target.value)} placeholder="http://192.168.1.20:3000" />
            </Field>
          </div>
        </section>

        <section className="card stack">
          <div className="row-between">
            <h2>{t('Email notifications')}</h2>
            {s.smtpHost ? <Badge tone="done">{t('Set up')}</Badge> : <Badge>{t('Off')}</Badge>}
          </div>
          <p className="card-sub">
            {tr(
              'People get an email when their print starts, finishes, fails or is declined. Makers get one for each new request. For Gmail use <mono>smtp.gmail.com</mono>, port 465 with SSL, your Gmail address, and an <b>app password</b> (Google Account → Security → 2-Step Verification → App passwords).',
            )}
          </p>
          <div className="form-grid">
            <Field label={t('SMTP server')}>
              <input type="text" value={s.smtpHost} onChange={(e) => set('smtpHost', e.target.value.trim())} placeholder="smtp.gmail.com" />
            </Field>
            <div className="form-grid" style={{ gridTemplateColumns: '1fr auto', alignItems: 'end' }}>
              <Field label={t('Port')}>
                <input type="number" value={s.smtpPort} onChange={(e) => set('smtpPort', Number(e.target.value))} />
              </Field>
              <div style={{ paddingBottom: 8 }}>
                <Switch checked={s.smtpSecure} onChange={(v) => set('smtpSecure', v)} label="SSL" />
              </div>
            </div>
            <Field label={t('Username')}>
              <input type="text" value={s.smtpUser} onChange={(e) => set('smtpUser', e.target.value.trim())} placeholder="you@gmail.com" autoComplete="off" />
            </Field>
            <Field label={t('Password')} hint={s.smtpPassSet ? t('Saved. Type a new one to replace it.') : undefined}>
              <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder={s.smtpPassSet ? '••••••••' : t('App password')} autoComplete="new-password" />
            </Field>
            <Field label={t('Send as (optional)')} hint={t('Defaults to your username.')} className="full">
              <input type="text" value={s.smtpFrom} onChange={(e) => set('smtpFrom', e.target.value)} placeholder={`${s.shopName} <you@gmail.com>`} />
            </Field>
          </div>
          {s.emailError && <Notice small>{t('Last email error: {error}', { error: s.emailError })}</Notice>}
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={testEmail} disabled={!s.smtpHost || testing || saving}>
              {testing ? <span className="spinner" /> : t('Save & send me a test email')}
            </button>
            {!s.publicUrl && <span className="small muted">{t('Tip: set the app address above so emails contain working links.')}</span>}
          </div>
        </section>

        <section className="card stack">
          <div className="row-between">
            <h2>{t('Sign in with Google')}</h2>
            {s.googleClientId && s.googleClientSecretSet ? <Badge tone="done">{t('Set up')}</Badge> : <Badge>{t('Off')}</Badge>}
          </div>
          <p className="card-sub">
            {tr(
              'Lets people sign in and sign up with their Google account. In <link>Google Cloud</link>, create an OAuth client of the type <b>Web application</b>, add the address below to its <b>authorized redirect URIs</b>, and paste its client ID and secret here.',
              {},
              {
                link: (c) => (
                  <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">
                    {c}
                  </a>
                ),
              },
            )}
          </p>
          <Field group label={t('Redirect address')}>
            <div className="input-group">
              <input type="text" className="mono" readOnly value={googleAddress} aria-label={t('Redirect address')} onFocus={(e) => e.target.select()} />
              <button
                type="button"
                className="btn"
                onClick={() => {
                  navigator.clipboard?.writeText(googleAddress).then(() => toast(t('Redirect address copied.')), () => toast(googleAddress));
                }}
              >
                {t('Copy')}
              </button>
            </div>
          </Field>
          {!googleWorksHere && <Notice small>{t('Google only accepts an address that starts with https, or localhost. Set the app address in General first.')}</Notice>}
          <div className="form-grid">
            <Field label={t('Client ID')} hint={t("Leave empty to turn this off. People without a password can't sign in until you give them one.")}>
              <input type="text" className="mono" value={s.googleClientId} onChange={(e) => set('googleClientId', e.target.value.trim())} placeholder="….apps.googleusercontent.com" autoComplete="off" spellCheck={false} />
            </Field>
            <Field label={t('Client secret')} hint={s.googleClientSecretSet ? t('Saved. Type a new one to replace it.') : undefined}>
              <input type="password" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} placeholder={s.googleClientSecretSet ? '••••••••' : ''} autoComplete="new-password" />
            </Field>
          </div>
        </section>

        <section className="card stack">
          <h2>{t('Automation')}</h2>
          <Switch
            checked={s.autoTrack}
            onChange={(v) => set('autoTrack', v)}
            label={t('Start and finish requests automatically from live printer status (printers with live status set up)')}
          />
          <div className="stack" style={{ gap: 'var(--space-2)' }}>
            <Switch checked={s.slicerEnabled} onChange={(v) => set('slicerEnabled', v)} label={t('Slice uploads with Bambu Studio for exact time, filament and price')} />
            {worker.data === null && (
              <>
                <Notice tone={s.slicer.available ? 'info' : 'warning'} small>
                  {s.slicer.available
                    ? t('Using {slicer} at {path}.', { slicer: s.slicer.version ?? 'Bambu Studio', path: s.slicer.path ?? '' })
                    : tm(s.slicer.error ?? 'Bambu Studio was not found.')}
                </Notice>
                <Field label={t('Bambu Studio path (optional)')} hint={t('Leave empty to detect it automatically.')}>
                  <input type="text" className="mono" value={s.slicerPath} onChange={(e) => set('slicerPath', e.target.value)} placeholder="/Applications/BambuStudio.app/Contents/MacOS/BambuStudio" />
                </Field>
              </>
            )}
            {s.slicerEnabled && worker.data !== undefined && <SlicerWorker worker={worker.data} reload={worker.reload} address={origin} />}
          </div>
        </section>

        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="row">
          <button className="btn btn-primary btn-lg" disabled={saving}>
            {saving ? <span className="spinner" /> : t('Save settings')}
          </button>
        </div>
      </form>

      <section className="card stack section">
        <h2>{t('Sign-up link')}</h2>
        <p className="card-sub">{t('Anyone can create an account. Share this link so people find the sign-up page.')}</p>
        <div className="row">
          <button
            className="btn btn-sm"
            onClick={() => {
              navigator.clipboard?.writeText(signupLink).then(() => toast(t('Sign-up link copied.')), () => toast(signupLink));
            }}
          >
            {t('Copy sign-up link')}
          </button>
        </div>
        <span className="small muted mono" style={{ overflowWrap: 'anywhere' }}>
          {signupLink}
        </span>
        {localOnly && (
          <Notice>
            {t(
              'This link uses {host}, which only works on this computer. Set the app address in General (e.g. your network address) so the link works for others.',
              { host: location.hostname },
            )}
          </Notice>
        )}
      </section>

      <section className="section stack">
        <h2>{t('People')}</h2>
        {users.loading ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('Name')}</th>
                  <th>{t('Email')}</th>
                  <th>{t('Joined')}</th>
                  <th className="num">{t('Prints')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(users.data ?? []).map((u) => (
                  <tr key={u.id}>
                    <td className="nowrap">
                      {u.name} {u.kind === 'maker' && <Badge>{t('Maker')}</Badge>} {u.role === 'admin' && <Badge>{t('Site owner')}</Badge>} {u.guest && <Badge>{t('Guest')}</Badge>}
                    </td>
                    <td className="muted">
                      {u.email}
                      {!u.emailNotify && <span className="faint small"> · {t('emails off')}</span>}
                    </td>
                    <td className="muted nowrap">{date(u.createdAt)}</td>
                    <td className="num">{u.jobs}</td>
                    <td className="nowrap">
                      {u.id !== me.id && (
                        <UserActions
                          user={u}
                          onDone={(msg) => {
                            toast(msg);
                            users.reload();
                          }}
                          onError={(msg) => toast(msg, 'error')}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function UserActions({ user, onDone, onError }: { user: UserSummary; onDone: (m: string) => void; onError: (m: string) => void }) {
  const call = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      onDone(msg);
    } catch (err) {
      onError(errorMessage(err));
    }
  };
  return (
    <div className="row" style={{ gap: 'var(--space-1)', flexWrap: 'nowrap' }}>
      <button
        className="btn btn-sm btn-ghost"
        onClick={() => {
          const pw = prompt(t('New password for {name} (at least 6 characters):', { name: user.name }));
          if (pw) call(() => api(`/users/${user.id}`, { method: 'PATCH', body: { password: pw } }), t('Password changed.'));
        }}
      >
        {t('Reset password')}
      </button>
      {!user.guest && (
        <button
          className="btn btn-sm btn-ghost"
          onClick={() =>
            call(
              () => api(`/users/${user.id}`, { method: 'PATCH', body: { role: user.role === 'admin' ? 'user' : 'admin' } }),
              user.role === 'admin' ? t('No longer a site owner.') : t('Now a site owner.'),
            )
          }
        >
          {user.role === 'admin' ? t('Remove as site owner') : t('Make site owner')}
        </button>
      )}
      <button
        className="btn btn-sm btn-ghost btn-danger"
        onClick={() => {
          const question = t('Delete {name}’s account, with their files, messages and printers? This can’t be undone.', { name: user.name });
          if (confirm(user.open ? `${question} ${t('Their open requests ({n}) end too.', { n: user.open })}` : question))
            call(() => api(`/users/${user.id}`, { method: 'DELETE' }), t('Account deleted.'));
        }}
      >
        {t('Delete')}
      </button>
    </div>
  );
}
