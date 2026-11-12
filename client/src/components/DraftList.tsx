import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../api.ts';
import { useToast } from '../lib/toast.tsx';
import { useApi } from '../lib/useApi.ts';
import { date, relative, titleFromFilename } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { Swatch } from './ui.tsx';
import { IconCube } from './icons.tsx';
import type { DraftSummary } from '../../../shared/types.ts';

/** Fired after a draft is saved or deleted, so lists elsewhere on screen refresh. */
export const DRAFTS_CHANGED = 'printdesk:drafts-changed';
export const announceDraftsChanged = () => window.dispatchEvent(new Event(DRAFTS_CHANGED));

/** The current user's drafts, kept fresh when one is saved (e.g. by the page that was just left). */
export function useDrafts() {
  const drafts = useApi<DraftSummary[]>('/uploads/drafts');
  const { reload } = drafts;
  useEffect(() => {
    window.addEventListener(DRAFTS_CHANGED, reload);
    return () => window.removeEventListener(DRAFTS_CHANGED, reload);
  }, [reload]);
  return drafts;
}

export const draftTitle = (d: DraftSummary) => d.title.trim() || titleFromFilename(d.filename);
export const draftLink = (d: DraftSummary) => `/new?draft=${d.uploadId}`;
export const editedAgo = (iso: string) => {
  const r = relative(iso);
  return r === t('now') ? t('just now') : r;
};

/** Unsent prints with Continue / Delete. */
export function DraftList({ drafts, onChange }: { drafts: DraftSummary[]; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Set<string>>(new Set());

  async function discard(d: DraftSummary) {
    if (!confirm(t('Delete the draft “{title}”? Its uploaded file is removed too.', { title: draftTitle(d) }))) return;
    setBusy(d.uploadId);
    try {
      await api(`/uploads/${d.uploadId}/draft`, { method: 'DELETE' });
      toast(t('Draft deleted.'));
      onChange();
      announceDraftsChanged();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="draft-list">
      {drafts.map((d) => (
        <div className="draft-row" key={d.uploadId}>
          <Link to={draftLink(d)} className="draft-thumb" tabIndex={-1} aria-hidden="true">
            {d.hasThumbnail && !brokenThumbs.has(d.uploadId) ? (
              // ?v= so a re-captured preview (new colour) isn't served from the browser cache
              <img
                src={`/api/uploads/${d.uploadId}/thumbnail?v=${encodeURIComponent(d.updatedAt)}`}
                alt=""
                loading="lazy"
                onError={() => setBrokenThumbs((s) => new Set(s).add(d.uploadId))}
              />
            ) : (
              <IconCube size={24} />
            )}
          </Link>
          <div className="draft-body">
            <Link to={draftLink(d)} className="draft-title">
              {draftTitle(d)}
            </Link>
            <div className="small muted draft-meta">
              {d.colors.length > 0 && (
                <span className="draft-colors">
                  {d.colors.map((c, i) => (
                    <Swatch key={i} hex={c} size={12} />
                  ))}
                </span>
              )}
              <span title={t('Kept until {date}. Opening it keeps it longer.', { date: date(d.expiresAt) })}>{t('Edited {ago}', { ago: editedAgo(d.updatedAt) })}</span>
            </div>
          </div>
          <div className="draft-actions">
            <Link to={draftLink(d)} className="btn btn-sm">
              {t('Continue')}
            </Link>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => discard(d)} disabled={busy === d.uploadId}>
              {t('Delete')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
