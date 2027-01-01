import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth.tsx';
import { LanguageSwitch } from '../lib/i18n.tsx';
import { Logo } from './Logo.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { APP_NAME } from '../../../shared/presets.ts';

/** The narrow page around signing in and signing up: logo, theme and language above one card. */
export function AuthFrame({ children }: { children: ReactNode }) {
  const { me } = useAuth();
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
        {children}
      </div>
    </div>
  );
}
