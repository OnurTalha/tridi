import { Link } from 'react-router';
import { useSession } from '../lib/auth.tsx';
import { useApi, useTick } from '../lib/useApi.ts';
import { PrinterCard } from '../components/PrinterCard.tsx';
import { AmsBanner, useAmsCandidates } from '../components/AmsImport.tsx';
import { OwnPrintsBanner, useOwnPrints } from '../components/OwnPrints.tsx';
import { SpoolRow } from '../components/SpoolCard.tsx';
import { Badge, Empty, Loading } from '../components/ui.tsx';
import { draftLink, draftTitle, editedAgo, useDrafts } from '../components/DraftList.tsx';
import { MakerPrinters, byMaker } from '../components/MakerPrinters.tsx';
import { MakerStart } from '../components/MakerStart.tsx';
import { JobBadge } from '../components/JobCard.tsx';
import { UnreadMessages } from '../components/Messages.tsx';
import { IconAlert, IconPlus } from '../components/icons.tsx';
import { clock, firstName, money } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { LOW_STOCK_G } from '../../../shared/presets.ts';
import type { Filament, Job, PrinterWithAvailability } from '../../../shared/types.ts';

export function HomePage() {
  const { user, isMaker } = useSession();
  const mine = isMaker ? '?mine=1' : '';
  const printers = useApi<PrinterWithAvailability[]>(`/printers${mine}`, { poll: 30_000 });
  const filaments = useApi<Filament[]>(`/filaments${mine}`, { poll: 60_000 });
  const myJobs = useApi<Job[]>('/jobs?status=active', { poll: 30_000 });
  const drafts = useDrafts();
  const allActive = useApi<Job[]>(isMaker ? '/jobs?scope=received&status=active' : null, { poll: 30_000 });
  const owed = useApi<Job[]>(isMaker ? '/jobs?scope=received&status=history&limit=500' : null);
  const ams = useAmsCandidates(isMaker);
  const runs = useOwnPrints(isMaker);
  useTick();

  const anyFree = printers.data?.some((p) => p.availability.freeNow);
  const waiting = allActive.data?.filter((j) => j.status === 'queued').length ?? 0;
  const running = allActive.data?.filter((j) => j.status === 'printing').length ?? 0;
  const unpaid = owed.data?.filter((j) => j.status === 'completed' && !j.paid).reduce((s, j) => s + j.price, 0) ?? 0;
  /** A new Maker: the first steps say it all until there's a printer. */
  const starting = isMaker && printers.data?.length === 0;
  const makers = new Map(byMaker(printers.data ?? []).map((g) => [g.maker.id, g.maker.name]));
  const spools = (filaments.data ?? []).slice().sort((a, b) => b.available - a.available);

  return (
    <>
      {isMaker && <AmsBanner candidates={ams.data} to="/filament?ams=1" />}
      {isMaker && <OwnPrintsBanner runs={runs.data} />}
      <UnreadMessages />

      {myJobs.data
        ?.filter((j) => j.change)
        .map((j) => (
          <div className="banner" key={j.id}>
            <IconAlert />
            <div className="grow">
              <strong>{t('“{title}” has new details', { title: j.title })}</strong>
              <span className="small muted">{t('It won’t be printed until you say whether to continue.')}</span>
            </div>
            <Link to={`/prints#job-${j.id}`} className="btn btn-sm">
              {t('See the new details')}
            </Link>
          </div>
        ))}

      <div className="hero">
        <div>
          <h1>{t('Hi {name}', { name: firstName(user.name) })}</h1>
          <p>
            {printers.data === undefined || (isMaker && allActive.data === undefined)
              ? ' '
              : isMaker
                ? waiting === 0
                  ? t('Nobody is waiting for a print.')
                  : waiting === 1
                    ? t('1 request is waiting for you.')
                    : t('{n} requests are waiting for you.', { n: waiting })
              : printers.data.length === 0
                ? t('No printers have been added yet.')
                : anyFree
                  ? t('A printer is free right now.')
                  : t('All printers are busy, but you can still join the queue.')}
          </p>
        </div>
        {isMaker ? (
          <div className="row">
            <Link to="/new" className="btn btn-lg">
              <IconPlus /> {t('New print')}
            </Link>
            <Link to="/queue" className="btn btn-primary btn-lg">
              {t('Open the queue')}
            </Link>
          </div>
        ) : (
          <Link to="/new" className="btn btn-primary btn-lg">
            <IconPlus /> {t('Start a new print')}
          </Link>
        )}
      </div>

      {isMaker && printers.data && filaments.data && <MakerStart printers={printers.data.length} spools={filaments.data.length} />}

      {isMaker && !starting && (
        <div className="kpis">
          <Link to="/queue" className="card card-tight kpi">
            <div className="label">{t('Waiting to start')}</div>
            <div className="value">{waiting}</div>
          </Link>
          <Link to="/queue" className="card card-tight kpi">
            <div className="label">{t('Printing now')}</div>
            <div className="value">{running}</div>
          </Link>
          <Link to="/queue" className="card card-tight kpi">
            <div className="label">{t('Unpaid')}</div>
            <div className={`value ${unpaid > 0 ? 'pei' : ''}`}>{money(unpaid)}</div>
          </Link>
          <Link to="/filament" className="card card-tight kpi">
            <div className="label">{t('Spools low or out')}</div>
            <div className="value">{spools.filter((f) => f.available < LOW_STOCK_G).length}</div>
          </Link>
        </div>
      )}

      {!starting && (
        <section className="section">
          <div className="section-head">
            <h2>{isMaker ? t('Your printers') : t('Printers')}</h2>
            <Link to="/printers">{t('Full schedule →')}</Link>
          </div>
          {printers.loading ? (
            <Loading />
          ) : !printers.data?.length ? (
            <div className="card">
              <Empty title={t('No printers yet')}>{t('No Maker has added a printer yet.')}</Empty>
            </div>
          ) : !isMaker ? (
            <MakerPrinters printers={printers.data} heading="h3" />
          ) : (
            <div className="grid grid-cards">
              {printers.data.map((p) => (
                <PrinterCard key={p.id} printer={p} mine />
              ))}
            </div>
          )}
        </section>
      )}

      <div className="grid grid-2 section" style={{ alignItems: 'start' }}>
        <section className="card">
          <div className="section-head">
            <h2>{isMaker ? t('Prints you sent') : t('Your prints')}</h2>
            <Link to="/prints">{t('All →')}</Link>
          </div>
          {myJobs.data?.length || drafts.data?.length ? (
            <div className="list-rows">
              {drafts.data?.map((d) => (
                <Link to={draftLink(d)} key={d.uploadId} className="row-between" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{draftTitle(d)}</div>
                    <div className="small muted">{t('Not sent yet · edited {ago}', { ago: editedAgo(d.updatedAt) })}</div>
                  </div>
                  <Badge tone="draft">{t('Draft')}</Badge>
                </Link>
              ))}
              {myJobs.data?.map((j) => (
                <Link to={`/prints#job-${j.id}`} key={j.id} className="row-between" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{j.title}</div>
                    <div className="small muted figs">
                      {j.status === 'printing'
                        ? t('Done around {time}', { time: clock(j.schedule?.endAt) })
                        : j.schedule
                          ? t('Ready around {time}', { time: clock(j.schedule.endAt) })
                          : t('Waiting for printer')}
                    </div>
                  </div>
                  <JobBadge job={j} />
                </Link>
              ))}
            </div>
          ) : (
            <p className="muted">{t('Nothing in progress. Your active prints show up here.')}</p>
          )}
        </section>

        <section className="card">
          <div className="section-head">
            <h2>{t('Filament on hand')}</h2>
            <Link to="/filament">{t('All →')}</Link>
          </div>
          {spools.length ? (
            <div className="list-rows">
              {spools.slice(0, 8).map((f) => (
                <SpoolRow key={f.id} filament={f} maker={makers.size > 1 ? makers.get(f.makerId) : undefined} />
              ))}
              {spools.length > 8 && (
                <Link to="/filament" className="small">
                  {t('+ {n} more', { n: spools.length - 8 })}
                </Link>
              )}
            </div>
          ) : (
            <p className="muted">{isMaker ? t('Add your spools on the Filament page.') : t('No filament listed yet.')}</p>
          )}
        </section>
      </div>
    </>
  );
}
