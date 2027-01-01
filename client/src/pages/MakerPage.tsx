// A Maker's own page (/m/<address>), for anyone with the link: what they print with, and what a
// MakerWorld model costs there. Requests can be sent without an account too (components/GuestRequest.tsx).
// What's picked stays in the page's address, so it survives a reload and goes along to New print
// (shared/picks.ts).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useApi, useTick } from '../lib/useApi.ts';
import { Logo } from '../components/Logo.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { Empty, ErrorNote, Loading, Notice, Stepper, Swatch } from '../components/ui.tsx';
import { IconInfo, IconLink } from '../components/icons.tsx';
import { MakerWorldPicker, initialChoice, nothingToChoose, type MakerWorldChoice } from '../components/MakerWorldPicker.tsx';
import { GuestRequest } from '../components/GuestRequest.tsx';
import { LinkCard, PrinterOption, QuoteDetails, SpoolPicker, spoolHint, useMakerWorldModel } from '../components/PrintParts.tsx';
import { availabilityText } from '../components/PrinterCard.tsx';
import { money } from '../lib/format.ts';
import { picksQuery, readPicks, type Picks } from '../../../shared/picks.ts';
import { LanguageSwitch, t, tr } from '../lib/i18n.tsx';
import { APP_NAME } from '../../../shared/presets.ts';
import type { MakerPage as Page, MakerWorldModel, PagePrinter, PageQuote, PageQuoteRequest } from '../../../shared/types.ts';

/** The one that can start first and loads enough colours. */
function bestPrinter(printers: PagePrinter[], colours: number): PagePrinter {
  const score = (p: PagePrinter) => (p.availability.available ? 0 : 2e13) + (p.maxColors >= colours ? 0 : 1e13) + Date.parse(p.availability.nextFreeAt ?? '2100-01-01');
  return [...printers].sort((a, b) => score(a) - score(b))[0];
}

export function MakerPage() {
  const { me } = useAuth();
  const address = useParams().address ?? '';
  const page = useApi<Page>(`/pages/${encodeURIComponent(address)}`, { poll: 60_000 });
  const [params, setParams] = useSearchParams();
  const picks = useMemo(() => readPicks(params), [params]);
  useTick();

  const name = page.data?.maker.name;
  useEffect(() => {
    if (!name) return;
    const before = document.title;
    document.title = t('3D prints by {name}', { name });
    return () => {
      document.title = before;
    };
  }, [name]);

  if (page.loading) return <Loading />;
  const d = page.data;

  return (
    <Frame>
      {!d ? (
        <div className="card">
          <Empty
            title={t('This page isn’t available')}
            action={
              <Link to="/" className="btn">
                {t('Go to {site}', { site: me.shopName || APP_NAME })}
              </Link>
            }
          >
            {page.error === t('This page isn’t available.') ? t('The address may have changed, or the Maker has switched it off.') : page.error}
          </Empty>
        </div>
      ) : (
        <>
          <div className="page-header">
            <div>
              <h1>{t('3D prints by {name}', { name: d.maker.name })}</h1>
              {!picks && (
                <p>
                  {d.guests
                    ? t('Paste a MakerWorld link, see the price and send your request. You don’t need an account.')
                    : t('Paste a MakerWorld link and see the price. You only need an account to send the request.')}
                </p>
              )}
            </div>
            {picks && (
              <button className="btn" onClick={() => setParams({})}>
                {t('Use a different link')}
              </button>
            )}
          </div>
          {d.maker.note && (
            <p className="maker-note page-note">
              <IconInfo />
              <span>{d.maker.note}</span>
            </p>
          )}
          {!d.printers.length ? (
            <div className="card">
              <Empty title={t('No printers yet')}>{t('{name} hasn’t added a printer yet. Come back a little later.', { name: d.maker.name })}</Empty>
            </div>
          ) : picks ? (
            <Price key={picks.link} page={d} picks={picks} onPick={(patch) => setParams(picksQuery({ ...picks, ...patch }), { replace: true })} />
          ) : (
            <Start page={d} onLink={(link) => setParams(picksQuery({ link }))} />
          )}
        </>
      )}
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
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
          <Link to={me.user ? '/' : '/login'} className="btn btn-ghost btn-sm">
            {me.user ? t('Home') : t('Sign in')}
          </Link>
        </div>
      </header>
      <main className="maker-page">{children}</main>
    </div>
  );
}

/** Before a link is pasted: where to paste it, and what this Maker prints with. */
function Start({ page, onLink }: { page: Page; onLink: (link: string) => void }) {
  const { me } = useAuth();
  const spools = page.spools.filter((s) => s.inStock);
  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="stack">
        <LinkCard onLink={onLink} filesHere={false} />
        <p className="small muted">
          {me.user
            ? tr('Have a file of your own? <link>Upload it here</link>', {}, { link: (c) => <Link to="/new">{c}</Link> })
            : tr('Have a file of your own? <link>Create an account</link> to upload it.', {}, {
                link: (c) => (
                  <Link to="/register?as=user" state={{ from: '/new' }}>
                    {c}
                  </Link>
                ),
              })}
        </p>
      </div>
      <div className="card stack-lg">
        <section>
          <h2>{t('Printers')}</h2>
          <ul className="page-printers">
            {page.printers.map((p) => (
              <li key={p.id}>
                <b>{p.name}</b> {p.model && <span className="small muted">· {p.model}</span>}
                <span className="small muted">{availabilityText(p)}</span>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h2>{t('Colours')}</h2>
          {spools.length ? (
            <div className="row page-spools">
              {spools.map((s) => (
                <span key={s.id} className="chip">
                  <Swatch hex={s.colorHex} size={14} />
                  {s.colorName} {s.material}
                </span>
              ))}
            </div>
          ) : (
            <p className="muted">{t('No filament listed yet.')}</p>
          )}
        </section>
      </div>
    </div>
  );
}

/** After a link is pasted: what to print, on what and in which colours, with the price. */
function Price({ page, picks, onPick }: { page: Page; picks: Picks; onPick: (patch: Partial<Picks>) => void }) {
  const { model, error, retry } = useMakerWorldModel(`/pages/${page.address}/model?link=${encodeURIComponent(picks.link)}`);
  if (error) {
    return (
      <div className="card stack" style={{ maxWidth: 640 }}>
        <ErrorNote>{error}</ErrorNote>
        <p className="small muted fig-sm" style={{ overflowWrap: 'anywhere', margin: 0 }}>
          {picks.link}
        </p>
        <div>
          <button className="btn btn-primary" onClick={retry}>
            {t('Try again')}
          </button>
        </div>
      </div>
    );
  }
  if (!model) {
    return (
      <>
        <p className="muted">{t('Reading the model from MakerWorld…')}</p>
        <Loading />
      </>
    );
  }
  return <Configure page={page} model={model} picks={picks} onPick={onPick} />;
}

function Configure({ page, model, picks, onPick }: { page: Page; model: MakerWorldModel; picks: Picks; onPick: (patch: Partial<Picks>) => void }) {
  const { me } = useAuth();
  const choice: MakerWorldChoice = useMemo(() => {
    const { profileId, plates } = picks;
    // No plate ticked is a choice too, which initialChoice would fill in.
    if (plates?.length === 0 && model.profiles.some((p) => p.id === profileId)) return { profileId: profileId!, plates: [] };
    return initialChoice(model, page.printers, profileId ? { profileId, plates: plates ?? [] } : undefined);
    // The printers' times change while the page is open; the choice shouldn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, picks]);
  const quantity = picks.quantity ?? 1;
  const [quoted, setQuoted] = useState<PageQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const printer = page.printers.find((p) => p.id === picks.printerId) ?? bestPrinter(page.printers, quoted?.slots.length ?? 1);

  const body = useMemo<PageQuoteRequest>(
    () => ({
      link: model.url,
      ...choice,
      printerId: printer.id,
      quantity,
      filaments: picks.spools && Object.entries(picks.spools).map(([slot, filamentId]) => ({ slot: Number(slot), filamentId })),
    }),
    [model.url, choice, printer.id, quantity, picks.spools],
  );
  useEffect(() => {
    if (!body.plates.length) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = setTimeout(() => {
      api<PageQuote>(`/pages/${page.address}/quote`, { body })
        .then((q) => {
          if (cancelled) return;
          setQuoted(q);
          setError(null);
        })
        .catch((err) => !cancelled && setError(errorMessage(err)))
        .finally(() => !cancelled && setLoading(false));
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [body, page.address]);

  const spools: Record<number, number | null> = Object.fromEntries((quoted?.filaments ?? []).map((f) => [f.slot, f.filamentId]));
  const slots = quoted?.slots ?? [];
  const next = `/new?${picksQuery({ link: model.url, ...choice, printerId: printer.id, spools, quantity })}`;
  const ready = !!quoted && !loading && !error && choice.plates.length > 0;
  const signIn = {
    link: (c: ReactNode) => (
      <Link to="/login" state={{ from: next }}>
        {c}
      </Link>
    ),
  };
  const canSend = ready && quoted.quote.canSubmit;
  const stock = page.spools.some((s) => s.loaded);

  return (
    <div className="new-layout maker-layout">
      <div className="stack-lg">
        <section className="card stack-lg">
          <div className="mw-model">
            {model.imageUrl && <img src={model.imageUrl} alt="" referrerPolicy="no-referrer" />}
            <div className="stack" style={{ gap: 'var(--space-1)', minWidth: 0 }}>
              <h2 style={{ overflowWrap: 'anywhere' }}>{model.title}</h2>
              {model.designer && <span className="small muted">{t('by {designer}', { designer: model.designer })}</span>}
              <a href={model.url} target="_blank" rel="noreferrer" className="small row" style={{ gap: 'var(--space-1)' }}>
                <IconLink /> {t('Open on MakerWorld')}
              </a>
            </div>
          </div>
          {nothingToChoose(model) ? (
            model.needsPurchase && <Notice>{t('This model has to be bought on MakerWorld before it can be printed.')}</Notice>
          ) : (
            <MakerWorldPicker
              model={model}
              printers={page.printers}
              value={choice}
              // Another profile has colours of its own.
              onChange={(c) => onPick(c.profileId === choice.profileId ? c : { ...c, spools: undefined })}
            />
          )}
        </section>

        {page.printers.length > 1 && (
          <section className="card stack">
            <h2>{t('Printer')}</h2>
            <div className="option-list">
              {page.printers.map((p) => (
                <PrinterOption key={p.id} printer={p} on={p.id === printer.id} onPick={() => onPick({ printerId: p.id })} />
              ))}
            </div>
          </section>
        )}

        {slots.length > 0 && (
          <section className="card">
            <h2>{slots.length > 1 ? t('Colours') : t('Filament')}</h2>
            {page.spools.length ? (
              <>
                <p className="card-sub">{spoolHint(slots.length, stock)}</p>
                <SpoolPicker
                  slots={slots}
                  spools={page.spools}
                  picks={spools}
                  onPick={(slot, id) => onPick({ spools: { ...spools, [slot]: id } })}
                  needs={quoted?.quote.slots}
                  fromProfile
                />
              </>
            ) : (
              <p className="muted">{t('{name} hasn’t listed any filament yet, so there’s no price to show.', { name: page.maker.name })}</p>
            )}
          </section>
        )}

        <section className="card row-between">
          <div>
            <b>{t('How many copies?')}</b>
            <div className="small muted">{t('Each copy adds time and filament.')}</div>
          </div>
          <Stepper label={t('copies')} value={quantity} min={1} max={20} onChange={(n) => onPick({ quantity: n })} />
        </section>

        {ready && (
          // On a phone the summary is a long way down, so the price stays in view until it's reached.
          <div className="card price-bar">
            <span>
              <span className="small muted">{t('Total')}</span> <b className="figs">{money(quoted.quote.cost.total)}</b>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => document.querySelector('.summary')?.scrollIntoView({ behavior: 'smooth' })}>
              {t('See the details')}
            </button>
          </div>
        )}
      </div>

      <div className="left">
        {error ? (
          <ErrorNote>{error}</ErrorNote>
        ) : !quoted ? (
          <section className="card summary">
            {choice.plates.length ? <Loading /> : <p className="muted">{t('Pick at least one plate.')}</p>}
          </section>
        ) : (
          <section className="card summary stack-lg" style={{ opacity: loading ? 0.7 : 1, transition: 'opacity .15s' }}>
            <QuoteDetails quote={quoted.quote} spools={page.spools} quantity={quantity} />
            {me.user ? (
              <SendButton to={next} enabled={canSend}>
                {t('Continue')}
              </SendButton>
            ) : page.guests ? (
              <button className="btn btn-primary btn-lg btn-block" onClick={() => setSending(true)} disabled={!canSend}>
                {t('Send print request')}
              </button>
            ) : (
              <SendButton to="/register?as=user" from={next} enabled={canSend}>
                {t('Sign up to send it')}
              </SendButton>
            )}
            <p className="small muted" style={{ textAlign: 'center', margin: 0 }}>
              {me.user
                ? t('You check everything once more before you send it.')
                : page.guests
                  ? tr('You don’t need an account. Already have one? <link>Sign in</link>', {}, signIn)
                  : tr('Free, and what you picked is kept. Already have an account? <link>Sign in</link>', {}, signIn)}
            </p>
            {sending && <GuestRequest page={page} body={{ ...body, filaments: quoted.filaments }} total={quoted.quote.cost.total} next={next} onClose={() => setSending(false)} />}
          </section>
        )}
      </div>
    </div>
  );
}

/** The link that goes on to another page with what's picked, or a button that can't be pressed yet. */
function SendButton({ to, from, enabled, children }: { to: string; from?: string; enabled: boolean; children: ReactNode }) {
  if (enabled) {
    return (
      <Link to={to} state={from && { from }} className="btn btn-primary btn-lg btn-block">
        {children}
      </Link>
    );
  }
  return (
    <button className="btn btn-primary btn-lg btn-block" disabled>
      {children}
    </button>
  );
}
