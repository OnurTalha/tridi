import { Router } from 'express';
import { requireUser } from '../auth.ts';
import { badRequest } from '../http.ts';
import { getMakerWorldModel, parseMakerWorldLink } from '../makerworld.ts';
import { listPrinters } from '../repo.ts';
import { versionFor } from '../../shared/printer-model.ts';
import type { MakerWorldModel } from '../../shared/types.ts';

export const makerworldRouter = Router();

/** GET /api/makerworld?link=… : a MakerWorld model's print profiles, to pick from. */
makerworldRouter.get('/', requireUser, async (req, res) => {
  const parsed = parseMakerWorldLink(String(req.query.link ?? '').slice(0, 2000));
  if (!parsed) throw badRequest('Paste a link to a model on makerworld.com, e.g. https://makerworld.com/en/models/123456.');
  const model = await getMakerWorldModel(parsed.designId, parsed.profileId);
  // Only the versions for printers that are here; MakerWorld has a dozen of each.
  const printers = listPrinters();
  const profiles = model.profiles.map((p) => ({ ...p, versions: p.versions.filter((v) => printers.some((pr) => versionFor(p.versions, pr) === v)) }));
  res.json({ ...model, profiles } satisfies MakerWorldModel);
});
