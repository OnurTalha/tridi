// Messages on a request, between the person who sent it and its Maker. See server/messages.ts.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useApi } from '../lib/useApi.ts';
import { ErrorNote, Field, Loading, Modal } from './ui.tsx';
import { IconMail, IconMessage } from './icons.tsx';
import { clock } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import type { Job, JobThread, UnreadThread } from '../../../shared/types.ts';

/** Someone's own print has nobody to write to, and neither has a request whose Maker or sender is gone. */
export const canMessage = (job: Job) => !!job.maker && job.maker.id !== job.userId && !job.userDeleted;

/** Opens the messages of a request by putting it in the address, so emails can link to it and Back closes it. */
export function useMessages(reload: () => void) {
  const [params, setParams] = useSearchParams();
  const open = Number(params.get('messages')) || null;
  return {
    open: (job: Job) => setParams({ messages: String(job.id) }),
    modal: open !== null && (
      <MessagesModal
        key={open}
        jobId={open}
        onClose={() => {
          setParams({}, { replace: true });
          reload();
        }}
      />
    ),
  };
}

export function MessagesButton({ job, asMaker, onOpen }: { job: Job; asMaker?: boolean; onOpen: (job: Job) => void }) {
  if (!canMessage(job)) return null;
  const fresh = asMaker ? job.messages.newForMaker : job.messages.newForUser;
  return (
    <button type="button" className="btn btn-sm" onClick={() => onOpen(job)}>
      <IconMessage /> {t('Messages')}
      {fresh > 0 && <span className="count-new">{t('{n} new', { n: fresh })}</span>}
    </button>
  );
}

function MessagesModal({ jobId, onClose }: { jobId: number; onClose: () => void }) {
  const thread = useApi<JobThread>(`/jobs/${jobId}/messages`, { poll: 10_000 });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ emailed: boolean } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const data = thread.data;
  const count = data?.messages.length ?? 0;

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [count]);

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ thread: JobThread; emailed: boolean }>(`/jobs/${jobId}/messages`, { body: { text } });
      thread.setData(r.thread);
      setSent({ emailed: r.emailed });
      setText('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={data ? t('Messages with {name}', { name: data.other }) : t('Messages')}
      onClose={onClose}
      footer={
        data && (
          <button type="submit" form="message-form" className="btn btn-primary" disabled={busy || !text.trim()}>
            {t('Send')}
          </button>
        )
      }
    >
      {!data ? (
        thread.error ? (
          <ErrorNote>{thread.error}</ErrorNote>
        ) : (
          <Loading />
        )
      ) : (
        <div className="stack-lg">
          <p className="muted small">{t('About “{title}”. Nobody else on the site can see this.', { title: data.title })}</p>
          {count > 0 && (
            <ol className="messages" ref={listRef} tabIndex={0} aria-label={t('Messages')}>
              {data.messages.map((m) => (
                <li key={m.id} className={m.mine ? 'mine' : ''}>
                  <span className="small muted figs">
                    {m.mine ? t('You') : data.other} · {clock(m.at)}
                  </span>
                  <p>{m.text}</p>
                </li>
              ))}
            </ol>
          )}
          <form id="message-form" onSubmit={send} className="stack">
            <Field
              label={t('Your message')}
              hint={
                sent
                  ? sent.emailed
                    ? t('Sent. {name} gets an email about it.', { name: data.other })
                    : t('Sent. {name} gets no email about it, but sees it on the next visit here.', { name: data.other })
                  : undefined
              }
            >
              <textarea
                value={text}
                maxLength={2000}
                onChange={(e) => {
                  setText(e.target.value);
                  setSent(null);
                }}
                required
              />
            </Field>
            {error && <ErrorNote>{error}</ErrorNote>}
          </form>
        </div>
      )}
    </Modal>
  );
}

/** On Home: who wrote since the last look. */
export function UnreadMessages() {
  const unread = useApi<UnreadThread[]>('/jobs/unread', { poll: 30_000 });
  return unread.data?.map((u) => (
    <div className="banner" key={u.jobId}>
      <IconMail />
      <div className="grow">
        <strong>{u.count === 1 ? t('New message from {name}', { name: u.from }) : t('{n} new messages from {name}', { n: u.count, name: u.from })}</strong>
        <span className="small muted">{t('About “{title}”', { title: u.title })}</span>
      </div>
      <Link to={`${u.asMaker ? '/queue' : '/prints'}?messages=${u.jobId}`} className="btn btn-sm">
        {t('Read')}
      </Link>
    </div>
  ));
}
