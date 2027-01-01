import { useState } from 'react';
import { api, errorMessage } from '../api.ts';
import { useApi, useTick } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { JOB_STATUS, date, grams, money, personName } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { EstimateModal } from '../components/EstimateModal.tsx';
import { ChangeModal, type NewDetails } from '../components/JobChange.tsx';
import { JobCard } from '../components/JobCard.tsx';
import { MessagesButton, canMessage, useMessages } from '../components/Messages.tsx';
import { UnknownPrints } from '../components/UnknownPrints.tsx';
import { Badge, Empty, Field, Loading, Modal, Swatch } from '../components/ui.tsx';
import { IconCheck, IconDownload, IconInfo, IconLink } from '../components/icons.tsx';
import type { Job, PrinterWithAvailability, UnknownPrint } from '../../../shared/types.ts';

type Action = { kind: 'complete' | 'fail' | 'reject'; job: Job };

export function QueuePage() {
  const toast = useToast();
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const active = useApi<Job[]>('/jobs?scope=received&status=active', { poll: 20_000 });
  const history = useApi<Job[]>(tab === 'history' ? '/jobs?scope=received&status=history&limit=300' : null);
  const printers = useApi<PrinterWithAvailability[]>('/printers?mine=1', { poll: 20_000 });
  const unknown = useApi<UnknownPrint[]>('/jobs/unknown', { poll: 20_000 });
  const [action, setAction] = useState<Action | null>(null);
  const [correcting, setCorrecting] = useState<Job | null>(null);
  const [changing, setChanging] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  useTick();

  const reloadAll = () => {
    active.reload();
    printers.reload();
    unknown.reload();
    if (tab === 'history') history.reload();
  };
  const messages = useMessages(reloadAll);

  async function run(path: string, body: unknown, message: string, method: 'POST' | 'PATCH' | 'DELETE' = 'POST') {
    setBusy(true);
    try {
      await api(path, { method, body });
      toast(message);
      reloadAll();
      return true;
    } catch (err) {
      toast(errorMessage(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** The Maker says which request a print is (null: their own print). */
  async function answerUnknown(print: UnknownPrint, picked: UnknownPrint['jobs'][number] | null) {
    setBusy(true);
    try {
      const { job } = await api<{ job: Job | null }>(`/jobs/unknown/${print.runId}`, { body: { jobId: picked?.id ?? null } });
      toast(
        !job
          ? t('Kept as your own print. Count its filament on the Filament page when it ends.')
          : job.status === 'completed'
            ? t('Marked as done. Filament deducted.')
            : job.plates && !print.printing
              ? t('{done} of {total} plates done.', { done: job.plates.done, total: job.plates.total })
              : t('“{title}” is followed from here.', { title: job.title }),
      );
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
      reloadAll();
    }
  }

  /** Sends new details to the person, who then decides whether to go on. */
  async function sendChange(job: Job, details: NewDetails) {
    setBusy(true);
    try {
      const { change } = await api<Job>(`/jobs/${job.id}/change`, { body: details });
      toast(
        change?.emailed
          ? t('Sent to {name}. The print waits for their answer.', { name: job.userName })
          : t("Saved, but {name} doesn't get emails. Let them know yourself.", { name: job.userName }),
      );
      setChanging(null);
      reloadAll();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  const patch = (job: Job, body: Record<string, unknown>, message: string) =>
    api(`/jobs/${job.id}`, { method: 'PATCH', body })
      .then(() => {
        toast(message);
        reloadAll();
      })
      .catch((err) => toast(errorMessage(err), 'error'));

  if (active.loading || printers.loading) return <Loading />;
  const jobs = active.data ?? [];
  const printerList = printers.data ?? [];
  const connected = printerList.find((p) => p.availability.live?.connected);
  const hasMakerWorld = jobs.some((j) => j.makerworld);
  const hasFiles = jobs.some((j) => !j.makerworld);
  const unassigned = jobs.filter((j) => j.printerId === null || !printerList.some((p) => p.id === j.printerId));

  const jobActions = (j: Job) => (
    <>
      {j.status === 'queued' && !j.acceptedAt && !j.change && canMessage(j) && (
        <button
          className="btn btn-sm"
          disabled={busy}
          onClick={() => run(`/jobs/${j.id}/accept`, undefined, t('Accepted “{title}”.', { title: j.title }))}
          title={t('Tell {name} you’ll print it', { name: j.userName })}
        >
          <IconCheck /> {t('Accept')}
        </button>
      )}
      <MessagesButton job={j} asMaker onOpen={messages.open} />
      {j.makerworld ? (
        <>
          <a className="btn btn-sm" href={j.makerworld.url} target="_blank" rel="noreferrer" title={t('Print it from there with Open in Bambu Studio')}>
            <IconLink /> {t('Open on MakerWorld')}
          </a>
          {!j.change && (
            <button className="btn btn-sm" disabled={busy} onClick={() => setCorrecting(j)} title={t('Use the time and filament Bambu Studio shows')}>
              {t('Correct time')}
            </button>
          )}
        </>
      ) : j.userDeleted ? null : (
        <>
          {j.hasSlicedFile && (
            <a className="btn btn-sm" href={`/api/jobs/${j.id}/download?kind=sliced`} title={t("Sliced with this printer's profile and the requested settings")}>
              <IconDownload /> {t('Ready-to-print file')}
            </a>
          )}
          <a className={`btn btn-sm ${j.hasSlicedFile ? 'btn-ghost' : ''}`} href={`/api/jobs/${j.id}/download`}>
            <IconDownload /> {j.hasSlicedFile ? t('Original') : t('Download')}
          </a>
        </>
      )}
      {j.status === 'queued' && (
        <>
          <button
            className="btn btn-sm"
            disabled={busy}
            onClick={() => setChanging(j)}
            title={t('Send another time, filament or price and let {name} decide', { name: j.userName })}
          >
            {j.change ? t('Change again') : t('Send new details')}
          </button>
          {j.change ? (
            <button
              className="btn btn-sm"
              disabled={busy}
              onClick={() => run(`/jobs/${j.id}/change`, undefined, t('Taken back. The print goes on as agreed.'), 'DELETE')}
            >
              {t('Take back')}
            </button>
          ) : (
            <>
              <button className="btn btn-sm" disabled={busy} onClick={() => run(`/jobs/${j.id}/start`, undefined, t('Started “{title}”.', { title: j.title }))}>
                {t('Start printing')}
              </button>
              <button className="btn btn-sm" disabled={busy} onClick={() => setAction({ kind: 'complete', job: j })}>
                {t('Mark done')}
              </button>
            </>
          )}
          <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setAction({ kind: 'reject', job: j })}>
            {t('Decline')}
          </button>
          {printerList.length > 1 && (
            <select
              className="btn-sm"
              style={{ width: 'auto' }}
              value=""
              onChange={(e) => e.target.value && patch(j, { printerId: Number(e.target.value) }, t('Moved to another printer.'))}
              aria-label={t('Move to another printer')}
            >
              <option value="">{t('Move to…')}</option>
              {printerList
                .filter((p) => p.id !== j.printerId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}
        </>
      )}
      {j.status === 'printing' && (
        <>
          <button className="btn btn-sm" disabled={busy} onClick={() => setAction({ kind: 'complete', job: j })}>
            {t('Finished')}
          </button>
          <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setAction({ kind: 'fail', job: j })}>
            {t('Failed')}
          </button>
        </>
      )}
    </>
  );

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('Queue')}</h1>
          <p>{t('The prints people sent you. Finishing one deducts its filament from your stock.')}</p>
        </div>
      </div>

      <div className="tabs" role="tablist">
        <button className={tab === 'active' ? 'on' : ''} onClick={() => setTab('active')} role="tab" aria-selected={tab === 'active'}>
          {t('Active')} <span className="count">{jobs.length}</span>
        </button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')} role="tab" aria-selected={tab === 'history'}>
          {t('History & payments')}
        </button>
      </div>

      {tab === 'active' && <UnknownPrints prints={unknown.data ?? []} busy={busy} onAnswer={answerUnknown} />}

      {tab === 'active' && connected && (
        <div className="banner">
          <IconInfo />
          <div className="small stack" style={{ gap: 'var(--space-2)' }}>
            <div>
              <strong>{t('Automatic tracking is on')}</strong>
              {t('When {printer} starts a request, it starts here too. It is marked done, with the filament deducted, when the printer finishes its last plate.', {
                printer: connected.name,
              })}
            </div>
            {(hasFiles || !hasMakerWorld) && (
              <div>{t('Uploaded files: download them from here. Their names start with the request number (like “PD12”), so they are recognised.')}</div>
            )}
            {hasMakerWorld && (
              <div>
                {t('MakerWorld prints: there is no file here, so open them on MakerWorld and print from Bambu Studio. If the name isn’t recognised, you’re asked here which request it is.')}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'active' ? (
        jobs.length === 0 ? (
          <div className="card">
            <Empty title={t('Nothing in the queue')}>{t('New print requests show up here.')}</Empty>
          </div>
        ) : (
          <div className="stack-lg">
            {printerList.map((p) => {
              const mine = jobs.filter((j) => j.printerId === p.id);
              if (!mine.length) return null;
              return (
                <section key={p.id} className="stack">
                  <div className="row">
                    <h2>{p.name}</h2>
                    <span className="muted small">
                      {t('{n} waiting', { n: mine.filter((j) => j.status === 'queued').length })}
                      {mine.some((j) => j.status === 'printing') ? ` · ${t('1 printing')}` : ''}
                    </span>
                  </div>
                  {mine.map((j) => (
                    <JobCard key={j.id} job={j} showUser actions={jobActions(j)} />
                  ))}
                </section>
              );
            })}
            {unassigned.length > 0 && (
              <section className="stack">
                <h2>{t('Needs a printer')}</h2>
                {unassigned.map((j) => (
                  <JobCard key={j.id} job={j} showUser actions={jobActions(j)} />
                ))}
              </section>
            )}
          </div>
        )
      ) : history.loading ? (
        <Loading />
      ) : (
        <HistoryTable jobs={history.data ?? []} onPatch={patch} onRequeue={(j) => run(`/jobs/${j.id}/requeue`, {}, t('Back in the queue.'))} onMessages={messages.open} />
      )}

      {messages.modal}

      {correcting && (
        <EstimateModal
          job={correcting}
          busy={busy}
          onClose={() => setCorrecting(null)}
          onSave={async (estimate) => {
            if (await run(`/jobs/${correcting.id}`, { estimate }, t('Time and filament updated.'), 'PATCH')) setCorrecting(null);
          }}
        />
      )}

      {changing && <ChangeModal job={changing} busy={busy} onClose={() => setChanging(null)} onSend={(details) => sendChange(changing, details)} />}

      {action && (
        <ActionModal
          action={action}
          busy={busy}
          onClose={() => setAction(null)}
          onConfirm={async (body) => {
            const labels = { complete: t('Marked as done. Filament deducted.'), fail: t('Marked as failed.'), reject: t('Request declined.') };
            if (await run(`/jobs/${action.job.id}/${action.kind}`, body, labels[action.kind])) setAction(null);
          }}
        />
      )}
    </>
  );
}

function ActionModal({ action, busy, onClose, onConfirm }: { action: Action; busy: boolean; onClose: () => void; onConfirm: (body: unknown) => void }) {
  const { job, kind } = action;
  const [note, setNote] = useState('');
  const [used, setUsed] = useState<Record<number, number>>(() =>
    Object.fromEntries(job.filaments.map((f) => [f.slot, Math.round(f.grams * (kind === 'complete' ? 1 : job.plates ? job.plates.done / job.plates.total : 0) * 10) / 10])),
  );
  const titles = {
    complete: t('Finish “{title}”', { title: job.title }),
    fail: t('“{title}” failed', { title: job.title }),
    reject: t('Decline “{title}”', { title: job.title }),
  };

  return (
    <Modal
      title={titles[kind]}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button
            className={`btn ${kind === 'complete' ? 'btn-primary' : 'btn-danger'}`}
            disabled={busy}
            onClick={() => onConfirm({ note, used: Object.entries(used).map(([slot, grams]) => ({ slot: Number(slot), grams })) })}
          >
            {kind === 'complete' ? t('Mark done') : kind === 'fail' ? t('Mark failed') : t('Decline')}
          </button>
        </>
      }
    >
      <div className="stack-lg">
        {kind !== 'reject' && (
          <div className="stack">
            <p className="muted small">
              {kind === 'complete'
                ? t('Filament to deduct from each spool. Prefilled with the estimate. Adjust if your slicer or scale says otherwise.')
                : job.plates?.done
                  ? t('Filament to deduct from stock. Prefilled with the plates that are done ({done} of {total}).', { done: job.plates.done, total: job.plates.total })
                  : t('Filament wasted by the failed attempt, if you want it deducted from stock.')}
            </p>
            {job.filaments.map((f) => (
              <div key={f.slot} className="row-between">
                <span className="row" style={{ gap: 'var(--space-2)' }}>
                  <Swatch hex={f.colorHex} />
                  {f.colorName} {f.material}
                </span>
                <div className="input-group" style={{ width: 140 }}>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={used[f.slot] ?? 0}
                    onChange={(e) => setUsed((u) => ({ ...u, [f.slot]: Number(e.target.value) }))}
                    aria-label={t('Grams of {colour}', { colour: f.colorName })}
                  />
                  <span className="input-suffix">g</span>
                </div>
              </div>
            ))}
          </div>
        )}
        <Field label={kind === 'reject' ? t('Reason (shown to them)') : t('Note (optional, shown to them)')}>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              kind === 'reject'
                ? t('e.g. too big for my printers, can we scale it down?')
                : kind === 'fail'
                  ? t("e.g. came off the plate, I'll retry tonight")
                  : t('e.g. on the shelf by the door')
            }
          />
        </Field>
      </div>
    </Modal>
  );
}

function HistoryTable({
  jobs,
  onPatch,
  onRequeue,
  onMessages,
}: {
  jobs: Job[];
  onPatch: (job: Job, body: Record<string, unknown>, message: string) => void;
  onRequeue: (job: Job) => void;
  onMessages: (job: Job) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'unpaid'>('unpaid');
  const unpaid = jobs.filter((j) => j.status === 'completed' && !j.paid);
  const shown = filter === 'unpaid' ? unpaid : jobs;
  const byPerson = new Map<string, number>();
  for (const j of unpaid) byPerson.set(j.userName, (byPerson.get(j.userName) ?? 0) + j.price);

  return (
    <div className="stack-lg">
      {byPerson.size > 0 && (
        <div className="kpis" style={{ marginTop: 0 }}>
          {[...byPerson.entries()].map(([name, total]) => (
            <div key={name} className="card card-tight kpi">
              <div className="label">{t('{name} owes', { name: personName(name) })}</div>
              <div className="value pei">{money(total)}</div>
            </div>
          ))}
        </div>
      )}
      <div className="row">
        <button className={`chip chip-btn ${filter === 'unpaid' ? 'on' : ''}`} onClick={() => setFilter('unpaid')}>
          {t('Unpaid ({n})', { n: unpaid.length })}
        </button>
        <button className={`chip chip-btn ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>
          {t('All ({n})', { n: jobs.length })}
        </button>
      </div>
      {shown.length === 0 ? (
        <div className="card">
          <Empty title={filter === 'unpaid' ? t('Everyone is paid up') : t('No history yet')} />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('Print')}</th>
                <th>{t('Who')}</th>
                <th>{t('Status')}</th>
                <th>{t('Date')}</th>
                <th className="num">{t('Filament')}</th>
                <th className="num">{t('Price')}</th>
                <th>{t('Paid')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((j) => (
                <tr key={j.id}>
                  <td style={{ fontWeight: 600, maxWidth: 260 }}>{j.title}</td>
                  <td className="nowrap">{personName(j.userName)}</td>
                  <td>
                    <Badge tone={JOB_STATUS[j.status].tone}>{JOB_STATUS[j.status].label}</Badge>
                  </td>
                  <td className="nowrap muted">{date(j.finishedAt ?? j.createdAt)}</td>
                  <td className="num nowrap">{grams(j.filaments.reduce((s, f) => s + (f.usedGrams ?? 0), 0))}</td>
                  <td className={`num nowrap ${j.status === 'completed' && !j.paid ? 'pei' : ''}`}>{money(j.price)}</td>
                  <td>
                    {j.status === 'completed' ? (
                      <input
                        type="checkbox"
                        checked={j.paid}
                        onChange={(e) => onPatch(j, { paid: e.target.checked }, e.target.checked ? t('Marked as paid.') : t('Marked as unpaid.'))}
                        aria-label={t('Paid: {title}', { title: j.title })}
                      />
                    ) : (
                      <span className="faint">—</span>
                    )}
                  </td>
                  <td>
                    <div className="row table-actions">
                      <MessagesButton job={j} asMaker onOpen={onMessages} />
                      {(j.status === 'failed' || j.status === 'cancelled' || j.status === 'rejected') && !j.userDeleted && (
                        <button className="btn btn-sm" onClick={() => onRequeue(j)}>
                          {t('Requeue')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
