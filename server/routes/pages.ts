/** What a Maker's own page asks for. Nobody has to be signed in here, so what it can cost is limited. */
import { Router, type Request } from 'express';
import { isGuest } from '../auth.ts';
import { db } from '../db.ts';
import { HttpError, badRequest, bodyOf, conflict, emailOf, notFound, num, optStr, str, type Body } from '../http.ts';
import { limiter } from '../limit.ts';
import { askToConfirm } from '../notify.ts';
import { getFilament, getMaker, listFilaments, listPrinters, printerInService } from '../repo.ts';
import { computeSchedule } from '../schedule.ts';
import { computeQuote } from '../estimate.ts';
import { getMakerSettings } from '../settings.ts';
import { getMakerWorldModel, isCached, makerWorldAnalysis, parseMakerWorldLink } from '../makerworld.ts';
import { makerAt, makerPage, takesGuests } from '../pages.ts';
import { modelFor } from './makerworld.ts';
import { isLang } from '../../shared/i18n.ts';
import { picksQuery } from '../../shared/picks.ts';
import { autoPickFilaments } from '../../shared/pick-filaments.ts';
import { DEFAULT_PRINT_SETTINGS } from '../../shared/presets.ts';
import type { MakerPage, MakerWorldModel, PageQuote } from '../../shared/types.ts';

export const pagesRouter = Router();

const TEN_MINUTES = 10 * 60_000;
const BUSY = 'That’s a lot of links in a short time. Wait a few minutes, or sign in to go on.';
/** New models a visitor can have read from MakerWorld, and all visitors together: MakerWorld shouldn't get more from here than people ask for. */
const perVisitor = limiter(20, TEN_MINUTES, BUSY);
const everyone = limiter(200, TEN_MINUTES, BUSY);
const requests = limiter(400, TEN_MINUTES, 'Too many attempts. Please wait a few minutes and try again.');

function pageMaker(req: Request): number {
  requests.take(req.ip ?? 'unknown');
  const id = makerAt(String(req.params.address));
  if (id === null) throw notFound('This page isn’t available.');
  return id;
}

async function model(req: Request, v: unknown): Promise<MakerWorldModel> {
  const link = parseMakerWorldLink(str(v, 'Link', { max: 2000 }));
  if (!link) throw badRequest('Paste a link to a model on makerworld.com, e.g. https://makerworld.com/en/models/123456.');
  if (!isCached(link.designId)) {
    everyone.check('all');
    perVisitor.take(req.ip ?? 'unknown');
    everyone.add('all');
  }
  return getMakerWorldModel(link.designId, link.profileId);
}

pagesRouter.get('/:address', (req, res) => {
  const makerId = pageMaker(req);
  res.json(makerPage(makerId, String(req.params.address).toLowerCase()) satisfies MakerPage);
});

pagesRouter.get('/:address/model', async (req, res) => {
  const makerId = pageMaker(req);
  res.json(modelFor(await model(req, req.query.link), listPrinters(makerId)));
});

/** A MakerWorld model on one of this Maker's printers, with its price. Nothing is saved. */
async function priced(req: Request, makerId: number, b: Body) {
  const printer = printerInService(num(b.printerId, 'Printer', { int: true }), makerId);
  if (!printer) throw badRequest('Please choose a printer.');
  const quantity = num(b.quantity ?? 1, 'Quantity', { min: 1, max: 50, int: true });
  const plates = Array.isArray(b.plates) ? b.plates.map(Number) : [];
  const found = await model(req, b.link);
  const { analysis, image } = makerWorldAnalysis(found, num(b.profileId, 'Profile', { int: true }), plates);

  let pick: (slot: number) => number | null;
  if (Array.isArray(b.filaments)) {
    const chosen = b.filaments as Body[];
    pick = (slot) => Number(chosen.find((c) => Number(c?.slot) === slot)?.filamentId) || null;
  } else {
    const picks = autoPickFilaments(analysis.slots, listFilaments({ makerId }));
    pick = (slot) => picks[slot] ?? null;
  }
  const slotFilaments = new Map(
    analysis.slots.map(({ slot }) => {
      const id = pick(slot);
      const spool = id === null ? null : getFilament(id);
      return [slot, spool?.makerId === makerId ? spool : null];
    }),
  );
  const quote = computeQuote({
    analysis,
    printer,
    availability: computeSchedule().printers.get(printer.id),
    settings: DEFAULT_PRINT_SETTINGS,
    quantity,
    slotFilaments,
    app: getMakerSettings(makerId),
    slicing: { status: 'none', message: null },
    layers: null,
  });
  return {
    model: found,
    analysis,
    image,
    printer,
    quantity,
    slotFilaments,
    filaments: analysis.slots.map(({ slot }) => ({ slot, filamentId: slotFilaments.get(slot)?.id ?? null })),
    quote: {
      ...quote,
      paymentInfo: '', // bank details and the like are for people who are about to pay
      // How much is left on a spool is the Maker's business too.
      issues: quote.issues.map((i) => ({ ...i, message: i.message.replace(/^Not enough (.+): this needs .*$/, 'There isn’t enough $1 left for this.') })),
    },
  };
}

pagesRouter.post('/:address/quote', async (req, res) => {
  const { analysis, filaments, quote } = await priced(req, pageMaker(req), bodyOf(req));
  res.json({ slots: analysis.slots, filaments, quote } satisfies PageQuote);
});

// ---------- sending a request without an account ----------

// Every request starts with an email to an address that isn't confirmed yet, so nobody should be able to
// fill someone's inbox, or use up the site's mailbox.
const HOUR = 60 * 60_000;
const triesPerVisitor = limiter(30, HOUR, 'Too many attempts. Please wait a few minutes and try again.');
const heldPerVisitor = limiter(10, HOUR, 'That’s a lot of requests in a short time. Wait an hour, or create an account to go on.');
const heldPerEmail = limiter(5, HOUR, 'That’s a lot of requests in a short time. Wait an hour, or create an account to go on.');
const heldTogether = limiter(60, HOUR, 'A lot of requests are coming in right now. Try again in an hour, or create an account to go on.');

/** Keeps a request and emails its sender a link to confirm it. The Maker doesn't hear about it before that. */
pagesRouter.post('/:address/request', async (req, res) => {
  const makerId = pageMaker(req);
  if (!takesGuests(makerId)) throw conflict('You need an account to send a request here.');
  const ip = req.ip ?? 'unknown';
  triesPerVisitor.take(ip);
  const b = bodyOf(req);
  const name = str(b.name, 'Name', { max: 80 });
  const email = emailOf(b.email);
  const notes = optStr(b.notes, 'Notes', 2000);
  const known = db.prepare('SELECT password_hash, google_sub FROM users WHERE email = ?').get(email);
  if (known && !isGuest(known)) throw conflict('This email already has an account here. Sign in to send your request.');

  const p = await priced(req, makerId, b);
  const { cost, canSubmit, issues } = p.quote;
  if (!canSubmit) throw badRequest(issues.find((i) => i.level === 'error')!.message);
  if (Math.abs(num(b.expectedTotal, 'Price') - cost.total) > 0.005) {
    throw conflict('The price changed while you were looking. Please check the new total and confirm again.');
  }
  for (const [limit, key] of [[heldTogether, 'all'], [heldPerVisitor, ip], [heldPerEmail, email]] as const) limit.check(key);
  heldTogether.add('all');
  heldPerVisitor.add(ip);
  heldPerEmail.add(email);

  const pick = p.analysis.makerworld!;
  try {
    await askToConfirm({
      email,
      name,
      language: isLang(b.language) ? b.language : '',
      shown: {
        name,
        notes,
        title: p.model.title,
        imageUrl: p.image ?? p.model.imageUrl,
        maker: getMaker(makerId)!.name,
        printer: p.printer.name,
        colours: [...p.slotFilaments.values()].map((f) => ({ material: f!.material, colorName: f!.colorName, colorHex: f!.colorHex })),
        quantity: p.quantity,
        total: cost.total,
      },
      picks: picksQuery({
        link: p.model.url,
        profileId: pick.profileId,
        plates: pick.plates,
        printerId: p.printer.id,
        spools: Object.fromEntries(p.filaments.map((f) => [f.slot, f.filamentId])),
        quantity: p.quantity,
      }),
      analysis: p.analysis,
      image: p.image,
      send: { title: p.model.title.slice(0, 120), notes, printerId: p.printer.id, quantity: p.quantity, filaments: p.filaments, expectedTotal: cost.total },
    });
  } catch (err) {
    console.warn(`[email] confirming a request failed: ${(err as Error).message}`);
    throw new HttpError(424, 'We couldn’t email that address. Check it and try again, or create an account instead.');
  }
  res.status(202).json({ ok: true });
});
