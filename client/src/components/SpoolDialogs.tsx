// The owner's tools for one spool: its details and history, weighing it, logging filament used
// outside the app, starting a new roll, and the add / edit form. Every change lands in the history.
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { clock, grams, money } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import { ErrorNote, Field, Loading, Meter, Modal, Notice, Switch } from './ui.tsx';
import { paceText, sparesText, stockTone } from './SpoolCard.tsx';
import { IconHistory, IconScale } from './icons.tsx';
import { CURRENCY_SYMBOL, MATERIAL_PRESETS } from '../../../shared/presets.ts';
import type { Filament, SpoolLogEntry, SpoolLogKind } from '../../../shared/types.ts';

export type SpoolTool = 'details' | 'weigh' | 'use' | 'roll' | 'edit';

const spoolName = (f: Filament) => `${f.colorName} ${f.material}`;

/** Parses a number typed in either language ("12,5" or "12.5"); NaN when empty or invalid. */
const parse = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));

function SpoolHead({ f }: { f: Filament }) {
  return (
    <div className="spool">
      <span className="spool-big" style={{ background: f.colorHex }} />
      <div className="info">
        <div className="name">{f.colorName}</div>
        <div className="meta">
          {f.material}
          {f.brand && ` · ${f.brand}`}
        </div>
      </div>
    </div>
  );
}

/** Saves with one API call, shows the error in the dialog, and toasts on success. */
function useSave(onSaved: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (call: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await call();
      toast(done);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

// ---------- details and history ----------

const KIND_LABEL: Record<SpoolLogKind, () => string> = {
  added: () => t('Added'),
  print: () => t('Request'),
  own: () => t('Own print'),
  weighed: () => t('Weighed'),
  corrected: () => t('Changed by hand'),
  new_roll: () => t('New roll'),
};

/** "−23.4 g", "+1.00 kg". */
const signed = (g: number) => `${g < 0 ? '−' : '+'}${grams(Math.abs(g))}`;

function LogRow({ e }: { e: SpoolLogEntry }) {
  // System notes are English sentences from the server; the owner's own notes are shown as typed.
  const detail =
    e.kind === 'print'
      ? [`PD${e.jobId ?? ''}`, e.jobTitle].filter((s) => s && s !== 'PD').join(' · ')
      : e.kind === 'own'
        ? e.note
        : e.kind === 'weighed' || e.kind === 'new_roll'
          ? tm(e.note)
          : '';
  return (
    <div className="log-row">
      <div className="log-what">
        <b>{KIND_LABEL[e.kind]?.() ?? e.kind}</b>
        {detail && <span className="muted"> · {detail}</span>}
        <div className="small muted">{clock(e.at)}</div>
      </div>
      <span className={`fig log-delta ${e.delta < 0 ? '' : 'plus'}`}>{e.delta === 0 ? '±0 g' : signed(e.delta)}</span>
      <span className="fig small muted log-left">{e.remaining === null ? '—' : t('{grams} left', { grams: grams(e.remaining) })}</span>
    </div>
  );
}

export function SpoolDetails({ filament: f, onClose, onTool }: { filament: Filament; onClose: () => void; onTool: (tool: SpoolTool) => void }) {
  const log = useApi<SpoolLogEntry[]>(`/filaments/${f.id}/log`);
  const tone = stockTone(f);
  const pace = paceText(f);
  return (
    <Modal title={spoolName(f)} onClose={onClose} wide>
      <div className="stack-lg">
        <div className="stack">
          <SpoolHead f={f} />
          <Meter value={f.remaining} max={f.spoolWeight} tone={tone === 'success' ? 'neutral' : 'failed'} />
          <div className="stats spool-stats">
            <div className="stat">
              <div className="label">{t('On this roll')}</div>
              <div className={`value ${tone === 'success' ? '' : 'stock-low-value'}`}>{grams(f.remaining)}</div>
              <div className="sub">{t('of {size}', { size: grams(f.spoolWeight) })}</div>
            </div>
            <div className="stat">
              <div className="label">{t('Available')}</div>
              <div className="value">{grams(Math.max(0, f.available))}</div>
              <div className="sub">
                {[f.spares > 0 && t('+ {spares} on the shelf', { spares: sparesText(f.spares) }), f.reserved > 0 && t('{grams} reserved', { grams: grams(f.reserved) })].filter(Boolean).join(' · ') ||
                  t('No spare rolls')}
              </div>
            </div>
            <div className="stat">
              <div className="label">{t('Used in 30 days')}</div>
              <div className="value">{grams(f.used30d)}</div>
              <div className="sub">{pace ?? (f.lastUsedAt ? t('Last used {when}', { when: clock(f.lastUsedAt) }) : t('Not used yet'))}</div>
            </div>
          </div>
          <div className="row">
            <button className="btn btn-sm" onClick={() => onTool('weigh')}>
              <IconScale /> {t('Weigh')}
            </button>
            <button className="btn btn-sm" onClick={() => onTool('use')}>
              {t('Log use')}
            </button>
            <button className="btn btn-sm" onClick={() => onTool('roll')}>
              {t('New roll')}
            </button>
            <button className="btn btn-sm" onClick={() => onTool('edit')}>
              {t('Edit')}
            </button>
            {f.shopUrl && (
              <a className="btn btn-sm btn-ghost" href={f.shopUrl} target="_blank" rel="noreferrer noopener">
                {t('Buy more')}
              </a>
            )}
          </div>
          <div className="small muted">
            {[
              f.costPerKg > 0 && t('{price}/kg', { price: money(f.costPerKg) }),
              f.emptyWeight !== null && t('Empty spool {grams}', { grams: grams(f.emptyWeight) }),
              f.notes,
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <section>
          <div className="section-head">
            <h3>
              <IconHistory /> {t('History')}
            </h3>
          </div>
          {log.loading ? (
            <Loading />
          ) : log.error ? (
            <ErrorNote>{log.error}</ErrorNote>
          ) : !log.data?.length ? (
            <p className="small muted">{t('Nothing yet. Prints, weighing and changes show up here.')}</p>
          ) : (
            <div className="log-list">
              {log.data.map((e) => (
                <LogRow key={e.id} e={e} />
              ))}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}

// ---------- weigh ----------

/** The empty spool's weight from another spool of the same brand, to start from. */
function sameBrandEmpty(f: Filament, all: Filament[]): number | null {
  if (!f.brand) return null;
  const other = all.find((x) => x.id !== f.id && x.emptyWeight !== null && x.brand.toLowerCase() === f.brand.toLowerCase());
  return other?.emptyWeight ?? null;
}

export function WeighDialog({ filament: f, all, onClose, onSaved }: { filament: Filament; all: Filament[]; onClose: () => void; onSaved: () => void }) {
  const borrowed = f.emptyWeight === null ? sameBrandEmpty(f, all) : null;
  const [gross, setGross] = useState('');
  const [empty, setEmpty] = useState(String(f.emptyWeight ?? borrowed ?? ''));
  const { busy, error, setError, run } = useSave(onSaved);
  const g = parse(gross);
  const e = parse(empty);
  const net = Number.isFinite(g) && Number.isFinite(e) ? g - e : null;

  function save(ev?: FormEvent) {
    ev?.preventDefault();
    if (!Number.isFinite(g)) return setError(t('Enter what the scale shows, e.g. 734.'));
    if (!Number.isFinite(e)) return setError(t("Enter the empty spool's weight, e.g. 250."));
    run(() => api(`/filaments/${f.id}/weigh`, { body: { gross: g, emptyWeight: e } }), t('Saved: {grams} left.', { grams: grams(Math.max(0, g - e)) }));
  }

  return (
    <Modal
      title={t('Weigh {spool}', { spool: spoolName(f) })}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save()} disabled={busy}>
            {t('Save')}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={save}>
        <p className="muted">{t('Put the spool on a kitchen scale, filament and all. The empty spool is taken off to get the filament left.')}</p>
        <div className="form-grid">
          <Field label={t('On the scale')}>
            <div className="input-group">
              <input type="text" inputMode="decimal" autoFocus value={gross} onChange={(ev) => setGross(ev.target.value)} placeholder="734" />
              <span className="input-suffix">g</span>
            </div>
          </Field>
          <Field
            label={t('Empty spool')}
            hint={
              f.emptyWeight !== null
                ? t('Saved for this spool.')
                : borrowed !== null
                  ? t('From your other {brand} spool.', { brand: f.brand })
                  : t('Weigh an empty spool of this brand once, or look it up on the maker’s site. It’s saved for next time.')
            }
          >
            <div className="input-group">
              <input type="text" inputMode="decimal" value={empty} onChange={(ev) => setEmpty(ev.target.value)} placeholder="250" />
              <span className="input-suffix">g</span>
            </div>
          </Field>
        </div>
        {net !== null && (
          <p className="figs">
            {net < 0
              ? t("That's less than the empty spool weighs. Check both numbers.")
              : tr('That leaves {left} of filament. It was {before}.', { left: <b>{grams(net)}</b>, before: <b>{grams(f.remaining)}</b> })}
          </p>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- log use ----------

export function UseDialog({ filament: f, onClose, onSaved }: { filament: Filament; onClose: () => void; onSaved: () => void }) {
  const [used, setUsed] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, setError, run } = useSave(onSaved);
  const g = parse(used);

  function save(ev?: FormEvent) {
    ev?.preventDefault();
    if (!Number.isFinite(g) || g <= 0) return setError(t('Enter the grams used, e.g. 24.'));
    run(() => api(`/filaments/${f.id}/use`, { body: { grams: g, note } }), t('{grams} taken off {spool}.', { grams: grams(g), spool: spoolName(f) }));
  }

  return (
    <Modal
      title={t('Log filament used')}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save()} disabled={busy}>
            {t('Deduct')}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={save}>
        <SpoolHead f={f} />
        <div className="form-grid">
          <Field label={t('Grams used')} hint={t('Bambu Studio shows it after slicing; MakerWorld lists it for each plate.')}>
            <div className="input-group">
              <input type="text" inputMode="decimal" autoFocus value={used} onChange={(e) => setUsed(e.target.value)} placeholder="24" />
              <span className="input-suffix">g</span>
            </div>
          </Field>
          <Field label={t('What for')}>
            <input type="text" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t('e.g. Phone stand')} />
          </Field>
        </div>
        {Number.isFinite(g) && g > 0 && <p className="figs">{tr('That leaves {left} on the roll.', { left: <b>{grams(Math.max(0, f.remaining - g))}</b> })}</p>}
        <Notice tone="info" small>
          {t('Requests take their own filament off when they’re marked done, so there’s no need to log them here.')}
        </Notice>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- new roll ----------

export function NewRollDialog({ filament: f, onClose, onSaved }: { filament: Filament; onClose: () => void; onSaved: () => void }) {
  const [fromSpare, setFromSpare] = useState(f.spares > 0);
  const [price, setPrice] = useState(String(f.costPerKg));
  const { busy, error, setError, run } = useSave(onSaved);

  function save(ev?: FormEvent) {
    ev?.preventDefault();
    const p = parse(price);
    if (!Number.isFinite(p) || p < 0) return setError(t('Enter the price per kg, e.g. 650.'));
    run(() => api(`/filaments/${f.id}/new-roll`, { body: { fromSpare, costPerKg: p } }), t('New roll started: {grams} left.', { grams: grams(f.spoolWeight) }));
  }

  return (
    <Modal
      title={t('New roll of {spool}', { spool: spoolName(f) })}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save()} disabled={busy}>
            {t('Start new roll')}
          </button>
        </>
      }
    >
      <form className="stack" onSubmit={save}>
        <p className="figs">
          {tr('The roll goes back to a full {size}. The old roll had {left} left; the history keeps it.', {
            size: <b>{grams(f.spoolWeight)}</b>,
            left: <b>{grams(f.remaining)}</b>,
          })}
        </p>
        {f.spares > 0 && <Switch checked={fromSpare} onChange={setFromSpare} label={t('It’s one of my spare rolls ({spares})', { spares: sparesText(f.spares) })} />}
        <Field label={t('Price per kg')} hint={t('For the new roll. Only you can see it.')}>
          <div className="input-group">
            <input type="text" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
            <span className="input-suffix">{CURRENCY_SYMBOL}</span>
          </div>
        </Field>
        {error && <ErrorNote>{error}</ErrorNote>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// ---------- add / edit ----------

export function FilamentForm({ filament, all, onClose, onSaved }: { filament: Filament | null; all: Filament[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    material: filament?.material ?? 'PLA',
    brand: filament?.brand ?? '',
    colorName: filament?.colorName ?? '',
    colorHex: filament?.colorHex ?? '#E8590C',
    spoolWeight: filament?.spoolWeight ?? 1000,
    remaining: filament?.remaining ?? 1000,
    spares: filament?.spares ?? 0,
    emptyWeight: filament?.emptyWeight === null || filament?.emptyWeight === undefined ? '' : String(filament.emptyWeight),
    costPerKg: filament?.costPerKg ?? 20,
    density: filament?.density ?? 1.24,
    diameter: filament?.diameter ?? 1.75,
    notes: filament?.notes ?? '',
    shopUrl: filament?.shopUrl ?? '',
    active: filament?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const presetNames = MATERIAL_PRESETS.map((m) => m.name);
  const brandEmpty = !filament && f.brand ? all.find((x) => x.emptyWeight !== null && x.brand.toLowerCase() === f.brand.trim().toLowerCase())?.emptyWeight ?? undefined : undefined;

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    const empty = parse(f.emptyWeight);
    const body = { ...f, emptyWeight: Number.isFinite(empty) ? empty : brandEmpty !== undefined && f.emptyWeight === '' ? brandEmpty : null };
    try {
      if (filament) await api(`/filaments/${filament.id}`, { method: 'PATCH', body });
      else await api('/filaments', { body });
      toast(filament ? t('Spool updated.') : t('Spool added.'));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!filament || !confirm(t('Remove {spool}? Spools used by past prints are archived instead of deleted.', { spool: spoolName(filament) }))) return;
    try {
      await api(`/filaments/${filament.id}`, { method: 'DELETE' });
      toast(t('Spool removed.'));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Modal
      title={filament ? t('Edit spool') : t('Add a spool')}
      onClose={onClose}
      footer={
        <>
          {filament && (
            <button className="btn btn-danger left" onClick={remove} type="button">
              {t('Remove')}
            </button>
          )}
          <button className="btn" onClick={onClose} type="button">
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save()} disabled={busy}>
            {filament ? t('Save') : t('Add spool')}
          </button>
        </>
      }
    >
      <form className="form-grid" onSubmit={save}>
        <Field label={t('Material')}>
          <select
            value={presetNames.includes(f.material) ? f.material : '__custom'}
            onChange={(e) => {
              const preset = MATERIAL_PRESETS.find((m) => m.name === e.target.value);
              if (preset) setF((x) => ({ ...x, material: preset.name, density: preset.density }));
              else set('material', '');
            }}
          >
            {MATERIAL_PRESETS.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name}
              </option>
            ))}
            <option value="__custom">{t('Other…')}</option>
          </select>
        </Field>
        {!presetNames.includes(f.material) ? (
          <Field label={t('Material name')}>
            <input type="text" value={f.material} onChange={(e) => set('material', e.target.value)} placeholder={t('e.g. PLA Galaxy')} required />
          </Field>
        ) : (
          <Field label={t('Brand')}>
            <input type="text" value={f.brand} onChange={(e) => set('brand', e.target.value)} placeholder={t('e.g. Bambu, Polymaker')} />
          </Field>
        )}
        <Field label={t('Colour name')}>
          <input type="text" value={f.colorName} onChange={(e) => set('colorName', e.target.value)} placeholder={t('e.g. Jade White')} required />
        </Field>
        <Field label={t('Colour')}>
          <div className="input-group">
            <input type="color" value={f.colorHex} onChange={(e) => set('colorHex', e.target.value.toUpperCase())} />
            <input type="text" className="mono" value={f.colorHex} onChange={(e) => set('colorHex', e.target.value)} maxLength={7} />
          </div>
        </Field>
        <Field label={t('Spool size')} hint={t('Filament weight when new.')}>
          <div className="input-group">
            <input type="number" min={1} step={50} value={f.spoolWeight} onChange={(e) => set('spoolWeight', Number(e.target.value))} />
            <span className="input-suffix">g</span>
          </div>
        </Field>
        <Field label={t('Left on the spool')} hint={filament ? t('Prints take their filament off by themselves. A change here is kept in the history.') : t('Weigh it later to get it exact.')}>
          <div className="input-group">
            <input type="number" min={0} step={10} value={f.remaining} onChange={(e) => set('remaining', Number(e.target.value))} />
            <span className="input-suffix">g</span>
          </div>
        </Field>
        <Field label={t('Spare rolls')} hint={t('Sealed rolls of the same filament on the shelf.')}>
          <input type="number" min={0} step={1} value={f.spares} onChange={(e) => set('spares', Math.max(0, Math.round(Number(e.target.value))))} />
        </Field>
        <Field
          label={t('Empty spool')}
          hint={brandEmpty !== undefined && f.emptyWeight === '' ? t('{grams} from your other {brand} spool.', { grams: grams(brandEmpty), brand: f.brand.trim() }) : t('What the spool weighs without filament, for weighing. Optional.')}
        >
          <div className="input-group">
            <input type="text" inputMode="decimal" value={f.emptyWeight} onChange={(e) => set('emptyWeight', e.target.value)} placeholder={brandEmpty !== undefined ? String(brandEmpty) : ''} />
            <span className="input-suffix">g</span>
          </div>
        </Field>
        <Field label={t('Price per kg')} hint={t('Used to price prints. Only you can see it.')}>
          <div className="input-group">
            <input type="number" min={0} step={0.5} value={f.costPerKg} onChange={(e) => set('costPerKg', Number(e.target.value))} />
            <span className="input-suffix">{CURRENCY_SYMBOL}</span>
          </div>
        </Field>
        <Field label={t('Density')} hint={t('g/cm³ (set from the material).')}>
          <input type="number" min={0.5} max={3} step={0.01} value={f.density} onChange={(e) => set('density', Number(e.target.value))} />
        </Field>
        <Field label={t('Where to buy')} hint={t('A link to the shop, for when it runs low. Only you can see it.')} className="full">
          <input type="url" value={f.shopUrl} onChange={(e) => set('shopUrl', e.target.value)} placeholder="https://" />
        </Field>
        <Field label={t('Notes')} className="full">
          <input type="text" value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder={t('e.g. dry before use')} />
        </Field>
        {filament && !filament.active && (
          <div className="full">
            <Switch checked={f.active} onChange={(v) => set('active', v)} label={t('Available for new prints')} />
          </div>
        )}
        {error && (
          <div className="full">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Opens the right dialog for a spool; dialogs opened from the details go back to it when closed. */
export function SpoolTools({
  spool,
  tool,
  all,
  fromDetails,
  onTool,
  onClose,
  onSaved,
}: {
  spool: Filament | null;
  tool: SpoolTool;
  all: Filament[];
  fromDetails: boolean;
  onTool: (tool: SpoolTool | null) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const back = () => (fromDetails && spool ? onTool('details') : onClose());
  const saved = () => {
    onSaved();
    back();
  };
  if (!spool) return tool === 'edit' ? <FilamentForm filament={null} all={all} onClose={onClose} onSaved={() => (onSaved(), onClose())} /> : null;
  switch (tool) {
    case 'details':
      return <SpoolDetails filament={spool} onClose={onClose} onTool={onTool} />;
    case 'weigh':
      return <WeighDialog filament={spool} all={all} onClose={back} onSaved={saved} />;
    case 'use':
      return <UseDialog filament={spool} onClose={back} onSaved={saved} />;
    case 'roll':
      return <NewRollDialog filament={spool} onClose={back} onSaved={saved} />;
    case 'edit':
      // After a removal the page finds no spool to go back to and closes.
      return <FilamentForm filament={spool} all={all} onClose={back} onSaved={saved} />;
  }
}

