import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { grams, money } from '../lib/format.ts';
import { locale, t, tr } from '../lib/i18n.tsx';
import { SPOOL_GROUPINGS, SPOOL_SORTS, groupLeft, groupSpools, sortSpools, type SpoolGroup, type SpoolGrouping, type SpoolSort } from '../lib/spoolGroups.ts';
import { SpoolCard, paceText } from '../components/SpoolCard.tsx';
import { useMakers } from '../components/MakerPrinters.tsx';
import { SpoolTools, type SpoolTool } from '../components/SpoolDialogs.tsx';
import { OwnPrints, useOwnPrints } from '../components/OwnPrints.tsx';
import { AmsBanner, AmsImportModal, useAmsCandidates } from '../components/AmsImport.tsx';
import { Badge, Empty, Loading, Swatch, Switch } from '../components/ui.tsx';
import { IconLink, IconPlus, IconScale } from '../components/icons.tsx';
import { LOW_STOCK_G } from '../../../shared/presets.ts';
import type { Filament } from '../../../shared/types.ts';

const SORT_KEY = 'tridi.filamentSort';
const GROUP_KEY = 'tridi.filamentGroup';

/** A choice kept on this device. */
function saved<T extends string>(key: string, options: readonly T[]): T {
  try {
    const v = localStorage.getItem(key);
    if (options.includes(v as T)) return v as T;
  } catch {
    /* storage blocked */
  }
  return options[0];
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}

interface Open {
  id: number | null;
  tool: SpoolTool;
  fromDetails: boolean;
}

export function FilamentsPage() {
  const { isMaker } = useSession();
  const [showArchived, setShowArchived] = useState(false);
  const list = useApi<Filament[]>(!isMaker ? '/filaments' : showArchived ? '/filaments?mine=1&all=1' : '/filaments?mine=1');
  const makers = useMakers(!isMaker);
  const [makerId, setMakerId] = useState<number | null>(null);
  const [material, setMaterial] = useState<string>('');
  const [sort, setSort] = useState<SpoolSort>(() => saved(SORT_KEY, SPOOL_SORTS));
  const [grouping, setGrouping] = useState<SpoolGrouping>(() => saved(GROUP_KEY, SPOOL_GROUPINGS));
  const [open, setOpen] = useState<Open | null>(null);
  const ams = useAmsCandidates(isMaker);
  const runs = useOwnPrints(isMaker);
  const [importing, setImporting] = useState(false);
  const [params, setParams] = useSearchParams();

  // Home links here with ?ams=1 to open the AMS review straight away.
  useEffect(() => {
    if (params.get('ams') === '1' && ams.data?.length) {
      setImporting(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams, ams.data]);

  // A spool that was removed (or archived while archived ones are hidden) has nothing left to show.
  const gone = !!open && open.id !== null && !!list.data && !list.data.some((f) => f.id === open.id);
  useEffect(() => {
    if (gone) setOpen(null);
  }, [gone]);

  useEffect(() => save(SORT_KEY, sort), [sort]);
  useEffect(() => save(GROUP_KEY, grouping), [grouping]);

  if (list.loading) return <Loading />;
  const makerOf = new Map(makers.map((m) => [m.id, m]));
  const several = makers.length > 1;
  const spools = (list.data ?? []).filter((f) => makerId === null || f.makerId === makerId);
  const active = spools.filter((f) => f.active);
  const materials = ['', ...Array.from(new Set(spools.map((f) => f.material))).sort()];
  const shown = material === '' ? spools : spools.filter((f) => f.material === material);
  const collator = new Intl.Collator(locale(), { numeric: true, sensitivity: 'base' });
  const total = active.reduce((s, f) => s + Math.max(0, f.available), 0);
  const onHand = active.reduce((s, f) => s + f.onHand, 0);
  const worth = active.reduce((s, f) => s + (f.onHand / 1000) * f.costPerKg, 0);
  const used30 = active.reduce((s, f) => s + f.used30d, 0);
  const low = active.filter((f) => f.available < LOW_STOCK_G).sort((a, b) => a.available - b.available);
  const openSpool = open?.id != null ? (spools.find((f) => f.id === open.id) ?? null) : null;

  const tool = (f: Filament, which: SpoolTool) => setOpen({ id: f.id, tool: which, fromDetails: false });

  const card = (f: Filament) => {
    const pace = paceText(f);
    return (
      <SpoolCard
        key={f.id}
        filament={f}
        extra={
          isMaker ? (
            <div className="small muted">
              {/* The roll's own grams only add something when spares or reservations make "available" differ. */}
              {f.spares > 0 || f.reserved > 0
                ? t('{left} of {size} on this roll · {price}/kg', { left: grams(f.remaining), size: grams(f.spoolWeight), price: money(f.costPerKg) })
                : t('{price}/kg', { price: money(f.costPerKg) })}
              {pace && (
                <>
                  <br />
                  {pace}
                </>
              )}
            </div>
          ) : several ? (
            <div className="small muted">{t('At {maker}', { maker: makerOf.get(f.makerId)?.name ?? t('another Maker') })}</div>
          ) : undefined
        }
        actions={
          isMaker ? (
            <>
              <button className="btn btn-sm" onClick={() => tool(f, 'weigh')}>
                <IconScale /> {t('Weigh')}
              </button>
              <button className="btn btn-sm" onClick={() => tool(f, 'use')}>
                {t('Log use')}
              </button>
              <button className="btn btn-sm btn-ghost" onClick={() => tool(f, 'details')} aria-label={t('Details of {spool}', { spool: `${f.colorName} ${f.material}` })}>
                {t('Details')}
              </button>
            </>
          ) : undefined
        }
      />
    );
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Filament')}</h1>
          <p>
            {active.length ? t('{n} spools · {total} available in total.', { n: active.length, total: grams(total) }) : t('What is on the shelf right now.')}{' '}
            {!isMaker && t('Reserved means it is already promised to prints in the queue.')}
          </p>
        </div>
        {isMaker && (
          <div className="row">
            <Switch checked={showArchived} onChange={setShowArchived} label={t('Show archived')} />
            {!!ams.data?.length && (
              <button className="btn" onClick={() => setImporting(true)}>
                {t('Import from AMS')}
              </button>
            )}
            <button className="btn btn-primary" onClick={() => setOpen({ id: null, tool: 'edit', fromDetails: false })}>
              <IconPlus /> {t('Add spool')}
            </button>
          </div>
        )}
      </div>

      {isMaker && <AmsBanner candidates={ams.data} onReview={() => setImporting(true)} />}

      {isMaker && active.length > 0 && (
        <div className="kpis filament-kpis">
          <div className="card card-tight kpi">
            <div className="label">{t('On hand')}</div>
            <div className="value">{grams(onHand)}</div>
            {worth > 0 && <div className="small muted fig">{t('worth {price}', { price: money(worth) })}</div>}
          </div>
          <div className="card card-tight kpi">
            <div className="label">{t('Used in 30 days')}</div>
            <div className="value">{grams(used30)}</div>
          </div>
          <div className="card card-tight kpi">
            <div className="label">{t('Spools low or out')}</div>
            <div className={`value ${low.length ? 'stock-low-value' : ''}`}>{low.length}</div>
          </div>
        </div>
      )}

      {isMaker && <OwnPrints runs={runs.data} spools={spools} onChange={() => (runs.reload(), list.reload())} />}

      {isMaker && low.length > 0 && (
        <section className="card section-card">
          <div className="section-head">
            <h2>{t('Running low')}</h2>
          </div>
          <p className="small muted">{t('Under {grams} left, counting spare rolls and what queued prints need.', { grams: grams(LOW_STOCK_G) })}</p>
          <div className="list-rows">
            {low.map((f) => (
              <div className="spool low-row" key={f.id}>
                <Swatch hex={f.colorHex} size={26} />
                <div className="info">
                  <div className="name">{f.colorName}</div>
                  <div className="meta">
                    {f.material}
                    {f.brand && ` · ${f.brand}`}
                  </div>
                </div>
                {f.available <= 0 ? (
                  <Badge tone="failed">{t('Out')}</Badge>
                ) : (
                  <Badge tone="failed" glyph="warning">
                    <span className="fig">{grams(f.available)}</span>
                  </Badge>
                )}
                <div className="row low-actions">
                  {f.shopUrl && (
                    <a className="btn btn-sm" href={f.shopUrl} target="_blank" rel="noreferrer noopener">
                      {t('Buy more')} <IconLink />
                    </a>
                  )}
                  <button className="btn btn-sm" onClick={() => tool(f, 'roll')}>
                    {t('New roll')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {(spools.length > 0 || makerId !== null) && (
        <div className="row-between filament-toolbar">
          <div className="row" style={{ gap: 'var(--space-2)' }}>
            {materials.length > 2 &&
              materials.map((m) => (
                <button key={m} className={`chip chip-btn ${material === m ? 'on' : ''}`} onClick={() => setMaterial(m)}>
                  {m || t('All')}
                </button>
              ))}
          </div>
          <div className="row filament-view">
            {several && (
              <label className="row small muted sort-pick">
                {t('Maker')}
                <select className="btn-sm" value={makerId ?? ''} onChange={(e) => setMakerId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">{t('All')}</option>
                  {makers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="row small muted sort-pick">
              {t('Group')}
              <select className="btn-sm" value={grouping} onChange={(e) => setGrouping(e.target.value as SpoolGrouping)}>
                <option value="type-brand">{t('Type and brand')}</option>
                <option value="type">{t('Type')}</option>
                <option value="brand">{t('Brand')}</option>
                <option value="none">{t('No groups')}</option>
              </select>
            </label>
            <label className="row small muted sort-pick">
              {t('Sort')}
              <select className="btn-sm" value={sort} onChange={(e) => setSort(e.target.value as SpoolSort)}>
                <option value="material">{t('Type')}</option>
                <option value="brand">{t('Brand')}</option>
                <option value="name">{t('Colour name')}</option>
                <option value="most">{t('Most left')}</option>
                <option value="least">{t('Least left')}</option>
                <option value="used">{t('Most used')}</option>
              </select>
            </label>
          </div>
        </div>
      )}

      {spools.length === 0 ? (
        <div className="card">
          <Empty
            title={t('No filament yet')}
            action={
              isMaker ? (
                <button className="btn" onClick={() => setOpen({ id: null, tool: 'edit', fromDetails: false })}>
                  {t('Add your first spool')}
                </button>
              ) : undefined
            }
          >
            {isMaker ? t('Add each spool you have so people can pick colours and you can track what is left.') : t('No Maker has listed any filament yet.')}
          </Empty>
        </div>
      ) : (
        grouping === 'none' ? (
          <div className="grid grid-cards">{sortSpools(shown, sort, collator).map(card)}</div>
        ) : (
          groupSpools(shown, grouping, sort, collator).map((g) => (
            <section className="spool-group" key={g.key}>
              <GroupHead group={g} />
              {g.brands.length === 0 ? (
                <div className="grid grid-cards">{g.spools.map(card)}</div>
              ) : (
                g.brands.map((b) => (
                  <section className="spool-brand" key={b.key}>
                    <GroupHead group={b} inner total={g.brands.length > 1} />
                    <div className="grid grid-cards">{b.spools.map(card)}</div>
                  </section>
                ))
              )}
            </section>
          ))
        )
      )}

      {importing && ams.data && (
        <AmsImportModal
          candidates={ams.data}
          onClose={() => setImporting(false)}
          onSaved={() => {
            setImporting(false);
            ams.reload();
            list.reload();
          }}
        />
      )}

      {open && (open.id === null || openSpool) && (
        <SpoolTools
          spool={openSpool}
          tool={open.tool}
          all={spools}
          fromDetails={open.fromDetails}
          onTool={(next) => setOpen(next && open.id !== null ? { id: open.id, tool: next, fromDetails: next !== 'details' } : null)}
          onClose={() => setOpen(null)}
          onSaved={() => list.reload()}
        />
      )}
    </>
  );
}

/** "PLA, 6 spools · 4.10 kg available": a type, or a brand inside it. A type's only brand leaves out the same total. */
function GroupHead({ group: g, inner, total = true }: { group: SpoolGroup; inner?: boolean; total?: boolean }) {
  const Heading = inner ? 'h3' : 'h2';
  const n = g.spools.filter((f) => f.active).length;
  const vars = { n, total: grams(groupLeft(g)) };
  return (
    <div className="spool-group-head">
      <Heading>{g.label || t('No brand')}</Heading>
      {total && (
        <span className="small muted figs">
          {n === 0 ? t('Archived') : n === 1 ? tr('1 spool · <b>{total}</b> available', vars) : tr('{n} spools · <b>{total}</b> available', vars)}
        </span>
      )}
    </div>
  );
}
