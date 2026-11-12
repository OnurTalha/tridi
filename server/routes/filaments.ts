import { Router } from 'express';
import { db } from '../db.ts';
import { currentUser, requireAdmin, requireUser } from '../auth.ts';
import { badRequest, bodyOf, bool, idParam, notFound, num, optStr, setClause, str, type Body } from '../http.ts';
import { getFilament, listFilaments } from '../repo.ts';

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
