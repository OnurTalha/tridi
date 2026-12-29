// Turns one plate's G-code into the layer preview's file. Runs in its own thread (layers.ts): a big print takes seconds.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import { readToolpaths } from './analysis/toolpaths.ts';
import { openEntry, type ZipEntry } from './zip.ts';
import { encodeLayers } from '../shared/layers.ts';

export interface LayersTask {
  /** The G-code file, or the ZIP that `entry` is in. */
  file: string;
  entry: ZipEntry | null;
  dest: string;
}

const { file, entry, dest } = workerData as LayersTask;
try {
  const layers = await readToolpaths(entry ? openEntry(file, entry) : fs.createReadStream(file, { highWaterMark: 1 << 20 }));
  fs.writeFileSync(dest, zlib.gzipSync(encodeLayers(layers)));
  parentPort!.postMessage({ ok: true });
} catch (err) {
  parentPort!.postMessage({ error: (err as Error).message });
}
