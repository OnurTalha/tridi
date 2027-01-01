// What a visitor sees before signing up: a print turning on the plate in a colour they can change,
// the app in three steps, and what it takes off their hands. The examples are labelled as such.
// No exact times or prices here: an uploaded model only gets an estimate until it's sliced.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../lib/auth.tsx';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { ModelViewer } from '../components/ModelViewer.tsx';
import { Badge, LayerProgress, Swatch } from '../components/ui.tsx';
import { IconChat, IconCheck, IconCube, IconDraft, IconLink, IconList, IconLock, IconPalette, IconPrice, IconUpload } from '../components/icons.tsx';
import { twistedVase } from '../lib/demoModel.ts';
import { LanguageSwitch, t, tr } from '../lib/i18n.tsx';
import { APP_NAME, CURRENCY_SYMBOL } from '../../../shared/presets.ts';

// Example colours (getters, so the names follow the language).
const COLOURS = [
  { hex: '#2F5FD0', material: 'PLA', get name() { return t('Cobalt blue'); } },
  { hex: '#D7263D', material: 'PETG', get name() { return t('Signal red'); } },
  { hex: '#F2B705', material: 'PLA', get name() { return t('Sunflower yellow'); } },
  { hex: '#1FA45A', material: 'PLA', get name() { return t('Grass green'); } },
  { hex: '#F4F1EA', material: 'PLA', get name() { return t('Warm white'); } },
  { hex: '#2B2B2D', material: 'PLA', get name() { return t('Charcoal'); } },
];

const EXAMPLE = { grams: '~60 g', price: `~${CURRENCY_SYMBOL}95` };

/** What using the app saves people. Each of these is something the app really does. */
const perks = () => [
  { Icon: IconCube, title: t('Nothing to set up'), text: t("You don't need a printer or a slicing program. The settings start out right for most things.") },
  { Icon: IconPalette, title: t('Real colours'), text: t("You pick from the filament that's on the shelf, and see an uploaded model in that colour.") },
  { Icon: IconPrice, title: t('Price before you send'), text: t('An estimate is shown while you set things up, so you can try other colours or settings first.') },
  { Icon: IconDraft, title: t('Finish it later'), text: t('Your setup is saved as you go. Close the page and pick it up again another day.') },
  { Icon: IconCheck, title: t('Checked by hand'), text: t('Someone looks at each request before it prints, and you can cancel it while it waits.') },
  { Icon: IconLock, title: t('Your prints stay private'), text: t("Other people can't see your name or what you're printing. Only the Maker who prints it can.") },
];

/** Why someone with a printer would want to take requests here: what it's good for, not a list of features. */
const makerPerks = () => [
  { Icon: IconPrice, title: t('Let your printer pay its way'), text: t("Print for others when you don't need it yourself, and cover your costs or earn on top.") },
  { Icon: IconChat, title: t('No back and forth'), text: t('People choose the model, colour and settings and see your price before a request reaches you.') },
  { Icon: IconList, title: t('Nothing to keep in your head'), text: t("What to print next, who hasn't paid and how much filament is left are all in one place.") },
];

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

function Perks({ items }: { items: ReturnType<typeof perks> }) {
  return (
    <ul className="perks">
      {items.map(({ Icon, title, text }) => (
        <li key={title}>
          <Icon size={20} />
          <div>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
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
            <p className="landing-lead">{t('No printer to buy, no software to learn. Paste a link or upload a file, pick a colour, and a Maker with a 3D printer makes it for you.')}</p>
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
                    <td>{t('Filament')}</td>
                    <td>{EXAMPLE.grams}</td>
                  </tr>
                  <tr className="total">
                    <td>{t('Estimated price')}</td>
                    <td>{EXAMPLE.price}</td>
                  </tr>
                </tbody>
              </table>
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
                  <span className="muted">{t('Estimated price')}</span>
                  <b>{EXAMPLE.price}</b>
                </div>
              </div>
              <span className="step-n" aria-hidden="true">
                2
              </span>
              <h3>{t('Pick your colours')}</h3>
              <p>{t('Choose from the filament on the shelf. You see an estimated price before you send anything.')}</p>
            </li>
            <li className="card step">
              <div className="step-screen" aria-hidden="true">
                <div className="mock-printer">
                  <div className="row-between">
                    <b>{t('Twisted vase')}</b>
                    <Badge tone="printing">{t('Printing')}</Badge>
                  </div>
                  <LayerProgress value={0.62} detail={t('Layer {layer} of {total}', { layer: 148, total: 240 })} />
                </div>
              </div>
              <span className="step-n" aria-hidden="true">
                3
              </span>
              <h3>{t('Follow it to the end')}</h3>
              <p>{t('See roughly when it will be ready, and follow it layer by layer.')}</p>
            </li>
          </ol>
        </section>

        <section className="landing-perks">
          <h2>{t('Made to be easy')}</h2>
          <Perks items={perks()} />
        </section>

        <section className="card landing-makers">
          <div className="landing-makers-copy">
            <h2>{t('Got a 3D printer?')}</h2>
            <p className="muted">{t('Become a Maker and print for other people on your own terms. You decide which requests you take.')}</p>
          </div>
          <Perks items={makerPerks()} />
          <Link to="/register?as=maker" className="btn btn-lg">
            {t('Become a Maker')}
          </Link>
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
