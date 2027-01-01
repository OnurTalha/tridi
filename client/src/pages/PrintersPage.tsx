import { useState, type ChangeEvent, type FormEvent } from 'react';
import { api, errorMessage } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi, useTick } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { PrinterCard } from '../components/PrinterCard.tsx';
import { MakerPrinters } from '../components/MakerPrinters.tsx';
import { Empty, ErrorNote, Field, Loading, Modal } from '../components/ui.tsx';
import { IconAlert, IconCheck, IconPlus } from '../components/icons.tsx';
import { BED_TYPES, CURRENCY_SYMBOL, PRINTER_PRESETS } from '../../../shared/presets.ts';
import { t, tm } from '../lib/i18n.tsx';
import type { LiveState, Printer, PrinterLive, PrinterStatus, PrinterWithAvailability } from '../../../shared/types.ts';

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PrintersPage() {
  const { isMaker } = useSession();
  const toast = useToast();
  const printers = useApi<PrinterWithAvailability[]>(isMaker ? '/printers?mine=1' : '/printers', { poll: 30_000 });
  const [editing, setEditing] = useState<Printer | 'new' | null>(null);
  const [blocking, setBlocking] = useState<Printer | null>(null);
  useTick();

  async function setStatus(p: Printer, status: PrinterStatus) {
    try {
      await api(`/printers/${p.id}`, { method: 'PATCH', body: { status } });
      printers.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  if (printers.loading) return <Loading />;
  const list = printers.data ?? [];

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Printers')}</h1>
          <p>{isMaker ? t('What each of your printers is doing and when it is free next.') : t('What each printer is doing and when it is free next.')}</p>
        </div>
        {isMaker && (
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <IconPlus /> {t('Add printer')}
          </button>
        )}
      </div>

      {list.length === 0 ? (
        <div className="card">
          <Empty
            title={t('No printers yet')}
            action={
              isMaker ? (
                <button className="btn" onClick={() => setEditing('new')}>
                  {t('Add your first printer')}
                </button>
              ) : undefined
            }
          >
            {isMaker ? t('Add each printer you want to take requests for.') : t('No Maker has added a printer yet.')}
          </Empty>
        </div>
      ) : !isMaker ? (
        <MakerPrinters printers={list} heading="h2" showQueue />
      ) : (
        <div className="grid grid-cards">
          {list.map((p) => (
            <PrinterCard
              key={p.id}
              printer={p}
              mine
              showQueue
              actions={
                <>
                  <button className="btn btn-sm" onClick={() => setEditing(p)}>
                    {t('Edit')}
                  </button>
                  {!p.availability.current && (
                    <button className="btn btn-sm" onClick={() => setBlocking(p)}>
                      {p.busyUntil ? t('Change busy time') : t("I'm using it")}
                    </button>
                  )}
                  {p.status === 'maintenance' || p.status === 'offline' ? (
                    <button className="btn btn-sm" onClick={() => setStatus(p, 'idle')}>
                      {t('Back in service')}
                    </button>
                  ) : (
                    !p.availability.current && (
                      <button className="btn btn-sm btn-ghost" onClick={() => setStatus(p, 'maintenance')}>
                        {t('Maintenance')}
                      </button>
                    )
                  )}
                </>
              }
            />
          ))}
        </div>
      )}

      {editing && (
        <PrinterForm
          printer={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            printers.reload();
          }}
        />
      )}
      {blocking && (
        <BusyForm
          printer={blocking}
          onClose={() => setBlocking(null)}
          onSaved={() => {
            setBlocking(null);
            printers.reload();
          }}
        />
      )}
    </>
  );
}

/** Lets a Maker block a printer for their own (non-app) print. */
function BusyForm({ printer, onClose, onSaved }: { printer: Printer; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [hours, setHours] = useState(2);
  const [until, setUntil] = useState(toLocalInput(printer.busyUntil ?? new Date(Date.now() + 2 * 3600_000).toISOString()));

  async function save(value: string | null) {
    try {
      await api(`/printers/${printer.id}`, { method: 'PATCH', body: { busyUntil: value } });
      toast(value ? t('Printer marked as busy.') : t('Printer is free again.'));
      onSaved();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }

  return (
    <Modal
      title={t('Using {printer}', { printer: printer.name })}
      onClose={onClose}
      footer={
        <>
          {printer.busyUntil && (
            <button className="btn left" onClick={() => save(null)}>
              {t("It's free now")}
            </button>
          )}
          <button className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save(new Date(until).toISOString())} disabled={!until}>
            {t('Save')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">{t('Printing something yourself? Block the printer so the queue and “free at” times stay honest.')}</p>
        <div className="row">
          {[1, 2, 4, 8, 12].map((h) => (
            <button
              key={h}
              className={`chip chip-btn ${hours === h ? 'on' : ''}`}
              onClick={() => {
                setHours(h);
                setUntil(toLocalInput(new Date(Date.now() + h * 3600_000).toISOString()));
              }}
            >
              {t('{h}h', { h })}
            </button>
          ))}
        </div>
        <Field label={t('Busy until')}>
          <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function PrinterForm({ printer, onClose, onSaved }: { printer: Printer | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { isSiteOwner } = useSession();
  const [p, setP] = useState({
    name: printer?.name ?? '',
    model: printer?.model ?? '',
    buildX: printer?.buildX ?? 256,
    buildY: printer?.buildY ?? 256,
    buildZ: printer?.buildZ ?? 256,
    nozzle: printer?.nozzle ?? 0.4,
    maxColors: printer?.maxColors ?? 1,
    flowRate: printer?.flowRate ?? 7,
    powerWatts: printer?.powerWatts ?? 120,
    hourlyRate: printer?.hourlyRate ?? 0,
    notes: printer?.notes ?? '',
    bedType: printer?.bedType ?? 'Textured PEI Plate',
    bambuHost: printer?.connection?.host ?? '',
    bambuSerial: printer?.connection?.serial ?? '',
    accessCode: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<{ state: 'idle' | 'testing' | 'ok' | 'error'; message: string }>({ state: 'idle', message: '' });
  const set = <K extends keyof typeof p>(k: K, v: (typeof p)[K]) => setP((x) => ({ ...x, [k]: v }));
  const isBambu = /bambu/i.test(p.model);

  async function testConnection() {
    setTest({ state: 'testing', message: '' });
    try {
      const r = await api<{ ok: boolean; error?: string; live?: PrinterLive }>('/printers/test-connection', {
        body: { host: p.bambuHost, serial: p.bambuSerial, accessCode: p.accessCode, printerId: printer?.id },
      });
      if (!r.ok) return setTest({ state: 'error', message: r.error ? tm(r.error) : t('Could not connect.') });
      const trays = r.live!.trays.filter((tray) => tray.type).length;
      const words: Record<LiveState, string> = {
        idle: t('idle'),
        preparing: t('preparing'),
        printing: t('printing'),
        paused: t('paused'),
        finished: t('finished'),
        failed: t('stopped'),
        unknown: t('connecting'),
      };
      const state = words[r.live!.state];
      setTest({
        state: 'ok',
        message: trays
          ? t('Connected. The printer is {state}, with {n} filaments loaded.', { state, n: trays })
          : t('Connected. The printer is {state}.', { state }),
      });
    } catch (err) {
      setTest({ state: 'error', message: errorMessage(err) });
    }
  }

  function applyPreset(model: string) {
    const preset = PRINTER_PRESETS.find((x) => x.model === model);
    if (!preset) return set('model', model);
    setP((x) => ({ ...x, ...preset, name: x.name || preset.model.replace(/^Bambu Lab /, '') }));
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (printer) await api(`/printers/${printer.id}`, { method: 'PATCH', body: p });
      else await api('/printers', { body: p });
      toast(printer ? t('Printer updated.') : t('Printer added.'));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!printer || !confirm(t('Remove {printer}? Printers with print history are archived instead.', { printer: printer.name }))) return;
    try {
      await api(`/printers/${printer.id}`, { method: 'DELETE' });
      toast(t('Printer removed.'));
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const num = (k: keyof typeof p) => (e: ChangeEvent<HTMLInputElement>) => set(k, Number(e.target.value) as never);

  return (
    <Modal
      title={printer ? t('Edit {printer}', { printer: printer.name }) : t('Add a printer')}
      onClose={onClose}
      wide
      footer={
        <>
          {printer && (
            <button className="btn btn-danger left" type="button" onClick={remove}>
              {t('Remove')}
            </button>
          )}
          <button className="btn" type="button" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button className="btn btn-primary" onClick={() => save()} disabled={busy}>
            {printer ? t('Save') : t('Add printer')}
          </button>
        </>
      }
    >
      <form className="form-grid" onSubmit={save}>
        <Field label={t('Model')} hint={t('Picking a model fills in sensible defaults.')}>
          <select value={PRINTER_PRESETS.some((x) => x.model === p.model) ? p.model : ''} onChange={(e) => applyPreset(e.target.value)}>
            <option value="">{t('Other / custom')}</option>
            {PRINTER_PRESETS.map((x) => (
              <option key={x.model} value={x.model}>
                {x.model}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Name')} hint={t('What people will see, e.g. “Big one” or “P1S”.')}>
          <input type="text" value={p.name} onChange={(e) => set('name', e.target.value)} required />
        </Field>
        {!PRINTER_PRESETS.some((x) => x.model === p.model) && (
          <Field label={t('Model name')} className="full">
            <input type="text" value={p.model} onChange={(e) => set('model', e.target.value)} placeholder={t('e.g. Voron 2.4')} />
          </Field>
        )}
        <Field label={t('Build volume (mm)')} className="full">
          <div className="input-group">
            <input type="number" value={p.buildX} onChange={num('buildX')} aria-label={t('Width')} />
            <span className="input-suffix">×</span>
            <input type="number" value={p.buildY} onChange={num('buildY')} aria-label={t('Depth')} />
            <span className="input-suffix">×</span>
            <input type="number" value={p.buildZ} onChange={num('buildZ')} aria-label={t('Height')} />
          </div>
        </Field>
        <Field label={t('Filaments at once')} hint={t('4 with an AMS, 1 for a single spool.')}>
          <input type="number" min={1} max={32} value={p.maxColors} onChange={num('maxColors')} />
        </Field>
        <Field label={t('Nozzle (mm)')}>
          <input type="number" min={0.1} max={2} step={0.1} value={p.nozzle} onChange={num('nozzle')} />
        </Field>
        <Field label={t('Speed factor (mm³/s)')} hint={t('Average throughput for estimates. If estimates run short, lower it; if long, raise it.')}>
          <input type="number" min={0.5} max={100} step={0.5} value={p.flowRate} onChange={num('flowRate')} />
        </Field>
        <Field label={t('Average power (W)')} hint={t('For the electricity part of the price.')}>
          <input type="number" min={0} step={10} value={p.powerWatts} onChange={num('powerWatts')} />
        </Field>
        <Field label={t('Printer time ({currency}/hour)', { currency: CURRENCY_SYMBOL })} hint={t('Optional charge for wear and tear. Leave at 0 to skip.')}>
          <input type="number" min={0} step={0.1} value={p.hourlyRate} onChange={num('hourlyRate')} />
        </Field>
        <Field label={t('Notes')} hint={t('Shown when the printer is in maintenance.')}>
          <input type="text" value={p.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
        <Field label={t('Build plate')} hint={t('Used when slicing for exact numbers.')}>
          <select value={p.bedType} onChange={(e) => set('bedType', e.target.value)}>
            {BED_TYPES.map((b) => (
              <option key={b} value={b}>
                {t(b)}
              </option>
            ))}
          </select>
        </Field>

        {/* The server connects over its own network, so only the site owner's printers can be reached. */}
        {isBambu && !isSiteOwner && (
          <p className="full small muted">{t('Live status isn’t available for this printer. Start and finish its prints by hand in your queue.')}</p>
        )}
        {isBambu && isSiteOwner && (
          <div className="full stack connect-box">
            <div>
              <h3>{t('Live status (optional)')}</h3>
              <p className="small muted">
                {t(
                  "Lets the app show progress, time left and loaded AMS colours, and start or finish prints automatically. It only reads status; it never sends commands to the printer. On the printer's screen, the network settings show the IP address and access code; the serial number is in the device info (also in Bambu Studio → Device).",
                )}
              </p>
            </div>
            <div className="grid grid-3">
              <Field label={t('IP address')}>
                <input type="text" value={p.bambuHost} onChange={(e) => set('bambuHost', e.target.value.trim())} placeholder="192.168.1.50" />
              </Field>
              <Field label={t('Serial number')}>
                <input type="text" className="mono" value={p.bambuSerial} onChange={(e) => set('bambuSerial', e.target.value.trim().toUpperCase())} placeholder="03919A…" />
              </Field>
              <Field label={t('Access code')}>
                <input
                  type="password"
                  className="mono"
                  value={p.accessCode}
                  onChange={(e) => set('accessCode', e.target.value.trim())}
                  placeholder={printer?.connection?.hasAccessCode ? t('Saved (leave blank to keep)') : t('8 characters')}
                  autoComplete="off"
                />
              </Field>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={testConnection}
                disabled={test.state === 'testing' || !p.bambuHost || !p.bambuSerial || (!p.accessCode && !printer?.connection?.hasAccessCode)}
              >
                {test.state === 'testing' ? <span className="spinner" /> : t('Test connection')}
              </button>
              {test.state === 'ok' && (
                <span className="small test-result is-ok">
                  <IconCheck /> {test.message}
                </span>
              )}
              {test.state === 'error' && (
                <span className="small test-result is-error">
                  <IconAlert /> {test.message}
                </span>
              )}
              {printer?.connection && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={async () => {
                    await api(`/printers/${printer.id}`, { method: 'PATCH', body: { clearConnection: true } });
                    toast(t('Live status turned off.'));
                    onSaved();
                  }}
                >
                  {t('Disconnect')}
                </button>
              )}
            </div>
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
