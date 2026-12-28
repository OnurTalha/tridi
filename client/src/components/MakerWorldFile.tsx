// A MakerWorld print made for another printer: adding the profile's 3MF gets it sliced for the picked one.
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, uploadModel } from '../api.ts';
import { fileSize } from '../lib/format.ts';
import { pct, t } from '../lib/i18n.tsx';
import { ErrorNote, Meter } from './ui.tsx';
import type { MakerWorldPick, UploadInfo } from '../../../shared/types.ts';

export function MakerWorldFile({
  uploadId,
  pick,
  printerName,
  onSaved,
}: {
  uploadId: string;
  pick: MakerWorldPick;
  printerName: string;
  onSaved: (info: UploadInfo) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<(() => void) | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => abortRef.current?.(), []);

  async function add(file: File) {
    setError(null);
    setProgress(0);
    const { promise, abort } = uploadModel(file, setProgress, { method: 'PUT', path: `/uploads/${uploadId}/makerworld/file` });
    abortRef.current = abort;
    try {
      onSaved(await promise);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }

  async function remove() {
    setError(null);
    setRemoving(true);
    try {
      onSaved(await api<UploadInfo>(`/uploads/${uploadId}/makerworld/file`, { method: 'DELETE' }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="card card-tight stack">
      {pick.file ? (
        <div className="row-between" style={{ flexWrap: 'nowrap' }}>
          <div style={{ minWidth: 0 }}>
            <div className="fig-sm" style={{ overflowWrap: 'anywhere' }}>
              {pick.file.name} <span className="muted nowrap">{fileSize(pick.file.size)}</span>
            </div>
            <div className="small muted">{t('This file is sliced for {printer}.', { printer: printerName })}</div>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={remove} disabled={removing}>
            {t('Remove')}
          </button>
        </div>
      ) : progress !== null ? (
        <>
          <b>{progress < 1 ? t('Uploading… {pct}', { pct: pct(Math.round(progress * 100)) }) : t('Reading the file…')}</b>
          <Meter value={progress} />
          <div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => abortRef.current?.()}>
              {t('Cancel')}
            </button>
          </div>
        </>
      ) : (
        <>
          <div>
            <b>{t('Get exact numbers for {printer}', { printer: printerName })}</b>
            <p className="small muted" style={{ margin: 0 }}>
              {t('Download the 3MF of this profile from MakerWorld and add it here. Bambu Studio then slices it for {printer}. The plates you picked stay the same.', { printer: printerName })}
            </p>
          </div>
          <div>
            <button type="button" className="btn btn-sm" onClick={() => inputRef.current?.click()}>
              {t('Add the 3MF')}
            </button>
          </div>
        </>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <input
        ref={inputRef}
        type="file"
        accept=".3mf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void add(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
