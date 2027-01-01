import type { ReactNode } from 'react';
import { Badge, LayerProgress, Notice, Swatch, type Tone } from './ui.tsx';
import { PRINTER_STATUS, clock, personName, relative } from '../lib/format.ts';
import { pct, t, tm, tr } from '../lib/i18n.tsx';
import type { LiveState, PagePrinter, PrinterWithAvailability } from '../../../shared/types.ts';

const LIVE_LABEL: Record<LiveState, { readonly label: string; tone: Tone }> = {
  idle: { get label() { return t('Idle'); }, tone: 'done' },
  preparing: { get label() { return t('Preparing'); }, tone: 'printing' },
  printing: { get label() { return t('Printing'); }, tone: 'printing' },
  paused: { get label() { return t('Paused'); }, tone: 'paused' },
  finished: { get label() { return t('Finished'); }, tone: 'done' },
  failed: { get label() { return t('Stopped'); }, tone: 'failed' },
  unknown: { get label() { return t('Connecting…'); }, tone: 'neutral' },
};

/** One-line availability summary, e.g. for the printer picker. */
export function availabilityText(p: Pick<PagePrinter, 'status' | 'availability'>): string {
  const a = p.availability;
  if (!a.available) return t('{status}: not taking prints right now', { status: PRINTER_STATUS[p.status].label });
  if (a.freeNow) return t('Free now');
  return t('Next free slot {time} ({rel})', { time: clock(a.nextFreeAt), rel: relative(a.nextFreeAt) });
}

function statusBadge(p: PrinterWithAvailability): { label: string; tone: Tone } {
  const a = p.availability;
  if (!a.available) return PRINTER_STATUS[p.status];
  if (a.live?.connected && a.live.state !== 'unknown' && (a.live.state !== 'idle' || a.freeNow)) {
    if (a.live.state === 'finished' || a.live.state === 'failed') return a.freeNow ? { label: t('Free'), tone: 'done' } : LIVE_LABEL[a.live.state];
    return LIVE_LABEL[a.live.state];
  }
  if (a.current) return PRINTER_STATUS.printing;
  if (a.external) return { label: t('Busy'), tone: 'printing' };
  if (a.busyUntil) return { label: t('Busy'), tone: 'queued' };
  if (a.freeNow) return { label: t('Free'), tone: 'done' };
  return { label: t('Queued'), tone: 'queued' };
}

/** Short slot name as Bambu Studio shows it: 1–4 for one AMS, A1/B2… for several, Ext for the external spool. */
function slotTag(id: number, multiAms: boolean): string {
  if (id === 254 || id === 255) return t('Ext');
  return multiAms ? `${String.fromCharCode(65 + Math.floor(id / 4))}${(id % 4) + 1}` : String((id % 4) + 1);
}

export function PrinterCard({
  printer: p,
  showQueue,
  actions,
  mine,
}: {
  printer: PrinterWithAvailability;
  showQueue?: boolean;
  actions?: ReactNode;
  /** The viewer is its Maker. */
  mine?: boolean;
}) {
  const a = p.availability;
  const live = a.live;
  const multiAms = !!live?.trays.some((tray) => tray.id >= 4 && tray.id < 254);
  const st = statusBadge(p);
  const liveBusy = live?.connected && (live.state === 'printing' || live.state === 'preparing' || live.state === 'paused');
  const layer =
    liveBusy && live.state !== 'preparing' && live.totalLayers ? t('Layer {layer} of {total}', { layer: live.layer ?? 0, total: live.totalLayers }) : null;
  /** Heating, temperatures and (when there's no progress bar to show it) the layer. */
  const details = (withLayer: boolean) => {
    if (!liveBusy || !(live.layer || live.nozzleTemp)) return null;
    const parts = [
      live.state === 'preparing' ? t('Heating and calibrating') : withLayer ? layer : null,
      live.nozzleTemp ? t('nozzle {temp}°C', { temp: Math.round(live.nozzleTemp) }) : null,
      live.bedTemp ? t('bed {temp}°C', { temp: Math.round(live.bedTemp) }) : null,
    ].filter(Boolean);
    return parts.length ? <div className="small muted">{parts.join(' · ')}</div> : null;
  };

  return (
    <div className="card printer-card">
      <div className="head">
        <div>
          <h3>{p.name}</h3>
          <div className="model">
            {p.model}
            {live && (
              <span
                className={`live-dot ${live.connected ? 'on' : 'off'}`}
                title={live.connected ? t('Live status from the printer') : live.error ? tm(live.error) : t('Not connected')}
              >
                {live.connected ? t('Live') : t('Offline')}
              </span>
            )}
          </div>
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>

      {mine && live && !live.connected && live.error && <Notice small>{tm(live.error)}</Notice>}

      <div className="printer-state">
        {!a.available ? (
          <>
            <div className="big">{t('Not taking prints right now')}</div>
            {p.notes && <div className="small muted">{p.notes}</div>}
            {a.queue.length > 0 && <div className="small muted">{t('{n} waiting for it to come back', { n: a.queue.length })}</div>}
          </>
        ) : a.current ? (
          <>
            <span className="big">{a.current.title ?? t('Busy with another print')}</span>
            <LayerProgress value={a.current.progress} detail={layer} />
            <div className="small muted figs">
              {a.current.userName !== null
                ? tr('For {name} · done around <b>{time}</b> ({rel})', { name: personName(a.current.userName), time: clock(a.current.endAt), rel: relative(a.current.endAt) })
                : tr('Done around <b>{time}</b> ({rel})', { time: clock(a.current.endAt), rel: relative(a.current.endAt) })}
            </div>
            {details(false)}
          </>
        ) : a.external ? (
          <>
            <span className="big">{a.external.title ?? t('Busy with another print')}</span>
            {a.external.progress !== null && <LayerProgress value={a.external.progress} detail={layer} />}
            <div className="small muted figs">
              {tr('Done around <b>{time}</b> ({rel})', { time: clock(a.external.endAt), rel: relative(a.external.endAt) })}
            </div>
            {details(a.external.progress === null)}
          </>
        ) : a.busyUntil ? (
          <>
            <div className="big">{t('Busy until {time}', { time: clock(a.busyUntil) })}</div>
            <div className="small muted">{mine ? t('You’re using it ({rel})', { rel: relative(a.busyUntil) }) : t('{maker} is using it ({rel})', { maker: p.maker.name, rel: relative(a.busyUntil) })}</div>
          </>
        ) : a.freeNow ? (
          <>
            <div className="big">{t('Ready for your print')}</div>
            <div className="small muted">{t('Nothing printing or waiting.')}</div>
          </>
        ) : (
          <>
            <div className="big">{t('Next print is ready to go')}</div>
            <div className="small muted">{mine ? t('Start it in the queue.') : t('Waiting for {maker} to start it.', { maker: p.maker.name })}</div>
          </>
        )}
      </div>

      {live?.connected && live.trays.length > 0 && (
        <div className="trays" aria-label={t('Loaded filament')}>
          {live.trays.map((tray) => {
            const sub = [tray.type && tray.spoolName ? tray.type : null, tray.remain !== null ? pct(tray.remain) : null].filter(Boolean).join(' · ');
            const label = tm(tray.label);
            return (
              <div
                key={tray.id}
                className={`tray ${tray.active ? 'active' : ''} ${tray.type ? '' : 'is-empty'}`}
                title={
                  tray.type
                    ? `${label}: ${[tray.spoolName ?? tray.bambuName, tray.name ?? tray.type].filter(Boolean).join(' · ')}${tray.active ? ` (${t('printing with it')})` : ''}`
                    : `${label}: ${t('empty')}`
                }
              >
                <span className="tray-slot">{slotTag(tray.id, multiAms)}</span>
                {tray.color ? <Swatch hex={tray.color} size={22} /> : <span className="swatch tray-empty" style={{ width: 22, height: 22 }} />}
                <span className="tray-label">{tray.type ? (tray.spoolName ?? tray.bambuName ?? tray.type) : t('Empty')}</span>
                {sub && <span className="tray-remain">{sub}</span>}
              </div>
            );
          })}
        </div>
      )}

      {a.available && !a.freeNow && (
        <div className="row-between small">
          <span className="muted">{a.queue.length === 0 ? t('No one waiting') : t('{n} waiting in line', { n: a.queue.length })}</span>
          <span className="figs">{tr('Next free slot <b>{time}</b>', { time: clock(a.nextFreeAt) })}</span>
        </div>
      )}

      {showQueue && a.queue.length > 0 && (
        <ul className="timeline">
          {a.queue.map((q, i) => (
            <li key={q.jobId ?? `other-${i}`}>
              <span className="when">{clock(q.startAt)}</span>
              <span className="grow">
                {q.title !== null ? (
                  <>
                    {q.title} <span className="muted">· {personName(q.userName ?? '')}</span>
                  </>
                ) : (
                  <span className="muted">{t("Someone else's print")}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}
