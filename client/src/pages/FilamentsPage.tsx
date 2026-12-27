import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { grams, money } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { SpoolCard, paceText } from '../components/SpoolCard.tsx';
import { SpoolTools, type SpoolTool } from '../components/SpoolDialogs.tsx';
import { OwnPrints, useOwnPrints } from '../components/OwnPrints.tsx';
import { AmsBanner, AmsImportModal, useAmsCandidates } from '../components/AmsImport.tsx';
import { Badge, Empty, Loading, Swatch, Switch } from '../components/ui.tsx';
import { IconLink, IconPlus, IconScale } from '../components/icons.tsx';
import { LOW_STOCK_G } from '../../../shared/presets.ts';
import type { Filament } from '../../../shared/types.ts';

type Sort = 'material' | 'least' | 'used' | 'name';
const SORT_KEY = 'tridi.filamentSort';
const isSort = (v: unknown): v is Sort => v === 'material' || v === 'least' || v === 'used' || v === 'name';

function savedSort(): Sort {
  try {
    const v = localStorage.getItem(SORT_KEY);
    if (isSort(v)) return v;
  } catch {
    /* storage blocked */
  }
  return 'material';
}

const SORTS: Record<Sort, (a: Filament, b: Filament) => number> = {
  material: (a, b) => a.material.localeCompare(b.material) || a.colorName.localeCompare(b.colorName),
  least: (a, b) => a.available - b.available,
  used: (a, b) => b.used30d - a.used30d || (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''),
  name: (a, b) => a.colorName.localeCompare(b.colorName),
};

interface Open {
  id: number | null;
  tool: SpoolTool;
  fromDetails: boolean;
}

export function FilamentsPage() {
  const { isAdmin } = useSession();
  const [showArchived, setShowArchived] = useState(false);
  const list = useApi<Filament[]>(isAdmin && showArchived ? '/filaments?all=1' : '/filaments');
  const [material, setMaterial] = useState<string>('');
  const [sort, setSortState] = useState<Sort>(savedSort);
  const [open, setOpen] = useState<Open | null>(null);
  const ams = useAmsCandidates(isAdmin);
  const runs = useOwnPrints(isAdmin);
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

  const setSort = (s: Sort) => {
    setSortState(s);
    try {
      localStorage.setItem(SORT_KEY, s);
    } catch {
      /* storage blocked */
    }
  };

  if (list.loading) return <Loading />;
  const spools = list.data ?? [];
  const active = spools.filter((f) => f.active);
  const materials = ['', ...Array.from(new Set(spools.map((f) => f.material))).sort()];
  const shown = (material === '' ? spools : spools.filter((f) => f.material === material)).slice().sort(SORTS[sort]);
  const total = active.reduce((s, f) => s + Math.max(0, f.available), 0);
  const onHand = active.reduce((s, f) => s + f.onHand, 0);
  const worth = active.reduce((s, f) => s + (f.onHand / 1000) * f.costPerKg, 0);
  const used30 = active.reduce((s, f) => s + f.used30d, 0);
  const low = active.filter((f) => f.available < LOW_STOCK_G).sort(SORTS.least);
  const openSpool = open?.id != null ? (spools.find((f) => f.id === open.id) ?? null) : null;

  const tool = (f: Filament, which: SpoolTool) => setOpen({ id: f.id, tool: which, fromDetails: false });

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Filament')}</h1>
          <p>
            {active.length ? t('{n} spools · {total} available in total.', { n: active.length, total: grams(total) }) : t('What is on the shelf right now.')}{' '}
            {!isAdmin && t('Reserved means it is already promised to prints in the queue.')}
          </p>
        </div>
        {isAdmin && (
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

      {isAdmin && <AmsBanner candidates={ams.data} onReview={() => setImporting(true)} />}

      {isAdmin && active.length > 0 && (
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

      {isAdmin && <OwnPrints runs={runs.data} spools={spools} onChange={() => (runs.reload(), list.reload())} />}

      {isAdmin && low.length > 0 && (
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

      {spools.length > 0 && (
        <div className="row-between filament-toolbar">
          <div className="row" style={{ gap: 'var(--space-2)' }}>
            {materials.length > 2 &&
              materials.map((m) => (
                <button key={m} className={`chip chip-btn ${material === m ? 'on' : ''}`} onClick={() => setMaterial(m)}>
                  {m || t('All')}
                </button>
              ))}
          </div>
          <label className="row small muted sort-pick">
            {t('Sort')}
            <select className="btn-sm" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="material">{t('Material')}</option>
              <option value="least">{t('Least left')}</option>
              <option value="used">{t('Most used')}</option>
              <option value="name">{t('Colour name')}</option>
            </select>
          </label>
        </div>
      )}

      {spools.length === 0 ? (
        <div className="card">
          <Empty
            title={t('No filament yet')}
            action={
              isAdmin ? (
                <button className="btn" onClick={() => setOpen({ id: null, tool: 'edit', fromDetails: false })}>
                  {t('Add your first spool')}
                </button>
              ) : undefined
            }
          >
            {isAdmin ? t('Add each spool you have so people can pick colours and you can track what is left.') : t('The owner has not listed any filament yet.')}
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cards">
          {shown.map((f) => {
            const pace = paceText(f);
            return (
              <SpoolCard
                key={f.id}
                filament={f}
                extra={
                  isAdmin ? (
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
                  ) : undefined
                }
                actions={
                  isAdmin ? (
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
          })}
        </div>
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
