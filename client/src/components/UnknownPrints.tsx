// Asks the owner which request a print on the printer is, when its name doesn't say so. MakerWorld
// prints come without a request number, and a project's plates can have names of their own.
import { personName } from '../lib/format.ts';
import { t } from '../lib/i18n.tsx';
import { IconInfo } from './icons.tsx';
import type { UnknownPrint } from '../../../shared/types.ts';

const nameOf = (p: UnknownPrint) => p.name.replace(/(\.gcode)?\.3mf$/i, '') || t('Untitled print');

function question(p: UnknownPrint): string {
  if (p.jobs.length > 1) return t('Is this print one of your requests?');
  const { title, userName, nextPlate } = p.jobs[0];
  const name = personName(userName);
  return nextPlate ? t('Is this the next plate of “{title}” for {name}?', { title, name }) : t('Is this “{title}” for {name}?', { title, name });
}

export function UnknownPrints({
  prints,
  busy,
  onAnswer,
}: {
  prints: UnknownPrint[];
  busy: boolean;
  onAnswer: (print: UnknownPrint, job: UnknownPrint['jobs'][number] | null) => void;
}) {
  return prints.map((p) => {
    const one = p.jobs.length === 1;
    const own = (
      <button className="btn btn-sm" disabled={busy} onClick={() => onAnswer(p, null)}>
        {t("No, it's my own print")}
      </button>
    );
    return (
      <section key={p.runId} className="banner unknown-print">
        <IconInfo />
        <div className="grow stack">
          <div className="small">
            <strong>{question(p)}</strong>
            {p.printing
              ? t('{printer} is printing “{print}”. If that’s a request, it’s followed from here.', { printer: p.printerName, print: nameOf(p) })
              : t('{printer} finished “{print}”. If that’s a request, it counts as printed.', { printer: p.printerName, print: nameOf(p) })}
          </div>
          {!one && (
            <ul className="unknown-jobs">
              {p.jobs.map((j) => (
                <li key={j.id}>
                  <span className="grow">
                    <b>{j.title}</b>
                    <span className="small muted"> · {j.nextPlate ? t('{name}, next plate', { name: personName(j.userName) }) : personName(j.userName)}</span>
                  </span>
                  <button className="btn btn-sm" disabled={busy} onClick={() => onAnswer(p, j)} aria-label={t('It’s “{title}”', { title: j.title })}>
                    {t("It's this one")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="row">
            {one && (
              <button className="btn btn-sm" disabled={busy} onClick={() => onAnswer(p, p.jobs[0])}>
                {p.jobs[0].nextPlate ? t('Yes, the next plate') : t("Yes, that's it")}
              </button>
            )}
            {own}
          </div>
        </div>
      </section>
    );
  });
}
