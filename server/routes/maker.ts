/** A Maker's own settings: who they are to others, prices and timing. */
import { Router } from 'express';
import { me, requireMaker } from '../auth.ts';
import { bodyOf, bool, num, optStr } from '../http.ts';
import { getMakerSettings, saveMakerSettings } from '../settings.ts';
import type { MakerSettings } from '../../shared/types.ts';

export const makerRouter = Router();

makerRouter.get('/', requireMaker, (_req, res) => {
  res.json(getMakerSettings(me(res).id) satisfies MakerSettings);
});

makerRouter.put('/', requireMaker, (req, res) => {
  const { id } = me(res);
  const b = bodyOf(req);
  const text = (k: keyof MakerSettings, label: string, max: number) => (b[k] === undefined ? undefined : optStr(b[k], label, max));
  const n = (k: keyof MakerSettings, label: string, max = 1_000_000) => (b[k] === undefined ? undefined : num(b[k], label, { min: 0, max }));
  saveMakerSettings(id, {
    makerName: text('makerName', 'Name', 60),
    contact: text('contact', 'Contact', 300),
    announcement: text('announcement', 'Note', 1000),
    paymentInfo: text('paymentInfo', 'Payment info', 1000),
    startupMinutes: n('startupMinutes', 'Warm-up time', 120),
    changeoverMinutes: n('changeoverMinutes', 'Changeover time', 24 * 60),
    electricityPrice: n('electricityPrice', 'Electricity price'),
    baseFee: n('baseFee', 'Base fee'),
    markupPct: n('markupPct', 'Markup', 1000),
    minCharge: n('minCharge', 'Minimum charge'),
    roundTo: n('roundTo', 'Round to'),
    wastePct: n('wastePct', 'Waste buffer', 200),
    notifyOwner: b.notifyOwner === undefined ? undefined : bool(b.notifyOwner),
  });
  res.json(getMakerSettings(id) satisfies MakerSettings);
});
