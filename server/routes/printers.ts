import { Router, type Request, type Response } from 'express';
import { db } from '../db.ts';
import { me, requireAdmin, requireMaker, requireUser } from '../auth.ts';
import { badRequest, bodyOf, bool, conflict, idParam, isoOrNull, notFound, num, oneOf, optStr, setClause, str, type Body } from '../http.ts';
import { getMaker, getPrinter, listPrinters } from '../repo.ts';
import { availabilityFor, computeSchedule } from '../schedule.ts';
import { syncLinks, testConnection } from '../bambu.ts';
import { BED_TYPES } from '../../shared/presets.ts';
import type { MakerInfo, Printer, PrinterStatus, PrinterWithAvailability } from '../../shared/types.ts';

export const printersRouter = Router();

const STATUSES: readonly PrinterStatus[] = ['idle', 'printing', 'paused', 'maintenance', 'offline'];

function readHost(v: unknown): string {
  const host = optStr(v, 'Printer address', 100);
  if (host && !/^[a-z0-9.-]+(:\d{2,5})?$/i.test(host)) throw badRequest('The printer address should be an IP like 192.168.1.50.');
  return host;
}

/** `connect`: may set the live connection, which the server makes over its own network, so that's for the site owner only. */
function readPrinter(b: Body, { requireName, connect }: { requireName: boolean; connect: boolean }) {
  const has = (k: string) => k in b && b[k] !== undefined;
  let accessCode: string | undefined;
  if (has('accessCode') && typeof b.accessCode === 'string' && b.accessCode.trim() !== '') {
    accessCode = b.accessCode.trim();
    if (accessCode.length > 32) throw badRequest('That access code looks too long.');
  }
  if (b.clearConnection === true) accessCode = '';
  const connection = connect
    ? {
        bambu_host: b.clearConnection === true ? '' : has('bambuHost') ? readHost(b.bambuHost) : undefined,
        bambu_serial: b.clearConnection === true ? '' : has('bambuSerial') ? optStr(b.bambuSerial, 'Serial number', 40).toUpperCase() : undefined,
        bambu_access_code: accessCode,
      }
    : {};
  return {
    name: requireName || has('name') ? str(b.name, 'Name', { max: 60 }) : undefined,
    model: has('model') ? optStr(b.model, 'Model', 80) : undefined,
    status: has('status') ? oneOf(b.status, 'Status', STATUSES) : undefined,
    build_x: has('buildX') ? num(b.buildX, 'Build width', { min: 10, max: 3000 }) : undefined,
    build_y: has('buildY') ? num(b.buildY, 'Build depth', { min: 10, max: 3000 }) : undefined,
    build_z: has('buildZ') ? num(b.buildZ, 'Build height', { min: 10, max: 3000 }) : undefined,
    nozzle: has('nozzle') ? num(b.nozzle, 'Nozzle', { min: 0.1, max: 2 }) : undefined,
    max_colors: has('maxColors') ? num(b.maxColors, 'Max colours', { min: 1, max: 32, int: true }) : undefined,
    flow_rate: has('flowRate') ? num(b.flowRate, 'Speed (flow rate)', { min: 0.5, max: 100 }) : undefined,
    power_watts: has('powerWatts') ? num(b.powerWatts, 'Power', { min: 0, max: 5000 }) : undefined,
    hourly_rate: has('hourlyRate') ? num(b.hourlyRate, 'Hourly rate', { min: 0, max: 100000 }) : undefined,
    busy_until: has('busyUntil') || b.busyUntil === null ? isoOrNull(b.busyUntil, 'Busy until') : undefined,
    notes: has('notes') ? optStr(b.notes, 'Notes') : undefined,
    active: has('active') ? (bool(b.active) ? 1 : 0) : undefined,
    bed_type: has('bedType') ? oneOf(b.bedType, 'Build plate', BED_TYPES) : undefined,
    ...connection,
  };
}

/** A Maker's own printer. */
function ownPrinter(req: Request, res: Response): Printer {
  const printer = getPrinter(idParam(req));
  if (!printer || printer.makerId !== me(res).id) throw notFound('Printer not found.');
  return printer;
}

/** Every Maker's printers, or with ?mine=1 the signed-in Maker's own. */
printersRouter.get('/', requireUser, (req, res) => {
  const user = me(res);
  const schedule = computeSchedule();
  const makers = new Map<number, MakerInfo>();
  const out: PrinterWithAvailability[] = listPrinters(req.query.mine === '1' ? user.id : undefined).map((p) => {
    const maker = makers.get(p.makerId) ?? getMaker(p.makerId)!;
    makers.set(p.makerId, maker);
    const availability = schedule.printers.get(p.id)!;
    if (p.makerId === user.id) return { ...p, maker, availability };
    // Connection details and other people's prints are for the printer's Maker only.
    return { ...p, maker, connection: null, availability: availabilityFor(user.id, availability) };
  });
  res.json(out);
});

printersRouter.post('/', requireMaker, (req, res) => {
  const user = me(res);
  const fields = readPrinter(bodyOf(req), { requireName: true, connect: user.role === 'admin' });
  const { sql, values } = setClause({ maker_id: user.id, ...fields });
  const cols = sql.split(', ').map((s) => s.replace(' = ?', ''));
  const r = db.prepare(`INSERT INTO printers (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values);
  syncLinks();
  res.status(201).json(getPrinter(Number(r.lastInsertRowid)));
});

/** Checks Bambu LAN credentials without saving them. Uses the saved access code when none is given. */
printersRouter.post('/test-connection', requireAdmin, async (req, res) => {
  const b = bodyOf(req);
  const host = readHost(b.host);
  const serial = optStr(b.serial, 'Serial number', 40).toUpperCase();
  let code = typeof b.accessCode === 'string' ? b.accessCode.trim() : '';
  if (!code && b.printerId !== undefined) {
    const row = db.prepare('SELECT bambu_access_code FROM printers WHERE id = ? AND maker_id = ?').get(num(b.printerId, 'Printer', { int: true }), me(res).id) as
      | { bambu_access_code: string }
      | undefined;
    code = row?.bambu_access_code ?? '';
  }
  if (!host || !serial || !code) throw badRequest('Enter the IP address, serial number and access code first.');
  try {
    const live = await testConnection(host, serial, code);
    res.json({ ok: true, live });
  } catch (err) {
    res.json({ ok: false, error: (err as Error).message });
  }
});

printersRouter.patch('/:id', requireMaker, (req, res) => {
  const { id } = ownPrinter(req, res);
  const { sql, values } = setClause(readPrinter(bodyOf(req), { requireName: false, connect: me(res).role === 'admin' }));
  if (sql) db.prepare(`UPDATE printers SET ${sql} WHERE id = ?`).run(...values, id);
  syncLinks();
  res.json(getPrinter(id));
});

printersRouter.delete('/:id', requireMaker, (req, res) => {
  const { id } = ownPrinter(req, res);
  const active = db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE printer_id = ? AND status IN ('queued', 'printing')").get(id) as {
    c: number;
  };
  if (active.c > 0) throw conflict('This printer still has queued or running prints. Move or finish them first.');
  const any = db.prepare('SELECT COUNT(*) AS c FROM jobs WHERE printer_id = ?').get(id) as { c: number };
  // Keep printers that have history so old jobs still show where they printed.
  if (any.c > 0) db.prepare('UPDATE printers SET active = 0 WHERE id = ?').run(id);
  else db.prepare('DELETE FROM printers WHERE id = ?').run(id);
  syncLinks();
  res.json({ ok: true });
});
