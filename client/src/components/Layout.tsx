import { Link, NavLink, Outlet } from 'react-router';
import { useAuth, useSession } from '../lib/auth.tsx';
import { Logo } from './Logo.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { APP_NAME } from '../../../shared/presets.ts';
import { firstName } from '../lib/format.ts';
import { LanguageSwitch, t } from '../lib/i18n.tsx';

export function Layout() {
  const { me, logout, chooseLanguage } = useAuth();
  const { user, isMaker, isSiteOwner } = useSession();

  // A Maker's own work comes first; a User's does too, which is sending prints.
  const home = { to: '/', label: t('Home'), end: true };
  const send = [
    { to: '/new', label: t('New print'), cta: true },
    { to: '/prints', label: t('My prints') },
  ];
  const shop = [
    { to: '/printers', label: t('Printers') },
    { to: '/filament', label: t('Filament') },
  ];
  const settings = { to: '/settings', label: t('Settings') };
  const links: { to: string; label: string; end?: boolean; cta?: boolean }[] = isMaker
    ? [home, { to: '/queue', label: t('Queue') }, ...shop, ...send, settings]
    : [home, ...send, ...shop, ...(isSiteOwner ? [settings] : [])];

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <Logo />
            {me.shopName !== APP_NAME && <span className="brand-name">{me.shopName}</span>}
          </Link>
          <nav className="nav" aria-label={t('Main')}>
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `${isActive ? 'active' : ''} ${l.cta ? 'cta' : ''}`}>
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="user-menu">
            <ThemeToggle />
            <LanguageSwitch onChange={chooseLanguage} />
            <Link to="/account" title={t('Your account')}>
              {firstName(user.name)}
            </Link>
            <button className="btn btn-ghost btn-sm" onClick={logout}>
              {t('Sign out')}
            </button>
          </div>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
    </div>
  );
}
