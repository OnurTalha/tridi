// The licence of a model from MakerWorld, and what it says about paying for a print of it.
import { Notice } from './ui.tsx';
import { t, tr } from '../lib/i18n.tsx';
import { licenceOf } from '../../../shared/licence.ts';

/** "Licence: CC BY 4.0. Prints may be paid for, with credit to the designer." `page`: the model on MakerWorld. */
export function LicenceLine({ licence, page }: { licence: string; page: string }) {
  const l = licenceOf(licence);
  return (
    <span className="small muted">
      {tr('Licence: <link>{name}</link>', { name: l.name || t('see MakerWorld') }, {
        link: (c) => (
          <a href={l.url ?? page} target="_blank" rel="noreferrer">
            {c}
          </a>
        ),
      })}
      {l.paid === 'allowed' && <>. {t('Prints may be paid for.')}</>}
      {l.paid === 'credit' && <>. {t('Prints may be paid for, with credit to the designer.')}</>}
    </span>
  );
}

/** Shown when a paid print needs more than the licence gives. */
export function LicenceNotice({ licence, small }: { licence: string; small?: boolean }) {
  const { paid } = licenceOf(licence);
  if (paid === 'allowed' || paid === 'credit') return null;
  return (
    <Notice small={small}>
      {paid === 'permission'
        ? t('This model’s licence doesn’t allow charging for a print without the designer’s permission. Ask the designer on MakerWorld first.')
        : paid === 'noncommercial'
          ? t('This model’s licence is for non-commercial use only. Ask the designer on MakerWorld before anyone pays for a print.')
          : t('Check on MakerWorld whether this model’s licence allows paid prints.')}
    </Notice>
  );
}
