import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '../api.ts';
import { getLang, t, useLang } from './i18n.tsx';
import { isLang, type Lang } from '../../../shared/i18n.ts';
import type { MeResponse, PublicSettings, User } from '../../../shared/types.ts';

interface AuthValue {
  me: MeResponse;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  /** Switches the language and remembers it on the account (emails use it too). */
  chooseLanguage: (lang: Lang) => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState(false);
  const { setLang } = useLang();

  const refresh = useCallback(async () => {
    try {
      setMe(await api<MeResponse>('/auth/me'));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    await refresh();
  }, [refresh]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The account's language wins on every device; an account without one gets the current choice.
  const user = me?.user;
  useEffect(() => {
    if (!user) return;
    if (isLang(user.language)) setLang(user.language);
    else api('/auth/me', { method: 'PATCH', body: { language: getLang() } }).catch(() => {});
  }, [user?.id, user?.language, setLang]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseLanguage = useCallback(
    async (lang: Lang) => {
      setLang(lang);
      if (!me?.user) return;
      try {
        await api('/auth/me', { method: 'PATCH', body: { language: lang } });
        await refresh();
      } catch {
        /* the switch still applies on this device */
      }
    },
    [me?.user, refresh, setLang],
  );

  useEffect(() => {
    if (me?.shopName) document.title = me.shopName;
  }, [me?.shopName]);

  if (error && !me) {
    return (
      <div className="auth-wrap">
        <div className="card auth-card stack">
          <h1>{t("Can't reach the server")}</h1>
          <p className="lead">{t('Check that the app is running, then try again.')}</p>
          <button className="btn btn-primary" onClick={refresh}>
            {t('Try again')}
          </button>
        </div>
      </div>
    );
  }
  if (!me) {
    return (
      <div className="loading">
        <span className="spinner" />
      </div>
    );
  }
  return <AuthContext.Provider value={{ me, refresh, logout, chooseLanguage }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

/** For pages behind sign-in: the user and public settings are guaranteed. */
export function useSession(): { user: User; settings: PublicSettings; isAdmin: boolean } {
  const { me } = useAuth();
  return { user: me.user!, settings: me.settings!, isAdmin: me.user?.role === 'admin' };
}
