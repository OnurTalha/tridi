import { t } from '../lib/i18n.tsx';
import { useTheme } from '../lib/theme.ts';
import { IconMoon, IconSun } from './icons.tsx';

/** Sun / moon button in the header and on sign-in: switches between light and dark on this device. */
export function ThemeToggle() {
  const { scheme, setTheme } = useTheme();
  const next = scheme === 'dark' ? 'light' : 'dark';
  const label = next === 'light' ? t('Switch to light theme') : t('Switch to dark theme');
  return (
    <button type="button" className="theme-toggle" onClick={() => setTheme(next)} aria-label={label} title={label}>
      {next === 'light' ? <IconSun /> : <IconMoon />}
    </button>
  );
}
