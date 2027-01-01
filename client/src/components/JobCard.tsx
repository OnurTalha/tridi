import { useState, type ReactNode } from 'react';
import { Badge, LayerProgress, Swatch } from './ui.tsx';
import { ChangeDetails } from './JobChange.tsx';
import { LicenceLine, LicenceNotice } from './Licence.tsx';
import { IconCube, IconLink } from './icons.tsx';
import { JOB_STATUS, clock, date, duration, grams, money, relative } from '../lib/format.ts';
import { t, tm, tr } from '../lib/i18n.tsx';
import type { Job, MakerContact } from '../../../shared/types.ts';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return t('link');
  }
}

export function JobCard({ job, showUser, actions, highlight }: { job: Job; showUser?: boolean; actions?: ReactNode; highlight?: boolean }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const st = JOB_STATUS[job.status];
  const s = job.schedule;
  const open = job.status === 'queued' || job.status === 'printing';
  const progress =
    s && job.status === 'printing'
      ? (s.progress ?? (Date.now() - Date.parse(s.startAt)) / Math.max(1, Date.parse(s.endAt) - Date.parse(s.startAt)))
      : 0;

  return (
    <article className={`card job-card ${highlight ? 'highlight' : ''}`} id={`job-${job.id}`}>
      <div className="job-thumb">
        {job.hasThumbnail && !thumbFailed ? (
          <img src={`/api/uploads/${job.uploadId}/thumbnail`} alt="" loading="lazy" onError={() => setThumbFailed(true)} />
        ) : (
          <IconCube size={32} />
        )}
      </div>
      <div className="job-body">
        <div className="job-head">
          <h3>{job.title}</h3>
          {job.change ? (
            showUser ? (
              <Badge tone="paused">{t('Waiting for an answer')}</Badge>
            ) : (
              <Badge tone="warning">{t('Needs your answer')}</Badge>
            )
          ) : (
            <Badge tone={st.tone}>{st.label}</Badge>
          )}
        </div>

        <div className="job-meta">
          {showUser && <b className="nowrap">{job.userName}</b>}
          <span>{job.printerName ?? t('No printer')}</span>
          {!showUser && job.maker && job.maker.id !== job.userId && <span>{job.maker.name}</span>}
          {job.quantity > 1 && <span className="fig">× {job.quantity}</span>}
          <span
            className="fig"
            title={
              job.estimateSource === 'geometry'
                ? t('Estimated from the model shape')
                : job.estimateSource === 'makerworld'
                  ? job.approximate
                    ? t("MakerWorld's numbers for the {printer}", { printer: job.makerworld?.printer ?? '' })
                    : t("MakerWorld's numbers for this profile")
                  : job.estimateSource === 'owner'
                    ? t('Checked by the Maker in Bambu Studio')
                    : t('Exact, from the slicer')
            }
          >
            {job.approximate ? '~' : ''}
            {duration(job.estTimeS)}
          </span>
          <span className="fig">
            {job.approximate ? '~' : ''}
            {grams(job.estGrams)}
          </span>
          <span className="fig price">{money(job.price)}</span>
          {job.status === 'completed' && <Badge tone={job.paid ? 'done' : 'owes'}>{job.paid ? t('Paid') : t('Not paid yet')}</Badge>}
        </div>

        <div className="row" style={{ gap: 'var(--space-2)' }}>
          {job.filaments.map((f) => (
            <span key={f.slot} className="chip">
              <Swatch hex={f.colorHex} size={14} />
              {f.colorName} {f.material}
            </span>
          ))}
        </div>

        {job.status === 'printing' && s && (
          <div className="stack" style={{ gap: 'var(--space-2)' }}>
            <LayerProgress value={Math.min(0.99, Math.max(0, progress))} />
            <span className="small muted figs">
              {tr('Done around <b>{time}</b> ({rel})', { time: clock(s.endAt), rel: relative(s.endAt) })}
            </span>
            {job.plates && (
              <span className="small muted figs">
                {job.plates.waiting
                  ? t('{done} of {total} plates done. The next one hasn’t started yet.', { done: job.plates.done, total: job.plates.total })
                  : t('Printing plate {n} of {total}', { n: job.plates.done + 1, total: job.plates.total })}
              </span>
            )}
          </div>
        )}
        {job.status === 'queued' && (
          <span className="small muted figs">
            {s ? (
              tr('Starts around <b>{start}</b> · ready around <b>{end}</b>', { start: clock(s.startAt), end: clock(s.endAt) })
            ) : (
              t('Waiting for the printer to be available')
            )}
          </span>
        )}
        {(job.status === 'completed' || job.status === 'failed') && job.finishedAt && (
          <span className="small muted">{t('Finished {date}', { date: date(job.finishedAt) })}</span>
        )}
        {job.status !== 'queued' && job.status !== 'printing' && job.status !== 'completed' && job.statusNote === '' && (
          <span className="small muted">{date(job.finishedAt ?? job.createdAt)}</span>
        )}

        {job.statusNote && (
          <div className="job-note">
            <b>{job.status === 'rejected' ? t('Reason:') : t('Note:')} </b>
            {tm(job.statusNote)}
          </div>
        )}
        {!showUser && job.maker && job.maker.id !== job.userId && (open || (job.status === 'completed' && !job.paid)) && (
          <MakerReach maker={job.maker} />
        )}
        {job.notes && showUser && <div className="job-note">“{job.notes}”</div>}
        {job.makerworld ? (
          <div className="small mw-job">
            <a href={job.makerworld.url} target="_blank" rel="noreferrer" className="row" style={{ gap: 'var(--space-1)' }}>
              <IconLink /> {t('MakerWorld profile: {profile}', { profile: job.makerworld.profileTitle })}
            </a>
            {job.makerworld.plateCount > 1 && (
              <span className="muted figs">
                {job.makerworld.plates.length === job.makerworld.plateCount
                  ? t('All {n} plates', { n: job.makerworld.plateCount })
                  : t('Plates {picked} of {n}', { picked: job.makerworld.plates.join(', '), n: job.makerworld.plateCount })}
              </span>
            )}
            {job.makerworld.licence !== undefined && <LicenceLine licence={job.makerworld.licence} page={job.makerworld.url} />}
          </div>
        ) : (
          job.sourceUrl && (
            <a href={job.sourceUrl} target="_blank" rel="noreferrer" className="small row" style={{ gap: 'var(--space-1)' }}>
              <IconLink /> {t('View on {site}', { site: hostOf(job.sourceUrl) })}
            </a>
          )
        )}
        {/* For the Maker, while the print can still be declined or paid for. Their own prints cost nobody anything. */}
        {showUser && job.makerworld?.licence !== undefined && job.price > 0 && job.maker?.id !== job.userId && (open || (job.status === 'completed' && !job.paid)) && (
          <LicenceNotice licence={job.makerworld.licence} small />
        )}
        {job.change && <ChangeDetails job={job} change={job.change} mine={!showUser} />}
        {actions && <div className="job-actions">{actions}</div>}
      </div>
    </article>
  );
}

/** How to reach the Maker, for as long as there's something to arrange. */
function MakerReach({ maker }: { maker: MakerContact }) {
  if (!maker.contact) return null;
  return (
    <div className="job-note">
      <b>{t('Reach {name}:', { name: maker.name })}</b> {maker.contact}
    </div>
  );
}
