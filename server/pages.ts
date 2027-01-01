/**
 * Makers' own pages (triditr.com/m/<address>), which anyone with the link can open. Everything that
 * leaves here is meant for people who aren't signed in: no rates, grams, contact or payment details,
 * and nothing about what is being printed.
 */
import { db } from './db.ts';
import { conflict } from './http.ts';
import { getMaker, listFilaments, listPrinters } from './repo.ts';
import { computeSchedule } from './schedule.ts';
import { getMakerSettings, getSettings } from './settings.ts';
import { canEmailLinks, languageOf } from './notify.ts';
import { toPageAddress } from '../shared/page-address.ts';
import { translate } from '../shared/i18n.ts';
import type { MakerPage } from '../shared/types.ts';

const ownerOf = (address: string) =>
  (db.prepare("SELECT maker_id AS id FROM maker_settings WHERE key = 'pageAddress' AND value = ?").get(address) as { id: number } | undefined)?.id ?? null;

/** The Maker whose page this is, or null when there's none (any more) or it's switched off. */
export function makerAt(address: string): number | null {
  const id = ownerOf(address.toLowerCase());
  if (id === null || !getMakerSettings(id).pageOn) return null;
  return db.prepare("SELECT 1 FROM users WHERE id = ? AND kind = 'maker'").get(id) ? id : null;
}

/** Whether people can send this Maker a request without an account. Their email address has to be checked, so that needs email. */
export const takesGuests = (makerId: number) => getMakerSettings(makerId).pageGuests && canEmailLinks();

/** The address to save: what the Maker typed, or one made from their name when they left it empty. */
export function pageAddressFor(makerId: number, typed: string): string {
  const free = (a: string) => [null, makerId].includes(ownerOf(a));
  const wanted = toPageAddress(typed);
  if (wanted) {
    if (!free(wanted)) throw conflict('Another Maker has this address. Try a different one.');
    return wanted;
  }
  const base = toPageAddress(getMaker(makerId)?.name ?? '') || 'maker';
  for (let n = 1; ; n++) {
    const a = n === 1 ? base : `${base.slice(0, 34)}-${n}`;
    if (free(a)) return a;
  }
}

export function makerPage(makerId: number, address: string): MakerPage {
  const schedule = computeSchedule();
  return {
    address,
    maker: getMaker(makerId)!,
    printers: listPrinters(makerId).map((p) => {
      const a = schedule.printers.get(p.id)!;
      return {
        id: p.id,
        name: p.name,
        model: p.model,
        status: p.status,
        buildX: p.buildX,
        buildY: p.buildY,
        buildZ: p.buildZ,
        nozzle: p.nozzle,
        maxColors: p.maxColors,
        availability: { available: a.available, freeNow: a.freeNow, nextFreeAt: a.nextFreeAt },
      };
    }),
    spools: listFilaments({ makerId }).map((f) => ({
      id: f.id,
      material: f.material,
      brand: f.brand,
      colorName: f.colorName,
      colorHex: f.colorHex,
      loaded: f.loadedIn !== null,
      inStock: f.available > 0,
    })),
    guests: takesGuests(makerId),
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The app's HTML for a Maker's page, with what WhatsApp and the like show for a shared link (they don't
 * run the app). Search engines are asked to leave it out: it's for people who got the link.
 */
export function withPageInfo(html: string, address: string): string {
  const id = makerAt(address);
  if (id === null) return html;
  const { publicUrl, shopName } = getSettings();
  const lang = languageOf(id);
  const title = translate(lang, '3D prints by {name}', { name: getMaker(id)!.name });
  const tags: [string, string][] = [
    ['og:type', 'website'],
    ['og:site_name', shopName],
    ['og:title', title],
    [
      'og:description',
      takesGuests(id)
        ? translate(lang, 'Paste a MakerWorld link, see the price and send your request. You don’t need an account.')
        : translate(lang, 'Paste a MakerWorld link and see the price. You only need an account to send the request.'),
    ],
    ...(publicUrl ? ([['og:url', `${publicUrl}/m/${address}`], ['og:image', `${publicUrl}/brand/icon-512.png`]] as [string, string][]) : []),
  ];
  const head = [`<title>${esc(title)}</title>`, '<meta name="robots" content="noindex" />', ...tags.map(([k, v]) => `<meta property="${k}" content="${esc(v)}" />`)];
  // A function, so a "$" in a name isn't taken for a replacement pattern.
  return html.replace(/<title>[^<]*<\/title>/, () => head.join('\n    '));
}
