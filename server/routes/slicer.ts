// What the slicing helper on another computer talks to (server/slicer/worker.ts), and the owner's switch for it.
import { Router, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requireAdmin } from '../auth.ts';
import { HttpError, bodyOf, notFound, num, optStr } from '../http.ts';
import { MAX_UPLOAD_BYTES } from '../config.ts';
import { uploadDir } from '../repo.ts';
import { extensionFor } from '../analysis/index.ts';
import { readResult } from '../slicer/engine.ts';
import { sliceDir } from '../slicer/store.ts';
import { WORKER_PROTOCOL, claimTask, createWorkerToken, currentTask, finishTask, forgetRemote, isWorkerToken, removeWorker, workerSeen, workerStatus } from '../slicer/remote.ts';
import type { SliceTask } from '../slicer/engine.ts';

export const slicerRouter = Router();

// ---------- owner ----------

slicerRouter.get('/worker', requireAdmin, (_req, res) => {
  res.json(workerStatus());
});

/** Lets a helper in. The token is only ever shown here. */
slicerRouter.post('/worker', requireAdmin, (_req, res) => {
  res.status(201).json({ token: createWorkerToken() });
});

slicerRouter.delete('/worker', requireAdmin, (_req, res) => {
  removeWorker();
  res.json({ ok: true });
});

// ---------- helper ----------

function requireWorker(req: Request, _res: Response, next: NextFunction): void {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !isWorkerToken(token)) throw new HttpError(401, 'This code no longer works. Create a new one in Settings.');
  next();
}

/** Says it's there and asks for work. Answers 204 when there's nothing to slice. */
slicerRouter.post('/claim', requireWorker, async (req, res) => {
  const b = bodyOf(req);
  const outdated = num(b.protocol, 'Protocol', { int: true }) !== WORKER_PROTOCOL;
  const error = outdated ? 'The slicing helper is out of date. Run its setup again.' : optStr(b.error, 'Error', 500) || null;
  workerSeen({ name: optStr(b.name, 'Name', 80), version: optStr(b.version, 'Version', 80) || null, error });
  if (outdated) throw new HttpError(409, error!);
  if (error || b.check === true) return void res.status(204).end();

  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const task = await claimTask(gone.signal);
  if (!task) return void (gone.signal.aborted || res.status(204).end());
  workerSeen();
  const { spools, printer, ...input } = task.input;
  // Only what slicing needs: the printer's address and serial number stay here.
  const { name, model, nozzle, bedType } = printer;
  res.json({ key: task.key, input: { ...input, printer: { name, model, nozzle, bedType } }, spools: [...spools] } satisfies SliceTask);
});

function taskOf(req: Request) {
  const task = currentTask(String(req.params.key));
  workerSeen();
  if (task && !fs.existsSync(uploadDir(task.input.uploadId))) forgetRemote(task.key); // its draft was deleted
  if (!task || !currentTask(task.key)) throw notFound('This print is no longer waiting to be sliced.');
  return task;
}

slicerRouter.get('/tasks/:key/file', requireWorker, (req, res) => {
  const { input } = taskOf(req);
  res.sendFile(path.join(uploadDir(input.uploadId), `original${extensionFor(input.format)}`));
});

/** Still slicing. */
slicerRouter.post('/tasks/:key/alive', requireWorker, (req, res) => {
  taskOf(req);
  res.json({ ok: true });
});

/** The sliced file. Its numbers are read here, the same way as for an uploaded one. */
slicerRouter.put('/tasks/:key/result', requireWorker, async (req, res) => {
  const { key, input } = taskOf(req);
  const dir = sliceDir(input.uploadId, key);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let size = 0;
  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      workerSeen();
      if (size > MAX_UPLOAD_BYTES * 2) cb(new HttpError(413, 'The sliced file is too big to send back.'));
      else cb(null, chunk);
    },
  });
  const part = path.join(dir, 'part');
  try {
    await pipeline(req, limiter, fs.createWriteStream(part));
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
  if (!currentTask(key)) {
    // Dropped while it was being sent.
    fs.rmSync(dir, { recursive: true, force: true });
    throw notFound('This print is no longer waiting to be sliced.');
  }
  fs.renameSync(part, path.join(dir, 'out.gcode.3mf'));
  try {
    finishTask(key, readResult(dir, input.printer.model));
    console.log(`[slicer] ${key} sliced on the other computer`);
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    finishTask(key, err as Error);
  }
  res.json({ ok: true });
});

/** Bambu Studio couldn't slice it. */
slicerRouter.post('/tasks/:key/fail', requireWorker, (req, res) => {
  const { key } = taskOf(req);
  const reason = optStr(bodyOf(req).error, 'Error', 1000) || 'Slicing failed.';
  finishTask(key, new Error(reason));
  console.warn(`[slicer] ${key} failed on the other computer: ${reason}`);
  res.json({ ok: true });
});
