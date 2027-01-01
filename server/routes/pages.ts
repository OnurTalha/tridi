/** What a Maker's own page asks for. Nobody has to be signed in here, so what it can cost is limited. */
import { Router, type Request } from 'express';
import { badRequest, bodyOf, notFound, num, str, type Body } from '../http.ts';
import { limiter } from '../limit.ts';
import { getFilament, listFilaments, listPrinters, printerInService } from '../repo.ts';
import { computeSchedule } from '../schedule.ts';
import { computeQuote } from '../estimate.ts';
import { getMakerSettings } from '../settings.ts';
import { getMakerWorldModel, isCached, makerWorldAnalysis, parseMakerWorldLink } from '../makerworld.ts';
import { makerAt, makerPage } from '../pages.ts';
import { modelFor } from './makerworld.ts';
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

/** The price of a MakerWorld model on one of this Maker's printers. Nothing is saved. */
pagesRouter.post('/:address/quote', async (req, res) => {
  const makerId = pageMaker(req);
  const b = bodyOf(req);
  const printer = printerInService(num(b.printerId, 'Printer', { int: true }), makerId);
  if (!printer) throw badRequest('Please choose a printer.');
  const quantity = num(b.quantity ?? 1, 'Quantity', { min: 1, max: 50, int: true });
  const plates = Array.isArray(b.plates) ? b.plates.map(Number) : [];
  const { analysis } = makerWorldAnalysis(await model(req, b.link), num(b.profileId, 'Profile', { int: true }), plates);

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
  res.json({
    slots: analysis.slots,
    filaments: analysis.slots.map(({ slot }) => ({ slot, filamentId: slotFilaments.get(slot)?.id ?? null })),
    quote: {
      ...quote,
      paymentInfo: '', // bank details and the like are for people who are about to pay
      // How much is left on a spool is the Maker's business too.
      issues: quote.issues.map((i) => ({ ...i, message: i.message.replace(/^Not enough (.+): this needs .*$/, 'There isn’t enough $1 left for this.') })),
    },
  } satisfies PageQuote);
});
