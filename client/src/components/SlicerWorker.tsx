// Settings → Automation: slicing on another computer, such as the owner's Mac when Tridi runs on a small server.
import { useState } from 'react';
import { api, errorMessage } from '../api.ts';
import { relative } from '../lib/format.ts';
import { t, tm } from '../lib/i18n.tsx';
import { useToast } from '../lib/toast.tsx';
import { Notice } from './ui.tsx';
import type { SlicerWorkerStatus } from '../../../shared/types.ts';

export function SlicerWorker({ worker, reload, address }: { worker: SlicerWorkerStatus | null; reload: () => Promise<void>; address: string }) {
  const toast = useToast();
  const [command, setCommand] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }
  const connect = () =>
    run(async () => {
      const { token } = await api<{ token: string }>('/slicer/worker', { method: 'POST' });
      setCommand(`npm run slicer:setup -- ${address} ${token}`);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command!); // missing without https, except on localhost
      toast(t('Command copied.'));
    } catch {
      toast(t("Couldn't copy it. Select the text instead."), 'error');
    }
  };
  const disconnect = () => {
    if (!confirm(t('Stop slicing on the other computer?'))) return;
    void run(async () => {
      await api('/slicer/worker', { method: 'DELETE' });
      setCommand(null);
    });
  };

  const waiting = command && !worker?.online;
  return (
    <div className="stack" style={{ gap: 'var(--space-2)' }}>
      {!worker ? (
        <p className="small muted" style={{ margin: 0 }}>
          {t('Bambu Studio can also run on another computer, such as your own Mac when Tridi is on a small server.')}
        </p>
      ) : worker.online ? (
        <Notice tone="info" small>
          {t('Slicing on {name} with {slicer}.', { name: worker.name ?? '', slicer: worker.version ?? 'Bambu Studio' })}
        </Notice>
      ) : worker.error ? (
        <Notice small>
          {worker.name}: {tm(worker.error)}
        </Notice>
      ) : worker.lastSeenAt ? (
        <Notice small>
          {t("{name} isn't connected (last seen: {when}). New uploads get approximate numbers until it's back.", { name: worker.name ?? '', when: relative(worker.lastSeenAt) })}
        </Notice>
      ) : (
        <Notice small>{t("The other computer isn't connected yet. New uploads get approximate numbers until it is.")}</Notice>
      )}

      {waiting && (
        <div className="worker-setup">
          <p className="small">{t("Run this on the computer with Bambu Studio, in Tridi's project folder. The code is shown only once.")}</p>
          <code>{command}</code>
        </div>
      )}

      <div className="row">
        {waiting && (
          <button type="button" className="btn btn-sm" onClick={copy}>
            {t('Copy command')}
          </button>
        )}
        {!waiting && !worker?.online && (
          <button type="button" className="btn btn-sm" onClick={connect} disabled={busy}>
            {worker ? t('Get a new command') : t('Slice on another computer')}
          </button>
        )}
        {worker && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={disconnect} disabled={busy}>
            {t('Disconnect')}
          </button>
        )}
      </div>
    </div>
  );
}
