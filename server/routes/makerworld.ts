import { Router } from 'express';
import { requireUser } from '../auth.ts';
import { badRequest } from '../http.ts';
import { getMakerWorldModel, parseMakerWorldLink } from '../makerworld.ts';
import type { MakerWorldModel } from '../../shared/types.ts';

export const makerworldRouter = Router();

/** GET /api/makerworld?link=… : a MakerWorld model's print profiles, to pick from. */
makerworldRouter.get('/', requireUser, async (req, res) => {
  const parsed = parseMakerWorldLink(String(req.query.link ?? '').slice(0, 2000));
  if (!parsed) throw badRequest('Paste a link to a model on makerworld.com, e.g. https://makerworld.com/en/models/123456.');
  res.json((await getMakerWorldModel(parsed.designId, parsed.profileId)) satisfies MakerWorldModel);
});
