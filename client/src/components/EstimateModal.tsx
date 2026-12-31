import type { FormEvent } from 'react';
import { EstimateFields, usePrintNumbers, type PrintNumbers } from './EstimateFields.tsx';
import { Modal } from './ui.tsx';
import { t } from '../lib/i18n.tsx';
import type { Job } from '../../../shared/types.ts';

/** Lets the owner put Bambu Studio's time and filament on a MakerWorld print. */
export function EstimateModal({ job, busy, onClose, onSave }: { job: Job; busy: boolean; onClose: () => void; onSave: (estimate: PrintNumbers) => void }) {
  const state = usePrintNumbers(job, { timeS: job.estTimeS, filaments: job.filaments });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (state.numbers) onSave(state.numbers);
  };

  return (
    <Modal
      title={t('Correct “{title}”', { title: job.title })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" form="estimate-form" className="btn btn-primary" disabled={busy || !state.numbers}>
            {t('Save')}
          </button>
        </>
      }
    >
      <form id="estimate-form" className="stack-lg" onSubmit={save}>
        <p className="muted small">
          {t("Enter what Bambu Studio shows after slicing. The queue and {name}'s page use these numbers. The price stays as agreed.", { name: job.userName })}
          {job.quantity > 1 && ` ${t('Enter the total for all {n} copies.', { n: job.quantity })}`}
        </p>
        <EstimateFields job={job} state={state} />
      </form>
    </Modal>
  );
}
