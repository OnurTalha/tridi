// What a visitor sees before signing up: a print turning on the plate in a colour they can change,
// what they'd see before sending it, and the app in three steps. The examples are labelled as such.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth.tsx';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { ModelViewer } from '../components/ModelViewer.tsx';
import { Badge, LayerProgress, Swatch } from '../components/ui.tsx';
import { IconLink, IconUpload } from '../components/icons.tsx';
import { twistedVase } from '../lib/demoModel.ts';
import { duration, grams, money } from '../lib/format.ts';
import { LanguageSwitch, t, tr } from '../lib/i18n.tsx';
import { APP_NAME } from '../../../shared/presets.ts';

// Example colours (getters, so the names follow the language).
const COLOURS = [
  { hex: '#2F5FD0', material: 'PLA', get name() { return t('Cobalt blue'); } },
  { hex: '#D7263D', material: 'PETG', get name() { return t('Signal red'); } },
  { hex: '#F2B705', material: 'PLA', get name() { return t('Sunflower yellow'); } },
  { hex: '#1FA45A', material: 'PLA', get name() { return t('Grass green'); } },
  { hex: '#F4F1EA', material: 'PLA', get name() { return t('Warm white'); } },
  { hex: '#2B2B2D', material: 'PLA', get name() { return t('Charcoal'); } },
];

const EXAMPLE = { timeS: 2 * 3600 + 48 * 60, grams: 58, price: 96.5, ready: '18:40' };

/** Two columns, with the example card over the stage's corner (styles.css switches at 900px). */
function useWide() {
  const query = '(min-width: 901px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

export function LandingPage() {
  const { me } = useAuth();
  const shop = me.shopName || APP_NAME;
  const vase = useMemo(twistedVase, []);
  const [pick, setPick] = useState(0);
  const colour = COLOURS[pick];
  // On wide screens the card covers the stage's lower left, so the model moves over to the right.
  const wide = useWide();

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

          <div className="landing-stage">
            <ModelViewer geometry={vase} color={colour.hex} plate={{ x: 256, y: 256 }} autoRotate zoom={false} fit={1.35} aim={0.42} shift={wide ? [0.2, -0.03] : undefined} />
            <div className="landing-colours" role="radiogroup" aria-label={t('Try a colour')}>
              <span className="small muted">{t('Try a colour')}</span>
              <div className="row">
                {COLOURS.map((c, i) => (
                  <button
                    key={c.hex}
                    type="button"
                    role="radio"
                    aria-checked={i === pick}
                    aria-label={c.name}
                    title={c.name}
                    className={`colour-pick ${i === pick ? 'on' : ''}`}
                    onClick={() => setPick(i)}
                  >
                    <Swatch hex={c.hex} size={24} />
                  </button>
                ))}
              </div>
            </div>
            <div className="card landing-quote">
              <div className="row-between">
                <h3>{t('Twisted vase')}</h3>
                <Badge>{t('Example')}</Badge>
              </div>
              <div className="spool">
                <Swatch hex={colour.hex} size={22} />
                <span className="small">
                  {colour.name} · {colour.material}
                </span>
              </div>
              <table className="cost-table">
                <tbody>
                  <tr>
                    <td>{t('Time')}</td>
                    <td>{duration(EXAMPLE.timeS)}</td>
                  </tr>
                  <tr>
                    <td>{t('Filament')}</td>
                    <td>{grams(EXAMPLE.grams)}</td>
                  </tr>
                  <tr className="total">
                    <td>{t('Price')}</td>
                    <td>{money(EXAMPLE.price)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="figs landing-ready">{tr('Ready around <b>{time}</b>, two prints ahead of you.', { time: EXAMPLE.ready })}</p>
            </div>
          </div>
        </section>

        <section className="landing-steps">
          <h2>{t('How it works')}</h2>
          <ol className="steps">
            <li className="card step">
              <div className="step-screen" aria-hidden="true">
                <div className="mock-input">
                  <IconLink />
                  <span>makerworld.com/en/models/…</span>
                </div>
                <div className="mock-or">{t('or')}</div>
                <div className="mock-drop">
                  <IconUpload />
                  <span>STL · 3MF · OBJ</span>
                </div>
              </div>
              <span className="step-n" aria-hidden="true">
                1
              </span>
              <h3>{t('Choose a model')}</h3>
              <p>{t('Paste a link from MakerWorld, or upload your own file (STL, 3MF or OBJ).')}</p>
            </li>
            <li className="card step">
              <div className="step-screen" aria-hidden="true">
                <div className="mock-chips">
                  {COLOURS.slice(0, 3).map((c, i) => (
                    <span key={c.hex} className={`chip ${i === 0 ? 'mock-on' : ''}`}>
                      <Swatch hex={c.hex} size={20} />
                      {c.name}
                    </span>
                  ))}
                </div>
                <div className="mock-total">
                  <span className="muted">
                    {duration(EXAMPLE.timeS)} · {grams(EXAMPLE.grams)}
                  </span>
                  <b>{money(EXAMPLE.price)}</b>
                </div>
              </div>
              <span className="step-n" aria-hidden="true">
                2
              </span>
              <h3>{t('Pick colours, see the price')}</h3>
              <p>{t('Choose from the filament on the shelf. The exact time, grams and price are shown before you send it.')}</p>
            </li>
            <li className="card step">
              <div className="step-screen" aria-hidden="true">
                <div className="mock-printer">
                  <div className="row-between">
                    <b>{t('Twisted vase')}</b>
                    <Badge tone="printing">{t('Printing')}</Badge>
                  </div>
                  <LayerProgress value={0.62} detail={t('Layer {layer} of {total}', { layer: 148, total: 240 })} />
                  <div className="small figs">{tr('Ready around <b>{time}</b>', { time: EXAMPLE.ready })}</div>
                </div>
              </div>
              <span className="step-n" aria-hidden="true">
                3
              </span>
              <h3>{t('Follow it to the end')}</h3>
              <p>{t('See it print layer by layer, and when it will be done.')}</p>
            </li>
          </ol>
          <p className="muted landing-note">{t('Each request is checked by hand before it prints, and you can cancel it while it waits in the queue.')}</p>
        </section>

        <section className="card landing-end">
          <div className="landing-spools" aria-hidden="true">
            {COLOURS.map((c) => (
              <Swatch key={c.hex} hex={c.hex} size={40} />
            ))}
          </div>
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
