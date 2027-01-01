import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useSession } from '../lib/auth.tsx';
import { useApi, useTick } from '../lib/useApi.ts';
import { useToast } from '../lib/toast.tsx';
import { money } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { JobCard } from '../components/JobCard.tsx';
import { MessagesButton, useMessages } from '../components/Messages.tsx';
import { DraftList, useDrafts } from '../components/DraftList.tsx';
import { DRAFT_DAYS } from '../../../shared/presets.ts';
import { Empty, Loading } from '../components/ui.tsx';
import { IconAgain, IconCheck, IconDownload, IconDraft, IconInfo, IconPlus } from '../components/icons.tsx';
import type { Job, MakerContact } from '../../../shared/types.ts';

/** What's still to pay, per Maker. Your own prints on your own printers don't count. */
function owedPerMaker(jobs: Job[]): { maker: MakerContact; amount: number }[] {
  const out = new Map<number, { maker: MakerContact; amount: number }>();
  for (const { maker, userId, status, paid, price } of jobs) {
    if (status !== 'completed' || paid || !maker || maker.id === userId || price <= 0) continue;
    const entry = out.get(maker.id) ?? { maker, amount: 0 };
    entry.amount += price;
    out.set(maker.id, entry);
  }
  return [...out.values()];
}

export function MyPrintsPage() {
  const { user } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const newId = Number(params.get('new')) || null;
  const jobs = useApi<Job[]>('/jobs', { poll: 30_000 });
  const drafts = useDrafts();
  const [busy, setBusy] = useState<number | null>(null);
  const messages = useMessages(jobs.reload);
  useTick();

  useEffect(() => {
    const target = newId ? `job-${newId}` : location.hash.slice(1);
    if (target && jobs.data) document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [jobs.data, newId]);

  async function cancel(job: Job) {
    if (!confirm(t('Cancel “{title}”? It will be removed from the queue.', { title: job.title }))) return;
    setBusy(job.id);
    try {
      await api(`/jobs/${job.id}/cancel`, { method: 'POST' });
      toast(t('Print cancelled.'));
      jobs.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  /** A new draft with the same file and choices, to check and send. */
  async function again(job: Job) {
    setBusy(job.id);
    try {
      const { uploadId } = await api<{ uploadId: string }>(`/jobs/${job.id}/again`, { method: 'POST' });
      navigate(`/new?draft=${uploadId}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(null);
    }
  }

  /** Continue with the Maker's new details, or cancel the request. */
  async function answer(job: Job, accept: boolean) {
    if (!accept && !confirm(t('Cancel “{title}”? It will be removed from the queue.', { title: job.title }))) return;
    setBusy(job.id);
    try {
      await api(`/jobs/${job.id}/change/answer`, { body: { accept, sentAt: job.change?.sentAt } });
      toast(accept ? t('Your print goes on with the new details.') : t('Print cancelled.'));
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
      jobs.reload();
    }
  }

  if (jobs.loading || drafts.loading) return <Loading />;
  const list = jobs.data ?? [];
  const active = list.filter((j) => j.status === 'queued' || j.status === 'printing');
  const past = list.filter((j) => j.status !== 'queued' && j.status !== 'printing');
  const owed = owedPerMaker(list);

  return (
    <>
      <div className="page-header">
        <div>
          <h1>{t('My prints')}</h1>
          <p>{t("Everything you've sent, with live status.")}</p>
        </div>
        <Link to="/new" className="btn btn-primary">
          <IconPlus /> {t('New print')}
        </Link>
      </div>

      {user.guest && (
        <div className="banner">
          <IconInfo />
          <div className="grow">
            <strong>{t('The links in your emails bring you back here')}</strong>
            <span className="small muted">{t('Set a password to sign in any time, also without them.')}</span>
          </div>
          <Link to="/account#password" className="btn btn-sm">
            {t('Set a password')}
          </Link>
        </div>
      )}

      {owed.map(({ maker, amount }) => (
        <div className="banner banner-owes" key={maker.id}>
          <div>
            <strong>{t('You owe {maker} {amount} for finished prints', { maker: maker.name, amount: money(amount) })}</strong>
            <span style={{ whiteSpace: 'pre-wrap' }}>{maker.paymentInfo || t('Settle up with {maker} when you pick them up.', { maker: maker.name })}</span>
          </div>
        </div>
      ))}

      {!!drafts.data?.length && (
        <section className="stack drafts-section">
          <div>
            <h2>{t('Drafts')}</h2>
            <p className="small muted">{t('Not sent yet. Each draft is kept for {days} days after you last open it.', { days: DRAFT_DAYS })}</p>
          </div>
          <div className="card card-tight">
            <DraftList drafts={drafts.data} onChange={drafts.reload} />
          </div>
        </section>
      )}

      {list.length === 0 && !drafts.data?.length ? (
        <div className="card">
          <Empty
            title={t('No prints yet')}
            action={
              <Link to="/new" className="btn">
                {t('Start your first print')}
              </Link>
            }
          >
            {t("Upload a model and you'll see the time, filament and price before you send it.")}
          </Empty>
        </div>
      ) : (
        <>
          <section className="stack">
            <h2>{t('In progress')}</h2>
            {active.length === 0 && <p className="muted">{t('Nothing in the queue right now.')}</p>}
            {active.map((j) => (
              <JobCard
                key={j.id}
                job={j}
                highlight={j.id === newId}
                actions={
                  <>
                    {j.change && (
                      <button className="btn btn-sm" onClick={() => answer(j, true)} disabled={busy === j.id}>
                        <IconCheck /> {t('Continue with the new details')}
                      </button>
                    )}
                    <MessagesButton job={j} onOpen={messages.open} />
                    {j.status === 'queued' && !j.change && (
                      <Link to={`/new?change=${j.id}`} className="btn btn-sm">
                        <IconDraft /> {t('Change')}
                      </Link>
                    )}
                    {!j.makerworld && (
                      <a className="btn btn-sm" href={`/api/jobs/${j.id}/download`}>
                        <IconDownload /> {t('File')}
                      </a>
                    )}
                    {j.status === 'queued' && (
                      <button className="btn btn-sm btn-danger" onClick={() => (j.change ? answer(j, false) : cancel(j))} disabled={busy === j.id}>
                        {j.change ? t('Cancel the request') : t('Cancel')}
                      </button>
                    )}
                  </>
                }
              />
            ))}
          </section>
          {past.length > 0 && (
            <section className="stack section">
              <h2>{t('History')}</h2>
              {past.map((j) => (
                <JobCard
                  key={j.id}
                  job={j}
                  actions={
                    <>
                      <button className="btn btn-sm" onClick={() => again(j)} disabled={busy === j.id}>
                        <IconAgain /> {t('Print again')}
                      </button>
                      <MessagesButton job={j} onOpen={messages.open} />
                    </>
                  }
                />
              ))}
            </section>
          )}
        </>
      )}
      {messages.modal}
    </>
  );
}
