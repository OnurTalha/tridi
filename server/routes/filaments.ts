import { Router, type Response } from 'express';
import { db, tx } from '../db.ts';
import { me, requireMaker, requireUser } from '../auth.ts';
import { badRequest, bodyOf, bool, HttpError, idParam, notFound, num, optStr, setClause, str, type Body } from '../http.ts';
import { getFilament, listFilaments } from '../repo.ts';
import { amsCandidates } from '../ams.ts';
import { logSpool, spoolLog } from '../spools.ts';
import { countRun, pendingRuns, skipRun } from '../runs.ts';

export const filamentsRouter = Router();

function readFilament(b: Body, creating: boolean) {
  const has = (k: string) => k in b && b[k] !== undefined;
  let hex: string | undefined;
  if (creating || has('colorHex')) {
    hex = str(b.colorHex, 'Colour');
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw badRequest('Colour must look like #FF8800.');
    hex = hex.toUpperCase();
  }
  let shopUrl: string | undefined;
  if (has('shopUrl')) {
    shopUrl = optStr(b.shopUrl, 'Where to buy', 500);
    if (shopUrl && !/^https?:\/\/\S+$/i.test(shopUrl)) throw badRequest('Enter a web address that starts with https://.');
  }
  const emptyWeight = has('emptyWeight') && b.emptyWeight !== null && b.emptyWeight !== '' ? num(b.emptyWeight, 'Empty spool', { min: 0, max: 5000 }) : undefined;
  return {
    material: creating || has('material') ? str(b.material, 'Material', { max: 40 }) : undefined,
    brand: has('brand') ? optStr(b.brand, 'Brand', 60) : undefined,
    color_name: creating || has('colorName') ? str(b.colorName, 'Colour name', { max: 60 }) : undefined,
    color_hex: hex,
    spool_weight: has('spoolWeight') ? num(b.spoolWeight, 'Spool weight', { min: 1, max: 100000 }) : undefined,
    remaining: has('remaining') ? num(b.remaining, 'Remaining', { min: 0, max: 100000 }) : undefined,
    spares: has('spares') ? num(b.spares, 'Spare rolls', { int: true, min: 0, max: 999 }) : undefined,
    // null clears it ("I don't know").
    empty_weight: emptyWeight ?? (has('emptyWeight') ? null : undefined),
    cost_per_kg: has('costPerKg') ? num(b.costPerKg, 'Price per kg', { min: 0, max: 1_000_000 }) : undefined,
    density: has('density') ? num(b.density, 'Density', { min: 0.5, max: 3 }) : undefined,
    diameter: has('diameter') ? num(b.diameter, 'Diameter', { min: 1, max: 3.5 }) : undefined,
    notes: has('notes') ? optStr(b.notes, 'Notes') : undefined,
    shop_url: shopUrl,
    active: has('active') ? (bool(b.active) ? 1 : 0) : undefined,
  };
}

/** Inserts a spool and logs it as added, with its grams left. */
function insertSpool(makerId: number, fields: ReturnType<typeof readFilament> & { rfid?: string }): number {
  const remaining = fields.remaining ?? fields.spool_weight ?? 1000;
  const { sql, values } = setClause({ maker_id: makerId, ...fields, remaining: 0 });
  const cols = sql.split(', ').map((s) => s.replace(' = ?', ''));
  const r = db.prepare(`INSERT INTO filaments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values);
  const id = Number(r.lastInsertRowid);
  logSpool(id, 'added', { set: remaining });
  return id;
}

/** A Maker's own spool. */
function requireSpool(id: number, res: Response) {
  const f = getFilament(id);
  if (!f || f.makerId !== me(res).id) throw notFound('Spool not found.');
  return f;
}

/** Every Maker's spools, or with ?mine=1 the signed-in Maker's own (&all=1: archived ones too). */
filamentsRouter.get('/', requireUser, (req, res) => {
  const { id } = me(res);
  const list = req.query.mine === '1' ? listFilaments({ makerId: id, archived: req.query.all === '1' }) : listFilaments();
  // What a spool cost, where it's from and the notes on it are its Maker's business; others see the final price in their quote.
  res.json(list.map((f) => (f.makerId === id ? f : { ...f, costPerKg: 0, shopUrl: '', notes: '' })));
});

filamentsRouter.post('/', requireMaker, (req, res) => {
  const fields = readFilament(bodyOf(req), true);
  const id = tx(() => insertSpool(me(res).id, fields));
  res.status(201).json(getFilament(id));
});

// ---------- the Maker's own prints ----------

/** Own prints the printer is running or has finished, waiting to be counted. */
filamentsRouter.get('/runs', requireMaker, (_req, res) => {
  res.json(pendingRuns(me(res).id));
});

/** Takes the counted grams off the spools: { items: [{ filamentId, grams }] }. */
filamentsRouter.post('/runs/:id/count', requireMaker, (req, res) => {
  const b = bodyOf(req);
  countRun(me(res).id, idParam(req), Array.isArray(b.items) ? b.items.filter((x): x is Body => !!x && typeof x === 'object') : []);
  res.json({ ok: true });
});

filamentsRouter.post('/runs/:id/skip', requireMaker, (req, res) => {
  skipRun(me(res).id, idParam(req));
  res.json({ ok: true });
});

// ---------- import from the AMS ----------

/** Spools loaded in the AMS of their connected printers, and whether each is already in the inventory. */
filamentsRouter.get('/ams', requireMaker, (_req, res) => {
  res.json(amsCandidates(me(res).id));
});

const RFID_KEY = /^rfid:([0-9A-F]{32})$/;
const listOf = (v: unknown): Body[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/**
 * Saves the Maker's answers for AMS spools:
 *  add:  [{ key, material, brand, colorName, colorHex, spoolWeight, remaining, costPerKg, density }]
 *  link: [{ key, filamentId }]  a tagged spool is this (untagged) inventory spool: remember its tag
 *  skip: [key]                  don't ask about this spool again
 */
filamentsRouter.post('/ams/import', requireMaker, (req, res) => {
  const makerId = me(res).id;
  const b = bodyOf(req);
  const add = listOf(b.add);
  const link = listOf(b.link);
  const skip = (Array.isArray(b.skip) ? b.skip : []).map((k) => str(k, 'Key', { max: 200 }));
  tx(() => {
    for (const item of add) {
      const key = str(item.key, 'Key', { max: 200 });
      const fields = readFilament(item, true);
      if (fields.cost_per_kg === undefined) throw badRequest(`Enter the price per kg for ${fields.color_name}.`);
      const rfid = RFID_KEY.exec(key)?.[1] ?? '';
      if (rfid) {
        const taken = db.prepare('SELECT color_name AS name FROM filaments WHERE maker_id = ? AND rfid = ? AND active = 1').get(makerId, rfid) as { name: string } | undefined;
        if (taken) throw new HttpError(409, `${taken.name} is already in your inventory.`);
        db.prepare("UPDATE filaments SET rfid = '' WHERE maker_id = ? AND rfid = ?").run(makerId, rfid); // an archived copy gives up its tag
      }
      insertSpool(makerId, { ...fields, rfid });
      db.prepare('DELETE FROM ams_skipped WHERE maker_id = ? AND key = ?').run(makerId, key);
    }
    for (const item of link) {
      const rfid = RFID_KEY.exec(str(item.key, 'Key', { max: 200 }))?.[1];
      const id = num(item.filamentId, 'Spool', { int: true, min: 1 });
      if (!rfid) throw badRequest('Only spools with a Bambu tag can be linked.');
      requireSpool(id, res);
      db.prepare("UPDATE filaments SET rfid = '' WHERE maker_id = ? AND rfid = ?").run(makerId, rfid);
      db.prepare('UPDATE filaments SET rfid = ? WHERE id = ?').run(rfid, id);
    }
    const ins = db.prepare('INSERT OR IGNORE INTO ams_skipped (maker_id, key) VALUES (?, ?)');
    for (const key of skip) ins.run(makerId, key);
  });
  res.json({ added: add.length, linked: link.length, skipped: skip.length });
});

// ---------- one spool ----------

filamentsRouter.get('/:id/log', requireMaker, (req, res) => {
  const id = idParam(req);
  requireSpool(id, res);
  res.json(spoolLog(id));
});

/** Sets grams left from a kitchen scale: { gross, emptyWeight }. The empty weight is remembered. */
filamentsRouter.post('/:id/weigh', requireMaker, (req, res) => {
  const id = idParam(req);
  requireSpool(id, res);
  const b = bodyOf(req);
  const gross = num(b.gross, 'Weight on the scale', { min: 0, max: 20000 });
  const empty = num(b.emptyWeight, 'Empty spool', { min: 0, max: 5000 });
  if (gross < empty) throw badRequest("That's less than the empty spool weighs. Check both numbers.");
  tx(() => {
    db.prepare('UPDATE filaments SET empty_weight = ? WHERE id = ?').run(empty, id);
    logSpool(id, 'weighed', { set: gross - empty, note: `${Math.round(gross)} g on the scale, empty spool ${Math.round(empty)} g.` });
  });
  res.json(getFilament(id));
});

/** Filament used outside the app (the Maker's own print): { grams, note }. */
filamentsRouter.post('/:id/use', requireMaker, (req, res) => {
  const id = idParam(req);
  requireSpool(id, res);
  const b = bodyOf(req);
  const grams = num(b.grams, 'Grams used', { min: 0.1, max: 20000 });
  tx(() => logSpool(id, 'own', { delta: -grams, note: optStr(b.note, 'Note', 200) }));
  res.json(getFilament(id));
});

/** The roll ran out and a full one goes on: { fromSpare, costPerKg? }. */
filamentsRouter.post('/:id/new-roll', requireMaker, (req, res) => {
  const id = idParam(req);
  const f = requireSpool(id, res);
  const b = bodyOf(req);
  const fromSpare = bool(b.fromSpare);
  if (fromSpare && f.spares < 1) throw badRequest('There are no spare rolls left.');
  const price = b.costPerKg === undefined || b.costPerKg === null || b.costPerKg === '' ? null : num(b.costPerKg, 'Price per kg', { min: 0, max: 1_000_000 });
  tx(() => {
    // A new roll has its own RFID tag (if any), so the old roll's tag no longer identifies it.
    db.prepare(`UPDATE filaments SET rfid = '', spares = spares - ?${price !== null ? ', cost_per_kg = ?' : ''} WHERE id = ?`).run(
      fromSpare ? 1 : 0,
      ...(price !== null ? [price] : []),
      id,
    );
    logSpool(id, 'new_roll', { set: f.spoolWeight, note: `The old roll had ${Math.round(f.remaining)} g left.` });
  });
  res.json(getFilament(id));
});

filamentsRouter.patch('/:id', requireMaker, (req, res) => {
  const id = idParam(req);
  const before = requireSpool(id, res);
  const { remaining, ...fields } = readFilament(bodyOf(req), false);
  const { sql, values } = setClause(fields);
  tx(() => {
    if (sql) db.prepare(`UPDATE filaments SET ${sql} WHERE id = ?`).run(...values, id);
    if (remaining !== undefined && Math.abs(remaining - before.remaining) >= 0.05) logSpool(id, 'corrected', { set: remaining });
  });
  res.json(getFilament(id));
});

filamentsRouter.delete('/:id', requireMaker, (req, res) => {
  const id = idParam(req);
  requireSpool(id, res);
  const used = db.prepare('SELECT COUNT(*) AS c FROM job_filaments WHERE filament_id = ?').get(id) as { c: number };
  // Spools referenced by jobs are archived so history keeps its colours.
  if (used.c > 0) db.prepare('UPDATE filaments SET active = 0 WHERE id = ?').run(id);
  else db.prepare('DELETE FROM filaments WHERE id = ?').run(id);
  res.json({ ok: true });
});
