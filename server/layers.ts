/**
 * The layer preview's data: which plates a sliced file has, and each plate's layers
 * (shared/layers.ts). They're worked out the first time someone looks, one plate at a time, and
 * kept beside the sliced file.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { HttpError, notFound } from './http.ts';
import { zipEntries, type ZipEntry } from './zip.ts';
import type { LayersTask } from './layers-worker.ts';

/** Raise when the same G-code would give another file. */
const VERSION = 1;
const TIMEOUT_MS = 90_000;

const isZip = (file: string) => file.endsWith('.3mf');

function platesIn(file: string): Map<number, ZipEntry> {
  const plates = new Map<number, ZipEntry>();
  for (const e of zipEntries(file)) {
    const m = e.name.match(/^Metadata\/plate_(\d{1,3})\.gcode$/);
    if (m) plates.set(Number(m[1]), e);
  }
  return plates;
}

/** The numbers of the plates a sliced file has G-code for. */
export function platesWithLayers(file: string): number[] {
  if (!isZip(file)) return [1];
  return [...platesIn(file).keys()].sort((a, b) => a - b);
}

const busy = new Map<string, Promise<void>>();
let last: Promise<unknown> = Promise.resolve();

/** The path of a plate's layers (gzipped), after making them if needed. */
export async function layersFile(file: string, plate: number): Promise<string> {
  const dest = path.join(path.dirname(file), `layers-${VERSION}-${plate}.gz`);
  if (fs.existsSync(dest)) return dest;
  let making = busy.get(dest);
  if (!making) {
    const entry = isZip(file) ? platesIn(file).get(plate) : null;
    if (entry === undefined || (entry === null && plate !== 1)) throw notFound('This plate has no layers to show.');
    making = last.then(() => make({ file, entry, dest }));
    last = making.catch(() => {});
    busy.set(dest, making);
    void last.then(() => busy.delete(dest));
  }
  await making;
  return dest;
}

function make(task: LayersTask): Promise<void> {
  const part = `${task.dest}.${crypto.randomUUID()}`;
  const started = Date.now();
  return new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./layers-worker.ts', import.meta.url), {
      workerData: { ...task, dest: part } satisfies LayersTask,
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const fail = (message: string) => {
      fs.rmSync(part, { force: true });
      reject(new HttpError(422, message));
    };
    const timer = setTimeout(() => {
      fail('This print is too detailed to show layer by layer.');
      void worker.terminate();
    }, TIMEOUT_MS);
    worker.on('message', (m: { ok?: true; error?: string }) => {
      if (m.error) return fail(m.error);
      try {
        fs.renameSync(part, task.dest);
        console.log(`[layers] ${path.basename(task.dest)} made in ${Date.now() - started} ms`);
        resolve();
      } catch {
        fail("Couldn't read the layers of this file."); // the draft was deleted meanwhile
      }
    });
    worker.on('error', (err) => {
      console.warn(`[layers] ${err.message}`);
      fail("Couldn't read the layers of this file.");
    });
    worker.on('exit', () => {
      clearTimeout(timer);
      fail("Couldn't read the layers of this file."); // does nothing once it's settled
    });
  });
}
