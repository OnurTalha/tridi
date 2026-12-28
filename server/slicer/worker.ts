/**
 * The slicing helper: runs on a computer with Bambu Studio and slices for a Tridi server elsewhere.
 * `npm run slicer:setup` (scripts/slicer-setup.ts) bundles it into one file and keeps it running.
 *
 * It only makes outgoing requests: it asks the server for a print, downloads the file, slices it
 * and sends the result back. Nothing is kept here afterwards.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { analyzeModel, extensionFor } from '../analysis/index.ts';
import { findSlicer, planSlice, runSlicer, slicerVersion, type SliceTask } from './engine.ts';
import { loadProfiles } from './profiles.ts';

/** Must match remote.ts. */
const PROTOCOL = 1;
const ALIVE_EVERY_MS = 10_000;

export interface WorkerConfig {
  /** The Tridi server, e.g. https://triditr.com. */
  url: string;
  token: string;
  /** Only when Bambu Studio isn't where it's usually installed. */
  slicerPath?: string;
}

/** The server said no, as opposed to not being reachable. */
class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const home = import.meta.dirname; // the setup puts this file, bundled, next to its config.json
const work = path.join(home, 'work');
const slicerData = path.join(home, 'slicer-data');
const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readConfig(): WorkerConfig {
  return JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as WorkerConfig;
}

async function call(cfg: WorkerConfig, route: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<Response> {
  const res = await fetch(`${cfg.url}/api/slicer${route}`, {
    ...init,
    headers: { authorization: `Bearer ${cfg.token}`, ...init.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.ok) return res;
  const body = await res.text();
  let message = `The server answered ${res.status}.`;
  try {
    message = (JSON.parse(body) as { error?: string }).error ?? message;
  } catch {
    // Not from Tridi: a proxy in front of it, or another site.
  }
  throw new Refused(res.status, message);
}

const post = (cfg: WorkerConfig, route: string, body: unknown) =>
  call(cfg, route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Bambu Studio is looked up each time, so installing or updating it needs no restart. */
async function whoAmI(cfg: WorkerConfig) {
  const slicer = findSlicer(cfg.slicerPath ?? '');
  const version = slicer.bin ? await slicerVersion(slicer.bin, slicerData) : null;
  return { protocol: PROTOCOL, name: os.hostname().replace(/\.local$/, ''), version, error: slicer.error };
}

async function slice(cfg: WorkerConfig, task: SliceTask): Promise<void> {
  const dir = path.join(work, task.key);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const alive = setInterval(() => void call(cfg, `/tasks/${task.key}/alive`, { method: 'POST' }).catch(() => {}), ALIVE_EVERY_MS);
  const started = Date.now();
  try {
    const input = { ...task.input, spools: new Map(task.spools) };
    const original = path.join(dir, `original${extensionFor(input.format)}`);
    const file = await call(cfg, `/tasks/${task.key}/file`, {}, 10 * 60_000);
    await pipeline(Readable.fromWeb(file.body as ReadableStream), fs.createWriteStream(original));

    const out = path.join(dir, 'out');
    try {
      const { bin, root, error } = findSlicer(cfg.slicerPath ?? '');
      if (!bin || !root) throw new Error(error!);
      const lib = loadProfiles(root);
      const machine = lib.machineFor(input.printer.model, input.printer.nozzle);
      const plan = machine ? planSlice(input, lib, machine, original) : null;
      if (!plan || (plan.mode !== 'project' && (!plan.process || plan.filaments.length === 0))) throw new Error('No matching slicer profiles for this printer.');
      // Writes preview.stl, the fallback for plain 3MF files Bambu Studio can't read.
      if (input.format === '3mf' && plan.mode === 'model') analyzeModel(original, input.format, dir);
      await runSlicer({ bin, lib, input, plan, original, previewStl: path.join(dir, 'preview.stl'), dir: out, dataDir: slicerData });
    } catch (err) {
      const message = (err as Error).message || 'Slicing failed.';
      log(`${task.key} failed: ${message}`);
      await post(cfg, `/tasks/${task.key}/fail`, { error: message.slice(0, 1000) });
      return;
    }

    const result = await fs.openAsBlob(path.join(out, 'out.gcode.3mf'));
    try {
      await call(cfg, `/tasks/${task.key}/result`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: result }, 10 * 60_000);
    } catch (err) {
      if (!(err instanceof Refused) || err.status !== 413) throw err;
      await post(cfg, `/tasks/${task.key}/fail`, { error: 'The sliced file is too big to send back.' });
      return;
    }
    log(`${task.key} sliced in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  } catch (err) {
    // Not wanted any more: the draft was deleted, or its settings changed.
    if (!(err instanceof Refused) || err.status !== 404) throw err;
    log(`${task.key} dropped: ${err.message}`);
  } finally {
    clearInterval(alive);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Asks the server whether it would let this computer in, for the setup. Throws if not. */
async function check(cfg: WorkerConfig): Promise<void> {
  const me = await whoAmI(cfg);
  if (me.error) throw new Error(me.error);
  await post(cfg, '/claim', { ...me, check: true });
  console.log(`Connected to ${cfg.url} as ${me.name}, with ${me.version ?? 'Bambu Studio'}.`);
}

async function main(): Promise<void> {
  if (process.argv.includes('--check')) return check(readConfig());
  fs.rmSync(work, { recursive: true, force: true }); // left over from a crash
  log('Started.');
  let trouble = '';
  let me = await whoAmI(readConfig());
  let checkedAt = Date.now();
  for (;;) {
    try {
      const cfg = readConfig();
      if (me.error || Date.now() - checkedAt > 10 * 60_000) {
        me = await whoAmI(cfg);
        checkedAt = Date.now();
      }
      const res = await post(cfg, '/claim', me);
      if (trouble) log('Connected again.');
      trouble = '';
      if (res.status === 200) await slice(cfg, (await res.json()) as SliceTask);
      else if (me.error) await sleep(30_000);
    } catch (err) {
      const e = err as Error & { cause?: Error };
      const message = e.cause?.message ? `${e.message}: ${e.cause.message}` : e.message;
      if (message !== trouble) log(message); // once, not every few seconds while it's away
      trouble = message;
      // A code that was replaced or an old helper won't fix itself: ask less often.
      await sleep(err instanceof Refused && (err.status === 401 || err.status === 409) ? 60_000 : 5_000);
    }
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
