import { Router } from 'express';
import { requireUser } from '../auth.ts';
import { badRequest } from '../http.ts';
import { getMakerWorldModel, parseMakerWorldLink } from '../makerworld.ts';
import { listPrinters } from '../repo.ts';
import { versionFor } from '../../shared/printer-model.ts';
import type { MakerWorldModel, Printer } from '../../shared/types.ts';

export const makerworldRouter = Router();

/** A model with only the versions for these printers; MakerWorld has a dozen of each. */
export const modelFor = (model: MakerWorldModel, printers: Printer[]): MakerWorldModel => ({
  ...model,
  profiles: model.profiles.map((p) => ({ ...p, versions: p.versions.filter((v) => printers.some((pr) => versionFor(p.versions, pr) === v)) })),
});

/** GET /api/makerworld?link=… : a MakerWorld model's print profiles, to pick from. */
makerworldRouter.get('/', requireUser, async (req, res) => {
  const parsed = parseMakerWorldLink(String(req.query.link ?? '').slice(0, 2000));
  if (!parsed) throw badRequest('Paste a link to a model on makerworld.com, e.g. https://makerworld.com/en/models/123456.');
  res.json(modelFor(await getMakerWorldModel(parsed.designId, parsed.profileId), listPrinters()));
});
