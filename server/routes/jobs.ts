import { Router, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, nowIso, tx } from '../db.ts';
import { me, requireMaker, requireUser } from '../auth.ts';
import { HttpError, badRequest, bodyOf, bool, conflict, forbidden, idParam, notFound, num, optStr, str, type Body } from '../http.ts';
import { getFilament, getJob, listJobs, printerInService } from '../repo.ts';
import { computeSchedule } from '../schedule.ts';
import { computeQuote } from '../estimate.ts';
import { getMakerSettings } from '../settings.ts';
import { sliceFor, slicedFilePath } from '../slicer/index.ts';
import { cancelJob, completeJob, failJob, rejectJob, requeueJob } from '../jobs-service.ts';
import { answerUnknown, startByHand, unknownPrints } from '../runs.ts';
import { answerChange, costFor, readNumbers, sendChange, withdrawChange } from '../changes.ts';
import { notifyRequested } from '../notify.ts';
import { jobTag } from '../tracker.ts';
import { accessibleUpload, originalPath, ownUpload, saveThumbnail, toUploadInfo } from './uploads.ts';
import { DEFAULT_PRINT_SETTINGS } from '../../shared/presets.ts';
import type { Filament, Job, JobStatus, PrintSettings, Quote } from '../../shared/types.ts';

export const quoteRouter = Router();
export const jobsRouter = Router();

function readSettings(v: unknown): PrintSettings {
  const b = (v && typeof v === 'object' ? v : {}) as Body;
  return {
    layerHeight: b.layerHeight === undefined ? DEFAULT_PRINT_SETTINGS.layerHeight : num(b.layerHeight, 'Layer height', { min: 0.04, max: 1 }),
    infill: b.infill === undefined ? DEFAULT_PRINT_SETTINGS.infill : num(b.infill, 'Infill', { min: 0, max: 100 }),
    walls: b.walls === undefined ? DEFAULT_PRINT_SETTINGS.walls : num(b.walls, 'Walls', { min: 1, max: 10, int: true }),
    supports: bool(b.supports),
  };
}

/** Validates a quote request and computes the quote; shared by /quote and job creation. */
function quoteFor(b: Body, res: Response) {
  const upload = ownUpload(String(b.uploadId ?? ''), res);
  const info = toUploadInfo(upload);
  const printer = printerInService(num(b.printerId, 'Printer', { int: true }));
  if (!printer) throw badRequest('Please choose a printer.');
  const quantity = num(b.quantity ?? 1, 'Quantity', { min: 1, max: 50, int: true });
  const settings = readSettings(b.settings);

  const chosen = Array.isArray(b.filaments) ? (b.filaments as Body[]) : [];
  const slotFilaments = new Map<number, Filament | null>();
  for (const slot of info.analysis.slots) {
    const pick = chosen.find((c) => Number(c.slot) === slot.slot);
    const id = pick?.filamentId == null ? null : Number(pick.filamentId);
    const spool = id ? getFilament(id) : null;
    // A printer only prints with its own Maker's spools.
    slotFilaments.set(slot.slot, spool?.makerId === printer.makerId ? spool : null);
  }

  const slice = sliceFor({
    uploadId: upload.id,
    format: upload.format,
    analysis: info.analysis,
    printer,
    settings,
    spools: new Map([...slotFilaments].map(([slot, f]) => [slot, f ? { material: f.material, brand: f.brand, colorHex: f.colorHex } : null])),
  });

  const schedule = computeSchedule();
  const quote = computeQuote({
    analysis: info.analysis,
    printer,
    availability: schedule.printers.get(printer.id),
    settings,
    quantity,
    slotFilaments,
    app: getMakerSettings(printer.makerId),
    slicerResult: slice.result,
    slicing: { status: slice.status, message: slice.message },
    layers: info.analysis.format === 'gcode' || info.analysis.format === 'gcode.3mf' ? 'file' : slice.status === 'done' ? slice.key : null,
  });
  return { upload, info, printer, settings, quantity, slotFilaments, quote, sliceKey: slice.status === 'done' ? slice.key : null };
}

quoteRouter.post('/', requireUser, (req, res) => {
  const { quote } = quoteFor(bodyOf(req), res);
  res.json(quote satisfies Quote);
});

// ---------- listing ----------

const ACTIVE: JobStatus[] = ['queued', 'printing'];
const HISTORY: JobStatus[] = ['completed', 'failed', 'cancelled', 'rejected'];

jobsRouter.get('/', requireUser, (req, res) => {
  const user = me(res);
  const received = req.query.scope === 'received';
  const statuses = req.query.status === 'active' ? ACTIVE : req.query.status === 'history' ? HISTORY : undefined;
  res.json(listJobs({ ...(received ? { makerId: user.id } : { userId: user.id }), statuses, limit: Number(req.query.limit) || 300 }));
});

/** A request the signed-in person sent or, as its Maker, received. Nobody else gets to see it, the site owner included. */
function accessibleJob(id: number, res: Response): Job {
  const job = getJob(id);
  if (!job) throw notFound('Print not found.');
  const user = me(res);
  if (job.userId !== user.id && job.maker?.id !== user.id) throw forbidden();
  return job;
}

/** One they sent. */
function sentJob(req: Request, res: Response): Job {
  const job = accessibleJob(idParam(req), res);
  if (job.userId !== me(res).id) throw forbidden('Only the person who sent this print can answer.');
  return job;
}

/** One they received as a Maker, to print it. */
function receivedJob(req: Request, res: Response): Job {
  const job = accessibleJob(idParam(req), res);
  if (job.maker?.id !== me(res).id) throw forbidden();
  return job;
}

// ---------- prints Tridi can't match to a request by name ----------

jobsRouter.get('/unknown', requireMaker, (_req, res) => {
  res.json(unknownPrints(me(res).id));
});

/** The Maker's answer: { jobId } of the request it is, or { jobId: null } for a print of their own. */
jobsRouter.post('/unknown/:id', requireMaker, (req, res) => {
  const b = bodyOf(req);
  const jobId = b.jobId === null ? null : num(b.jobId, 'Request', { int: true, min: 1 });
  res.json({ job: answerUnknown(me(res).id, idParam(req), jobId) });
});

jobsRouter.get('/:id', requireUser, (req, res) => {
  res.json(accessibleJob(idParam(req), res));
});

/** File downloads named "PD12 Title.ext" so the printer's job name can be matched back to this job. */
jobsRouter.get('/:id/download', requireUser, (req, res) => {
  const job = accessibleJob(idParam(req), res);
  const upload = accessibleUpload(job.uploadId, res);
  if (upload.format === 'makerworld') throw notFound("This print is from MakerWorld, so there's no file here. Open it on MakerWorld.");
  const safeTitle = job.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'print';
  if (req.query.kind === 'sliced') {
    const key = (db.prepare('SELECT slice_key FROM jobs WHERE id = ?').get(job.id) as { slice_key: string | null }).slice_key;
    const file = key ? slicedFilePath(job.uploadId, key) : null;
    if (!file || !fs.existsSync(file)) throw notFound('No sliced file for this print.');
    res.download(file, `${jobTag(job.id)} ${safeTitle}.gcode.3mf`);
    return;
  }
  const ext = upload.format === 'gcode.3mf' ? '.gcode.3mf' : path.extname(upload.filename) || `.${upload.format}`;
  res.download(originalPath(upload), `${jobTag(job.id)} ${safeTitle}${ext}`);
});

// ---------- create ----------

jobsRouter.post('/', requireUser, (req, res) => {
  const user = me(res);
  const b = bodyOf(req);
  const title = str(b.title, 'Title', { max: 120 });
  const notes = optStr(b.notes, 'Notes', 2000);
  const sourceUrl = optStr(b.sourceUrl, 'Link', 500);
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) throw badRequest('The link should start with http:// or https://');

  const jobId = tx(() => {
    // Quote inside the transaction so two people can't both claim the last of a spool.
    const q = quoteFor(b, res);
    // A print from MakerWorld links to the picked profile.
    const link = q.info.analysis.makerworld?.url ?? sourceUrl;
    if (!q.quote.canSubmit) throw badRequest(q.quote.issues.find((i) => i.level === 'error')!.message);
    if (b.expectedTotal !== undefined && Math.abs(Number(b.expectedTotal) - q.quote.cost.total) > 0.005) {
      throw new HttpError(409, 'The price changed while you were looking. Please check the new total and confirm again.');
    }
    const r = db
      .prepare(
        `INSERT INTO jobs (user_id, maker_id, upload_id, printer_id, title, notes, source_url, settings, quantity,
                           est_time_s, est_grams, estimate_source, cost, price, slice_key, plates)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        q.printer.makerId,
        q.upload.id,
        q.printer.id,
        title,
        notes,
        link,
        JSON.stringify(q.settings),
        q.quantity,
        q.quote.timeS,
        q.quote.grams,
        q.quote.source,
        JSON.stringify(q.quote.cost),
        q.quote.cost.total,
        q.sliceKey,
        // Copies of a single plate often go on that plate together, so those count as one print.
        q.quote.plates > 1 ? q.quote.plates * q.quantity : 1,
      );
    const id = Number(r.lastInsertRowid);
    const ins = db.prepare(
      'INSERT INTO job_filaments (job_id, slot, filament_id, material, color_name, color_hex, grams) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const s of q.quote.slots) {
      const f = q.slotFilaments.get(s.slot)!;
      ins.run(id, s.slot, f.id, f.material, f.colorName, f.colorHex, s.grams);
    }
    db.prepare('UPDATE uploads SET draft = NULL, draft_updated_at = NULL WHERE id = ?').run(q.upload.id); // sent: no longer a draft
    return id;
  });
  saveThumbnail(String(b.uploadId), b.thumbnail);
  const job = getJob(jobId)!;
  notifyRequested(job);
  res.status(201).json(job);
});

// ---------- lifecycle ----------

jobsRouter.post('/:id/cancel', requireUser, (req, res) => {
  const job = sentJob(req, res);
  res.json(cancelJob(job, optStr(bodyOf(req).note, 'Note', 500)));
});

jobsRouter.post('/:id/start', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  const b = bodyOf(req);
  const printerId = b.printerId !== undefined ? num(b.printerId, 'Printer', { int: true }) : job.printerId;
  res.json(startByHand(job, printerId));
});

jobsRouter.post('/:id/complete', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  const b = bodyOf(req);
  res.json(completeJob(job, b.used, optStr(b.note, 'Note', 500)));
});

jobsRouter.post('/:id/fail', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  const b = bodyOf(req);
  res.json(failJob(job, optStr(b.note, 'Note', 500), b.used));
});

jobsRouter.post('/:id/reject', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  res.json(rejectJob(job, optStr(bodyOf(req).note, 'Reason', 500)));
});

jobsRouter.post('/:id/requeue', requireMaker, (req, res) => {
  res.json(requeueJob(receivedJob(req, res)));
});

// ---------- new details, for the person to accept or not ----------

/** What the Maker's rates give for other numbers, to fill in the price. */
jobsRouter.post('/:id/price', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  res.json({ price: costFor(job, readNumbers(job, req.body)).total });
});

jobsRouter.post('/:id/change', requireMaker, (req, res) => {
  res.json(sendChange(receivedJob(req, res), bodyOf(req)));
});

jobsRouter.delete('/:id/change', requireMaker, (req, res) => {
  res.json(withdrawChange(receivedJob(req, res)));
});

jobsRouter.post('/:id/change/answer', requireUser, (req, res) => {
  const job = sentJob(req, res);
  const b = bodyOf(req);
  if (typeof b.accept !== 'boolean') throw badRequest('Say whether to continue or cancel.');
  res.json(answerChange(job, b.accept, b.sentAt));
});

jobsRouter.patch('/:id', requireMaker, (req, res) => {
  const job = receivedJob(req, res);
  const b = bodyOf(req);
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (b.paid !== undefined) {
    sets.push('paid = ?');
    values.push(bool(b.paid) ? 1 : 0);
  }
  if (b.price !== undefined) {
    sets.push('price = ?');
    values.push(num(b.price, 'Price', { min: 0, max: 1_000_000 }));
  }
  if (b.title !== undefined) {
    sets.push('title = ?');
    values.push(str(b.title, 'Title', { max: 120 }));
  }
  if (b.statusNote !== undefined) {
    sets.push('status_note = ?');
    values.push(optStr(b.statusNote, 'Note', 500));
  }
  if (b.printerId !== undefined) {
    if (job.status === 'printing') throw conflict('You cannot move a print that is already running.');
    const printer = printerInService(num(b.printerId, 'Printer', { int: true }), me(res).id);
    if (!printer) throw badRequest('Printer not found.');
    sets.push('printer_id = ?');
    values.push(printer.id);
  }
  let filaments: { slot: number; grams: number }[] = [];
  if (b.estimate !== undefined) {
    // MakerWorld's numbers are for the designer's settings; the Maker's Bambu Studio may print with others.
    if (!job.makerworld) throw badRequest('Only the time and filament of MakerWorld prints can be corrected.');
    if (job.status !== 'queued' && job.status !== 'printing') throw conflict('This print is not active.');
    if (job.change) throw conflict('This print is waiting for an answer about its new details.');
    const n = readNumbers(job, b.estimate);
    filaments = n.filaments;
    sets.push('est_time_s = ?', 'est_grams = ?', "estimate_source = 'owner'");
    values.push(n.timeS, n.grams);
  }
  if (sets.length) {
    tx(() => {
      db.prepare(`UPDATE jobs SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), job.id);
      for (const f of filaments) db.prepare('UPDATE job_filaments SET grams = ? WHERE job_id = ? AND slot = ?').run(f.grams, job.id, f.slot);
    });
  }
  res.json(getJob(job.id));
});
