// What a new Maker still has to do before people can send them prints. Gone once it's all done.
import { Link } from 'react-router';
import { useApi } from '../lib/useApi.ts';
import { t } from '../lib/i18n.tsx';
import { IconCheck } from './icons.tsx';
import type { MakerSettings } from '../../../shared/types.ts';

export function MakerStart({ printers, spools }: { printers: number; spools: number }) {
  const settings = useApi<MakerSettings>('/maker');
  if (!settings.data) return null;
  const { contact, paymentInfo } = settings.data;
  const steps = [
    { done: printers > 0, to: '/printers', title: t('Add your printer'), text: t('People can send you prints as soon as it’s there.'), button: t('Add a printer') },
    { done: spools > 0, to: '/filament', title: t('Add your filament'), text: t('They pick from the colours you have, and the price follows from what a spool cost you.'), button: t('Add filament') },
    {
      done: !!(contact && paymentInfo),
      to: '/settings',
      title: t('Say how to reach you and how to pay'),
      text: t('Your prices are in the same place. They start at what the filament and electricity cost you.'),
      button: t('Open settings'),
    },
  ];
  if (steps.every((s) => s.done)) return null;
  return (
    <section className="card section">
      <h2>{t('Get ready for your first request')}</h2>
      <ol className="start-steps">
        {steps.map((s, i) => (
          <li key={s.to} className={s.done ? 'done' : undefined}>
            <span className="start-mark" aria-hidden="true">
              {s.done ? <IconCheck /> : i + 1}
            </span>
            <div className="grow">
              <b>{s.title}</b>
              {s.done ? <span className="small muted">{t('Done')}</span> : <span className="small muted">{s.text}</span>}
            </div>
            {!s.done && (
              <Link to={s.to} className="btn btn-sm">
                {s.button}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
