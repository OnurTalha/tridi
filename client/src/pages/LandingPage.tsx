// What a visitor sees before signing up: what the app does, in three steps, with an example of
// the numbers they get before sending a print. The examples are labelled as such.
import { Link } from 'react-router';
import { useAuth } from '../lib/auth.tsx';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { Badge, LayerProgress, Swatch } from '../components/ui.tsx';
import { IconLink } from '../components/icons.tsx';
import { duration, grams, money } from '../lib/format.ts';
import { LanguageSwitch, t, tr } from '../lib/i18n.tsx';
import { APP_NAME } from '../../../shared/presets.ts';

const EXAMPLE_COLOURS = ['#F4F1EA', '#2B2B2D', '#D7263D', '#00AE42', '#2F5FD0', '#F2B705'];

export function LandingPage() {
  const { me } = useAuth();
  const shop = me.shopName || APP_NAME;

  return (
    <div className="landing">
      <header className="landing-top">
        <Link to="/" className="brand">
          <Logo />
          {shop !== APP_NAME && <span className="brand-name">{shop}</span>}
        </Link>
        <div className="auth-switches">
          <ThemeToggle />
          <LanguageSwitch />
          <Link to="/login" className="btn btn-ghost btn-sm">
            {t('Sign in')}
          </Link>
        </div>
      </header>

      <main className="landing-main">
        <section className="landing-hero">
          <div className="landing-copy">
            <h1>{t('Send a model, get it 3D printed')}</h1>
            <p className="landing-lead">{t('{shop} prints it for you. You see the price and when it will be ready before you send anything.', { shop })}</p>
            <div className="row">
              <Link to="/register" className="btn btn-primary btn-lg">
                {t('Create an account')}
              </Link>
            </div>
            <p className="small muted">
              {tr('Signing up is free. Already have an account? <link>Sign in</link>', {}, { link: (c) => <Link to="/login">{c}</Link> })}
            </p>
          </div>

          <div className="card landing-quote" aria-label={t('Example')}>
            <div className="row-between">
              <h3>{t('Phone stand')}</h3>
              <Badge>{t('Example')}</Badge>
            </div>
            <div className="spool">
              <Swatch hex="#F4F1EA" size={22} />
              <span className="small">Jade White · PLA</span>
            </div>
            <div className="stats">
              <div className="stat">
                <div className="label">{t('Time')}</div>
                <div className="value">{duration(3 * 3600 + 12 * 60)}</div>
              </div>
              <div className="stat">
                <div className="label">{t('Filament')}</div>
                <div className="value">{grams(46)}</div>
              </div>
              <div className="stat">
                <div className="label">{t('Price')}</div>
                <div className="value">{money(184.5)}</div>
              </div>
            </div>
            <p className="figs landing-ready">{tr('Ready around <b>{time}</b>, two prints ahead of you.', { time: '18:40' })}</p>
          </div>
        </section>

        <section className="landing-steps">
          <h2>{t('How it works')}</h2>
          <ol className="steps">
            <li className="card step">
              <span className="step-n" aria-hidden="true">
                1
              </span>
              <h3>{t('Choose a model')}</h3>
              <p>{t('Paste a link from MakerWorld, or upload your own file (STL, 3MF or OBJ).')}</p>
              <div className="step-visual mock-input" aria-hidden="true">
                <IconLink />
                <span>makerworld.com/en/models/…</span>
              </div>
            </li>
            <li className="card step">
              <span className="step-n" aria-hidden="true">
                2
              </span>
              <h3>{t('Pick colours, see the price')}</h3>
              <p>{t('Choose from the filament on the shelf. The exact time, grams and price are shown before you send it.')}</p>
              <div className="step-visual row" aria-hidden="true">
                {EXAMPLE_COLOURS.map((c) => (
                  <Swatch key={c} hex={c} size={24} />
                ))}
              </div>
            </li>
            <li className="card step">
              <span className="step-n" aria-hidden="true">
                3
              </span>
              <h3>{t('Follow it to the end')}</h3>
              <p>{t('See it print layer by layer, and when it will be done.')}</p>
              <div className="step-visual" aria-hidden="true">
                <LayerProgress value={0.62} detail={t('Layer {layer} of {total}', { layer: 148, total: 240 })} />
              </div>
            </li>
          </ol>
          <p className="muted landing-note">{t('Each request is checked by hand before it prints, and you can cancel it while it waits in the queue.')}</p>
        </section>

        <section className="card landing-end">
          <h2>{t('Got a model in mind?')}</h2>
          <p className="muted">{t('Signing up is free and takes a minute.')}</p>
          <Link to="/register" className="btn btn-lg">
            {t('Create an account')}
          </Link>
        </section>
      </main>
    </div>
  );
}
