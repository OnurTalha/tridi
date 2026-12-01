import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { grams, money } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { SpoolCard } from '../components/SpoolCard.tsx';
import { AmsBanner, AmsImportModal, useAmsCandidates } from '../components/AmsImport.tsx';
import { Empty, ErrorNote, Field, Loading, Modal, Switch } from '../components/ui.tsx';
import { IconPlus } from '../components/icons.tsx';
import { CURRENCY_SYMBOL, MATERIAL_PRESETS } from '../../../shared/presets.ts';
import type { Filament } from '../../../shared/types.ts';

export function FilamentsPage() {
  const { isAdmin } = useSession();
  const [showArchived, setShowArchived] = useState(false);
  const list = useApi<Filament[]>(isAdmin && showArchived ? '/filaments?all=1' : '/filaments');
  const [material, setMaterial] = useState<string>('');
  const [editing, setEditing] = useState<Filament | 'new' | null>(null);
  const ams = useAmsCandidates(isAdmin);
  const [importing, setImporting] = useState(false);
  const [params, setParams] = useSearchParams();

  // Home links here with ?ams=1 to open the AMS review straight away.
  useEffect(() => {
    if (params.get('ams') === '1' && ams.data?.length) {
      setImporting(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams, ams.data]);

  if (list.loading) return <Loading />;
  const spools = list.data ?? [];
  const materials = ['', ...Array.from(new Set(spools.map((f) => f.material))).sort()];
  const shown = material === '' ? spools : spools.filter((f) => f.material === material);
  const total = spools.filter((f) => f.active).reduce((s, f) => s + Math.max(0, f.available), 0);

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Filament')}</h1>
          <p>
            {spools.length
              ? t('{n} spools · {total} available in total.', { n: spools.filter((f) => f.active).length, total: grams(total) })
              : t('What is on the shelf right now.')}{' '}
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
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              <IconPlus /> {t('Add spool')}
            </button>
          </div>
        )}
      </div>

      {isAdmin && <AmsBanner candidates={ams.data} onReview={() => setImporting(true)} />}

      {materials.length > 2 && (
        <div className="row" style={{ marginBottom: 'var(--space-5)', gap: 'var(--space-2)' }}>
          {materials.map((m) => (
            <button key={m} className={`chip chip-btn ${material === m ? 'on' : ''}`} onClick={() => setMaterial(m)}>
              {m || t('All')}
            </button>
          ))}
        </div>
      )}

      {spools.length === 0 ? (
        <div className="card">
          <Empty
            title={t('No filament yet')}
            action={
              isAdmin ? (
                <button className="btn" onClick={() => setEditing('new')}>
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
          {shown.map((f) => (
            <SpoolCard
              key={f.id}
              filament={f}
              extra={
                isAdmin ? (
                  <div className="small muted">
                    {t('{left} of {size} left · {price}/kg', { left: grams(f.remaining), size: grams(f.spoolWeight), price: money(f.costPerKg) })}
                  </div>
                ) : undefined
              }
              actions={
                isAdmin ? (
                  <button className="btn btn-sm" onClick={() => setEditing(f)}>
                    {t('Edit')}
                  </button>
                ) : undefined
              }
            />
          ))}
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

      {editing && (
        <FilamentForm
          filament={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
    </>
  );
}

function FilamentForm({ filament, onClose, onSaved }: { filament: Filament | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    material: filament?.material ?? 'PLA',
    brand: filament?.brand ?? '',
    colorName: filament?.colorName ?? '',
    colorHex: filament?.colorHex ?? '#E8590C',
    spoolWeight: filament?.spoolWeight ?? 1000,
    remaining: filament?.remaining ?? 1000,
    costPerKg: filament?.costPerKg ?? 20,
    density: filament?.density ?? 1.24,
    diameter: filament?.diameter ?? 1.75,
    notes: filament?.notes ?? '',
    active: filament?.active ?? true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const presetNames = MATERIAL_PRESETS.map((m) => m.name);

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (filament) await api(`/filaments/${filament.id}`, { method: 'PATCH', body: f });
      else await api('/filaments', { body: f });
      toast(filament ? t('Spool updated.') : t('Spool added.'));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!filament || !confirm(t('Remove {spool}? Spools used by past prints are archived instead of deleted.', { spool: `${filament.colorName} ${filament.material}` })))
      return;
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
        <Field label={t('Left on the spool')} hint={t('Updated automatically when prints finish.')}>
          <div className="input-group">
            <input type="number" min={0} step={10} value={f.remaining} onChange={(e) => set('remaining', Number(e.target.value))} />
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
        <Field label={t('Notes')} className="full">
          <input type="text" value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder={t('e.g. in AMS slot 2, dry before use')} />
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
