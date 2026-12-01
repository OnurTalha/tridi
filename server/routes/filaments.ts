import { Router } from 'express';
import { db, tx } from '../db.ts';
import { currentUser, requireAdmin, requireUser } from '../auth.ts';
import { badRequest, bodyOf, bool, HttpError, idParam, notFound, num, optStr, setClause, str, type Body } from '../http.ts';
import { getFilament, listFilaments } from '../repo.ts';
import { amsCandidates } from '../ams.ts';

export const filamentsRouter = Router();

function readFilament(b: Body, creating: boolean) {
  const has = (k: string) => k in b && b[k] !== undefined;
  let hex: string | undefined;
  if (creating || has('colorHex')) {
    hex = str(b.colorHex, 'Colour');
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw badRequest('Colour must look like #FF8800.');
    hex = hex.toUpperCase();
  }
  return {
    material: creating || has('material') ? str(b.material, 'Material', { max: 40 }) : undefined,
    brand: has('brand') ? optStr(b.brand, 'Brand', 60) : undefined,
    color_name: creating || has('colorName') ? str(b.colorName, 'Colour name', { max: 60 }) : undefined,
    color_hex: hex,
    spool_weight: has('spoolWeight') ? num(b.spoolWeight, 'Spool weight', { min: 1, max: 100000 }) : undefined,
    remaining: has('remaining') ? num(b.remaining, 'Remaining', { min: 0, max: 100000 }) : undefined,
    cost_per_kg: has('costPerKg') ? num(b.costPerKg, 'Price per kg', { min: 0, max: 1_000_000 }) : undefined,
    density: has('density') ? num(b.density, 'Density', { min: 0.5, max: 3 }) : undefined,
    diameter: has('diameter') ? num(b.diameter, 'Diameter', { min: 1, max: 3.5 }) : undefined,
    notes: has('notes') ? optStr(b.notes, 'Notes') : undefined,
    active: has('active') ? (bool(b.active) ? 1 : 0) : undefined,
  };
}

filamentsRouter.get('/', requireUser, (req, res) => {
  const isAdmin = currentUser(res)?.role === 'admin';
  const list = listFilaments(isAdmin && req.query.all === '1');
  // Spool prices are the owner's business; users see the final price in their quote.
  res.json(isAdmin ? list : list.map((f) => ({ ...f, costPerKg: 0 })));
});

filamentsRouter.post('/', requireAdmin, (req, res) => {
  const fields = readFilament(bodyOf(req), true);
  if (fields.remaining === undefined) fields.remaining = fields.spool_weight ?? 1000;
  const { sql, values } = setClause(fields);
  const cols = sql.split(', ').map((s) => s.replace(' = ?', ''));
  const r = db.prepare(`INSERT INTO filaments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values);
  res.status(201).json(getFilament(Number(r.lastInsertRowid)));
});

// ---------- import from the AMS ----------

/** Spools loaded in connected printers' AMS, and whether each is already in the inventory. */
filamentsRouter.get('/ams', requireAdmin, (_req, res) => {
  res.json(amsCandidates());
});

const RFID_KEY = /^rfid:([0-9A-F]{32})$/;
const listOf = (v: unknown): Body[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

/**
 * Saves the owner's answers for AMS spools:
 *  add:  [{ key, material, brand, colorName, colorHex, spoolWeight, remaining, costPerKg, density }]
 *  link: [{ key, filamentId }]  a tagged spool is this (untagged) inventory spool: remember its tag
 *  skip: [key]                  don't ask about this spool again
 */
filamentsRouter.post('/ams/import', requireAdmin, (req, res) => {
  const b = bodyOf(req);
  const add = listOf(b.add);
  const link = listOf(b.link);
  const skip = (Array.isArray(b.skip) ? b.skip : []).map((k) => str(k, 'Key', { max: 200 }));
  const insert = (fields: ReturnType<typeof readFilament> & { rfid: string }) => {
    const { sql, values } = setClause(fields);
    const cols = sql.split(', ').map((c) => c.replace(' = ?', ''));
    db.prepare(`INSERT INTO filaments (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values);
  };
  tx(() => {
    for (const item of add) {
      const key = str(item.key, 'Key', { max: 200 });
      const fields = readFilament(item, true);
      if (fields.cost_per_kg === undefined) throw badRequest(`Enter the price per kg for ${fields.color_name}.`);
      if (fields.remaining === undefined) fields.remaining = fields.spool_weight ?? 1000;
      const rfid = RFID_KEY.exec(key)?.[1] ?? '';
      if (rfid) {
        const taken = db.prepare('SELECT color_name AS name FROM filaments WHERE rfid = ? AND active = 1').get(rfid) as { name: string } | undefined;
        if (taken) throw new HttpError(409, `${taken.name} is already in your inventory.`);
        db.prepare("UPDATE filaments SET rfid = '' WHERE rfid = ?").run(rfid); // an archived copy gives up its tag
      }
      insert({ ...fields, rfid });
      db.prepare('DELETE FROM ams_skipped WHERE key = ?').run(key);
    }
    for (const item of link) {
      const rfid = RFID_KEY.exec(str(item.key, 'Key', { max: 200 }))?.[1];
      const id = num(item.filamentId, 'Spool', { int: true, min: 1 });
      if (!rfid) throw badRequest('Only spools with a Bambu tag can be linked.');
      if (!getFilament(id)) throw notFound('Spool not found.');
      db.prepare("UPDATE filaments SET rfid = '' WHERE rfid = ?").run(rfid);
      db.prepare('UPDATE filaments SET rfid = ? WHERE id = ?').run(rfid, id);
    }
    const ins = db.prepare('INSERT OR IGNORE INTO ams_skipped (key) VALUES (?)');
    for (const key of skip) ins.run(key);
  });
  res.json({ added: add.length, linked: link.length, skipped: skip.length });
});

filamentsRouter.patch('/:id', requireAdmin, (req, res) => {
  const id = idParam(req);
  if (!getFilament(id)) throw notFound('Spool not found.');
  const { sql, values } = setClause(readFilament(bodyOf(req), false));
  if (sql) db.prepare(`UPDATE filaments SET ${sql} WHERE id = ?`).run(...values, id);
  res.json(getFilament(id));
});

filamentsRouter.delete('/:id', requireAdmin, (req, res) => {
  const id = idParam(req);
  if (!getFilament(id)) throw notFound('Spool not found.');
  const used = db.prepare('SELECT COUNT(*) AS c FROM job_filaments WHERE filament_id = ?').get(id) as { c: number };
  // Spools referenced by jobs are archived so history keeps its colours.
  if (used.c > 0) db.prepare('UPDATE filaments SET active = 0 WHERE id = ?').run(id);
  else db.prepare('DELETE FROM filaments WHERE id = ?').run(id);
  res.json({ ok: true });
});
