// Choosing what to print from a MakerWorld model: one of its print profiles, and which of that
// profile's plates. Used on the New print page after pasting a link, and to change the choice later.
import { useMemo } from 'react';
import { LicenceLine, LicenceNotice } from './Licence.tsx';
import { Badge, Notice, Swatch } from './ui.tsx';
import { t, tr } from '../lib/i18n.tsx';
import { duration, grams } from '../lib/format.ts';
import { modelKey, versionFor } from '../../../shared/printer-model.ts';
import type { MakerWorldModel, MakerWorldPlate, MakerWorldProfile, Printer } from '../../../shared/types.ts';

/** The MakerWorld model link in pasted text (the app's Share adds words around it), or null. */
export function findMakerWorldLink(text: string): string | null {
  const m = text.match(/https?:\/\/(?:www\.)?makerworld\.com\/(?:[a-z]{2}(?:-[a-z]{2,4})?\/)?models\/\d+\S*/i);
  return m ? m[0] : null;
}

export interface MakerWorldChoice {
  profileId: number;
  plates: number[];
}

export const madeFor = (profile: { printer: string | null }, printers: Pick<Printer, 'model'>[]) =>
  !!profile.printer && printers.some((p) => !!p.model && modelKey(p.model) === modelKey(profile.printer!));

/** The colours a profile or plate uses, once each. */
const colorsOf = (plates: MakerWorldPlate[]) => [...new Set(plates.flatMap((p) => p.filaments.map((f) => f.color)).filter(Boolean))];

/** MakerWorld's version of a profile for the printers here, when the profile was made for another one. */
const versionOf = (profile: MakerWorldProfile, printers: Pick<Printer, 'model' | 'nozzle'>[]) =>
  madeFor(profile, printers) ? undefined : printers.map((p) => versionFor(profile.versions, p)).find(Boolean);

/** Profiles made for the printers here first, then ones with numbers for them; in each, MakerWorld's default first, then its order. */
export function sortProfiles(model: MakerWorldModel, printers: Pick<Printer, 'model' | 'nozzle'>[]): MakerWorldProfile[] {
  const rank = (p: MakerWorldProfile) => (madeFor(p, printers) ? 0 : versionOf(p, printers) ? 2 : 4) + (p.isDefault ? 0 : 1);
  return model.profiles.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

/** What's picked at first: the given choice if it still exists, else the linked or best profile with all its plates. */
export function initialChoice(model: MakerWorldModel, printers: Pick<Printer, 'model' | 'nozzle'>[], current?: MakerWorldChoice): MakerWorldChoice {
  const profiles = sortProfiles(model, printers);
  const profile = profiles.find((p) => p.id === (current?.profileId ?? model.linkedProfileId)) ?? profiles[0];
  const plates = (current?.plates ?? []).filter((n) => profile.plates.some((p) => p.index === n));
  return { profileId: profile.id, plates: plates.length ? plates : profile.plates.map((p) => p.index) };
}

/** True when there's nothing to choose: one profile with one plate. */
export const nothingToChoose = (model: MakerWorldModel) => model.profiles.length === 1 && model.profiles[0].plates.length === 1;

export function MakerWorldPicker({
  model,
  printers,
  value,
  onChange,
}: {
  model: MakerWorldModel;
  printers: Pick<Printer, 'model' | 'nozzle'>[];
  value: MakerWorldChoice;
  onChange: (choice: MakerWorldChoice) => void;
}) {
  const profiles = useMemo(() => sortProfiles(model, printers), [model, printers]);
  const profile = profiles.find((p) => p.id === value.profileId) ?? profiles[0];
  const plates = value.plates;
  const version = versionOf(profile, printers);

  const choose = (p: MakerWorldProfile) => onChange({ profileId: p.id, plates: p.plates.map((x) => x.index) });
  const toggle = (n: number) =>
    onChange({ profileId: profile.id, plates: plates.includes(n) ? plates.filter((x) => x !== n) : [...plates, n].sort((a, b) => a - b) });

  return (
    <div className="stack-lg">
      {profiles.length > 1 && (
        <section className="stack">
          <div>
            <h2>{t('Print profile')}</h2>
            <p className="card-sub" style={{ marginBottom: 0 }}>
              {t('Each profile might be set up differently: parts, colours and settings.')}
            </p>
          </div>
          <div className="option-list" role="radiogroup" aria-label={t('Print profile')}>
            {profiles.map((p) => {
              const v = versionOf(p, printers);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={p.id === profile.id}
                  className={`option-card mw-profile ${p.id === profile.id ? 'on' : ''}`}
                  onClick={() => choose(p)}
                >
                  <span className="radio" />
                  <span className="mw-pic">{p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}</span>
                  <span className="grow mw-profile-text">
                    <b>{p.title}</b>
                    <span className="mw-meta">
                      {p.printer &&
                        (madeFor(p, printers) ? (
                          <Badge tone="done">{t('Suitable for {printer}', { printer: p.printer })}</Badge>
                        ) : (
                          <span className="small muted">{t('Made for {printer}', { printer: p.printer })}</span>
                        ))}
                      <span className="small muted figs">
                        {p.plates.length > 1 && `${t('{n} plates', { n: p.plates.length })} · `}
                        {duration((v ?? p).timeS)} · {grams((v ?? p).grams)}
                        {v && ` ${t('on the {printer}', { printer: v.printer })}`}
                      </span>
                      <span className="mw-swatches">
                        {colorsOf(p.plates).map((c) => (
                          <Swatch key={c} hex={c} size={14} />
                        ))}
                      </span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {profile.plates.length > 1 && (
        <section className="stack">
          <div>
            <h2>{t('Plates')}</h2>
            <p className="card-sub" style={{ marginBottom: 0 }}>
              {t("Each plate is printed separately. Untick the ones you don't need.")}
            </p>
          </div>
          <div className="mw-plates">
            {profile.plates.map((p) => {
              const on = plates.includes(p.index);
              const n = version?.plates.find((x) => x.index === p.index) ?? p;
              return (
                <label key={p.index} className={`mw-plate ${on ? 'on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggle(p.index)} />
                  <span className="mw-plate-pic">{p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}</span>
                  <span className="mw-plate-text">
                    <b>{p.name ? t('Plate {n}: {name}', { n: p.index, name: p.name }) : t('Plate {n}', { n: p.index })}</b>
                    <span className="small muted figs">
                      {duration(n.timeS)} · {grams(n.grams || n.filaments.reduce((s, f) => s + f.grams, 0))}
                    </span>
                    <span className="mw-swatches">
                      {colorsOf([p]).map((c) => (
                        <Swatch key={c} hex={c} size={14} />
                      ))}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {plates.length === 0 && <p className="small mw-error">{t('Pick at least one plate.')}</p>}
        </section>
      )}

      <div className="stack">
        <LicenceLine licence={model.licence} page={model.url} />
        <LicenceNotice licence={model.licence} />
      </div>
      {model.needsPurchase && <Notice>{t('This model has to be bought on MakerWorld before it can be printed.')}</Notice>}
      <p className="small muted">
        {tr('Time and filament are <b>MakerWorld’s numbers</b> for each profile. The Maker prints it from MakerWorld.')}
      </p>
    </div>
  );
}
