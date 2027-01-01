import { Router, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, nowIso, tx } from '../db.ts';
import { me, requireMaker, requireUser } from '../auth.ts';
import { HttpError, badRequest, bodyOf, bool, conflict, forbidden, idParam, notFound, num, optStr, setClause, str, type Body } from '../http.ts';
import { getFilament, getJob, listJobs, printerInService } from '../repo.ts';
import { computeSchedule } from '../schedule.ts';
import { computeQuote } from '../estimate.ts';
import { getMakerSettings } from '../settings.ts';
import { sliceFor, slicedFilePath } from '../slicer/index.ts';
import { acceptJob, cancelJob, completeJob, failJob, rejectJob, requeueJob } from '../jobs-service.ts';
import { answerUnknown, startByHand, unknownPrints } from '../runs.ts';
import { answerChange, costFor, readNumbers, sendChange, withdrawChange } from '../changes.ts';
import { MESSAGE_MAX, readThread, sendMessage, unreadThreads } from '../messages.ts';
import { notifyEdited, notifyRequested } from '../notify.ts';
import { jobTag } from '../tracker.ts';
import { accessibleUpload, copyUpload, originalPath, ownUpload, saveThumbnail, toUploadInfo } from './uploads.ts';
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

/**
 * Validates a quote request and computes the quote; shared by /quote, sending a request and changing
 * one (`jobId`), which goes by what's free without that request.
 */
function quoteFor(b: Body, res: Response) {
  const upload = ownUpload(String(b.uploadId ?? ''), res);
  const job = b.jobId === undefined ? null : changeable(ownJob(num(b.jobId, 'Request', { int: true }), res));
  if (job && job.uploadId !== upload.id) throw badRequest('That request is for another file.');
  const info = toUploadInfo(upload);
  const printer = printerInService(num(b.printerId, 'Printer', { int: true }));
  if (!printer) throw badRequest('Please choose a printer.');
  if (job && printer.makerId !== job.maker?.id) throw badRequest('Pick one of the same Maker’s printers, or send a new request.');
  const quantity = num(b.quantity ?? 1, 'Quantity', { min: 1, max: 50, int: true });
  const settings = readSettings(b.settings);

  const chosen = Array.isArray(b.filaments) ? (b.filaments as Body[]) : [];
  const slotFilaments = new Map<number, Filament | null>();
  for (const slot of info.analysis.slots) {
    const pick = chosen.find((c) => Number(c.slot) === slot.slot);
    const id = pick?.filamentId == null ? null : Number(pick.filamentId);
    const spool = id ? getFilament(id, job?.id) : null;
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

  const free = computeSchedule().printers.get(printer.id);
  const quote = computeQuote({
    analysis: info.analysis,
    printer,
    // On the same printer it keeps its place in the queue.
    availability: free && job?.schedule && printer.id === job.printerId ? { ...free, nextFreeAt: job.schedule.startAt } : free,
    settings,
    quantity,
    slotFilaments,
    app: getMakerSettings(printer.makerId),
    slicerResult: slice.result,
    slicing: { status: slice.status, message: slice.message },
    layers: info.analysis.format === 'gcode' || info.analysis.format === 'gcode.3mf' ? 'file' : slice.status === 'done' ? slice.key : null,
  });
  // Until something changes that matters for the price, what was agreed on stands: the Maker may have
  // corrected it, and their rates may be different by now.
  const kept =
    !!job &&
    printer.id === job.printerId &&
    quantity === job.quantity &&
    JSON.stringify(settings) === JSON.stringify(job.settings) &&
    job.filaments.every((f) => f.filamentId !== null && slotFilaments.get(f.slot)?.id === f.filamentId);
  return {
    upload,
    info,
    printer,
    settings,
    quantity,
    slotFilaments,
    quote: kept ? agreedQuote(job, quote) : quote,
    sliceKey: slice.status === 'done' ? slice.key : null,
    kept,
  };
}

/** The numbers of a request as they were agreed on, in the shape of a quote. */
function agreedQuote(job: Job, q: Quote): Quote {
  const gramsOf = (slot: number) => job.filaments.find((f) => f.slot === slot)?.grams ?? 0;
  return {
    ...q,
    agreed: true,
    source: job.estimateSource,
    approximate: job.approximate,
    slicing: { status: 'none', message: null },
    timeS: job.estTimeS,
    unitTimeS: job.estTimeS / job.quantity,
    grams: job.estGrams,
    meters: q.grams > 0 ? (q.meters * job.estGrams) / q.grams : 0,
    slots: q.slots.map((s) => ({ ...s, grams: gramsOf(s.slot) })),
    cost: { ...job.cost, total: job.price },
    endAt: job.schedule?.endAt ?? q.endAt,
    issues: [],
    canSubmit: true,
  };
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
function ownJob(id: number, res: Response): Job {
  const job = accessibleJob(id, res);
  if (job.userId !== me(res).id) throw forbidden('Only the person who sent this print can do this.');
  return job;
}

const sentJob = (req: Request, res: Response) => ownJob(idParam(req), res);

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

/** Messages waiting for the signed-in person, on requests they sent or received. */
jobsRouter.get('/unread', requireUser, (_req, res) => {
  res.json(unreadThreads(me(res).id));
});

jobsRouter.get('/:id', requireUser, (req, res) => {
  res.json(accessibleJob(idParam(req), res));
});

/** File downloads named "PD12 Title.ext" so the printer's job name can be matched back to this job. */
jobsRouter.get('/:id/download', requireUser, (req, res) => {
  const job = accessibleJob(idParam(req), res);
  if (job.userDeleted) throw notFound('Whoever sent this has deleted their account.');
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

// ---------- create, and change while it waits ----------

/** What the person fills in themselves, apart from what the quote covers. */
function readDetails(b: Body) {
  const sourceUrl = optStr(b.sourceUrl, 'Link', 500);
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) throw badRequest('The link should start with http:// or https://');
  return { title: str(b.title, 'Title', { max: 120 }), notes: optStr(b.notes, 'Notes', 2000), sourceUrl };
}

/** Stops a request that can't be printed like this, or whose price isn't the one the person agreed to. */
function requireAgreed(q: ReturnType<typeof quoteFor>, b: Body): void {
  if (!q.quote.canSubmit) throw badRequest(q.quote.issues.find((i) => i.level === 'error')!.message);
  if (b.expectedTotal !== undefined && Math.abs(Number(b.expectedTotal) - q.quote.cost.total) > 0.005) {
    throw new HttpError(409, 'The price changed while you were looking. Please check the new total and confirm again.');
  }
}

/** The columns a quote fills in. */
const quoteColumns = (q: ReturnType<typeof quoteFor>) => ({
  printer_id: q.printer.id,
  settings: JSON.stringify(q.settings),
  quantity: q.quantity,
  est_time_s: q.quote.timeS,
  est_grams: q.quote.grams,
  estimate_source: q.quote.source,
  cost: JSON.stringify(q.quote.cost),
  price: q.quote.cost.total,
  slice_key: q.sliceKey,
  // Copies of a single plate often go on that plate together, so those count as one print.
  plates: q.quote.plates > 1 ? q.quote.plates * q.quantity : 1,
});

function saveFilaments(jobId: number, q: ReturnType<typeof quoteFor>): void {
  db.prepare('DELETE FROM job_filaments WHERE job_id = ?').run(jobId);
  const ins = db.prepare('INSERT INTO job_filaments (job_id, slot, filament_id, material, color_name, color_hex, grams) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const s of q.quote.slots) {
    const f = q.slotFilaments.get(s.slot)!;
    ins.run(jobId, s.slot, f.id, f.material, f.colorName, f.colorHex, s.grams);
  }
}

/** Sends one of the signed-in person's drafts to the Maker of the printer they picked. */
export function sendRequest(b: Body, res: Response): Job {
  const user = me(res);
  const { title, notes, sourceUrl } = readDetails(b);

  const jobId = tx(() => {
    // Quote inside the transaction so two people can't both claim the last of a spool.
    const q = quoteFor(b, res);
    requireAgreed(q, b);
    const { sql, values } = setClause({
      user_id: user.id,
      maker_id: q.printer.makerId,
      upload_id: q.upload.id,
      title,
      notes,
      source_url: q.info.analysis.makerworld?.url ?? sourceUrl, // a print from MakerWorld links to the picked profile
      // Nobody has to accept their own print.
      accepted_at: q.printer.makerId === user.id ? nowIso() : null,
      ...quoteColumns(q),
    });
    const cols = sql.split(', ').map((c) => c.replace(' = ?', ''));
    const r = db.prepare(`INSERT INTO jobs (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...values);
    const id = Number(r.lastInsertRowid);
    saveFilaments(id, q);
    db.prepare('UPDATE uploads SET draft = NULL, draft_updated_at = NULL WHERE id = ?').run(q.upload.id); // sent: no longer a draft
    return id;
  });
  saveThumbnail(String(b.uploadId), b.thumbnail);
  const job = getJob(jobId)!;
  notifyRequested(job);
  return job;
}

jobsRouter.post('/', requireUser, (req, res) => {
  res.status(201).json(sendRequest(bodyOf(req), res));
});

/** A waiting request the signed-in person sent and may still change. */
function changeable(job: Job): Job {
  if (job.status !== 'queued') throw conflict('Only prints that have not started yet can be changed.');
  if (job.change) throw conflict('Answer the new details first, then you can change your request.');
  return job;
}

/**
 * The person changes their own request while it waits: colours, copies, settings, printer, notes. It
 * keeps its place in the queue and its messages, and the Maker accepts it again. The file or model and
 * the Maker stay the same; for others they send a new request.
 */
jobsRouter.put('/:id', requireUser, (req, res) => {
  const was = changeable(sentJob(req, res));
  const b = bodyOf(req);
  const { title, notes, sourceUrl } = readDetails(b);
  const changed = tx(() => {
    const q = quoteFor({ ...b, jobId: was.id, uploadId: was.uploadId }, res);
    requireAgreed(q, b);
    if (q.kept && title === was.title && notes === was.notes && (!!was.makerworld || sourceUrl === was.sourceUrl)) return false;
    const { sql, values } = setClause({
      title,
      notes,
      source_url: was.makerworld ? undefined : sourceUrl,
      accepted_at: was.maker?.id === was.userId ? was.acceptedAt : null,
      status_note: '',
      updated_at: nowIso(),
      ...(q.kept ? {} : quoteColumns(q)),
    });
    db.prepare(`UPDATE jobs SET ${sql} WHERE id = ?`).run(...values, was.id);
    if (!q.kept) saveFilaments(was.id, q);
    return true;
  });
  const job = getJob(was.id)!;
  if (changed) {
    saveThumbnail(job.uploadId, b.thumbnail);
    notifyEdited(job, was);
  }
  res.json(job);
});

/** "Print again": a new draft with the same file and choices. Answers with the draft's upload id. */
jobsRouter.post('/:id/again', requireUser, (req, res) => {
  const job = sentJob(req, res);
  const upload = ownUpload(job.uploadId, res);
  const id = copyUpload(upload, {
    title: job.title,
    notes: job.notes,
    sourceUrl: job.makerworld ? '' : job.sourceUrl,
    printerId: job.printerId,
    settings: job.settings,
    quantity: job.quantity,
    filaments: job.filaments.map((f) => ({ slot: f.slot, filamentId: f.filamentId })),
  });
  res.status(201).json({ uploadId: id });
});

// ---------- messages ----------

jobsRouter.get('/:id/messages', requireUser, (req, res) => {
  res.json(readThread(accessibleJob(idParam(req), res), me(res).id));
});

jobsRouter.post('/:id/messages', requireUser, (req, res) => {
  const job = accessibleJob(idParam(req), res);
  res.status(201).json(sendMessage(job, me(res).id, str(bodyOf(req).text, 'Message', { max: MESSAGE_MAX })));
});

// ---------- lifecycle ----------

jobsRouter.post('/:id/cancel', requireUser, (req, res) => {
  const job = sentJob(req, res);
  res.json(cancelJob(job, optStr(bodyOf(req).note, 'Note', 500)));
});

jobsRouter.post('/:id/accept', requireMaker, (req, res) => {
  res.json(acceptJob(receivedJob(req, res)));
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
