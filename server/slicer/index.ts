/**
 * Exact time and filament numbers by slicing uploads with Bambu Studio: on this computer
 * (engine.ts), or on another one that runs the helper (remote.ts, worker.ts).
 *
 * Results are cached per configuration in the `slices` table; slicing runs in the background
 * one job at a time, and newer requests for an upload replace queued ones.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { db } from '../db.ts';
import { DATA_DIR } from '../config.ts';
import { getSettings } from '../settings.ts';
import { uploadDir } from '../repo.ts';
import { extensionFor } from '../analysis/index.ts';
import { loadProfiles, type ProfileLibrary } from './profiles.ts';
import { findSlicer, planSlice, runSlicer, slicerVersion, type Plan, type SliceInput } from './engine.ts';
import { dropSlice, finishSlice, sliceDir, startSlice } from './store.ts';
import { enqueueRemote, forgetRemote, workerConfigured, workerOnline } from './remote.ts';
import type { SlicedInfo, SlicerStatus, SliceStatus } from '../../shared/types.ts';

/** Raise when the same print would be sliced differently, so earlier results aren't used. */
const PLAN_VERSION = 2;
const SLICER_DATA = path.join(DATA_DIR, 'slicer-data');

// ---------- Bambu Studio on this computer ----------

let status: (SlicerStatus & { root: string | null; checkedFor: string }) | null = null;

/** Bambu Studio's resources/profiles folder, if Bambu Studio was found. */
export function slicerProfilesRoot(): string | null {
  slicerStatus();
  return status?.root ?? null;
}

export function slicerStatus(): SlicerStatus {
  const { slicerPath } = getSettings();
  if (status && status.checkedFor === slicerPath) {
    const { root: _r, checkedFor: _c, ...rest } = status;
    return rest;
  }
  const { bin, root, error } = findSlicer(slicerPath);
  const current = { available: !!bin && !!root, path: bin, version: null as string | null, error, root, checkedFor: slicerPath };
  status = current;
  if (bin) void slicerVersion(bin, SLICER_DATA).then((v) => (current.version = v));
  return slicerStatus();
}

function library(): ProfileLibrary | null {
  slicerStatus();
  return status?.root ? loadProfiles(status.root) : null;
}

/** Whether anything can be sliced: Bambu Studio is here or on another computer (which may be off right now). */
export const slicingAvailable = () => getSettings().slicerEnabled && (workerConfigured() || slicerStatus().available);

// ---------- lookup ----------

export interface SliceLookup {
  status: SliceStatus;
  message: string | null;
  result: SlicedInfo | null;
  key: string | null;
}

const none = (message: string | null = null): SliceLookup => ({ status: 'none', message, result: null, key: null });
const hash = (v: unknown) => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 20);

function cached(key: string): SliceLookup | null {
  const row = db.prepare('SELECT status, error, result FROM slices WHERE key = ?').get(key) as { status: SliceStatus; error: string; result: string | null } | undefined;
  if (!row) return null;
  return {
    status: row.status,
    message: row.status === 'failed' ? row.error : null,
    result: row.status === 'done' && row.result ? (JSON.parse(row.result) as SlicedInfo) : null,
    key,
  };
}

/** Returns the cached slice for this configuration, or queues one. */
export function sliceFor(input: SliceInput): SliceLookup {
  if (!getSettings().slicerEnabled) return none();
  if (input.format === 'gcode' || input.format === 'gcode.3mf' || input.format === 'makerworld') return none();
  if (workerConfigured()) {
    const there = remoteSlice(input);
    if (there) return there;
  }
  return localSlice(input);
}

/** On the computer with the helper. Null while it's away and hasn't sliced this before. */
function remoteSlice(input: SliceInput): SliceLookup | null {
  const { printer } = input;
  // The settings are worked out over there, so the key is everything they depend on.
  const key = hash({
    v: PLAN_VERSION,
    remote: true,
    upload: input.uploadId,
    file: input.fileId,
    plates: input.plates,
    printer: [printer.model, printer.nozzle, printer.bedType],
    settings: input.settings,
    spools: [...input.spools].map(([slot, s]) => [slot, s && [s.material, s.brand]]),
  });
  const found = cached(key);
  const pending = found?.status === 'queued' || found?.status === 'running';
  if (found && !pending) return found;
  if (!workerOnline()) {
    // Don't leave anyone waiting for a computer that's off.
    if (pending) forgetRemote(key);
    return null;
  }
  if (found) return found;
  enqueueRemote(key, input);
  return { status: 'queued', message: null, result: null, key };
}

function localSlice(input: SliceInput): SliceLookup {
  const lib = library();
  if (!lib) return none();
  const machine = lib.machineFor(input.printer.model, input.printer.nozzle);
  if (!machine) return none(`No Bambu Studio profile for “${input.printer.model || input.printer.name}”, so numbers are estimated.`);

  let p: Plan;
  try {
    p = planSlice(input, lib, machine, originalFile(input));
  } catch (err) {
    return { status: 'failed', message: (err as Error).message, result: null, key: null };
  }
  if (p.mode !== 'project' && (!p.process || p.filaments.length === 0)) return none('No matching slicer profiles for this printer.');

  const key = hash({
    v: PLAN_VERSION,
    upload: input.uploadId,
    file: input.fileId,
    plates: input.plates,
    printer: input.printer.model,
    nozzle: input.printer.nozzle,
    plan: { ...p, filaments: p.filaments.map((f) => f.preset) },
  });
  const found = cached(key);
  if (found) return found;

  // Newer settings for the same upload replace anything still waiting.
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].input.uploadId === input.uploadId) {
      dropSlice(queue[i].key);
      queue.splice(i, 1);
    }
  }
  startSlice(key, input.uploadId);
  queue.push({ key, input, plan: p });
  setImmediate(pump);
  return { status: 'queued', message: null, result: null, key };
}

const originalFile = (input: SliceInput) => path.join(uploadDir(input.uploadId), `original${extensionFor(input.format)}`);

export function slicedFilePath(uploadId: string, key: string): string {
  return path.join(sliceDir(uploadId, key), 'out.gcode.3mf');
}

// ---------- queue for this computer ----------

interface Task {
  key: string;
  input: SliceInput;
  plan: Plan;
}

const queue: Task[] = [];
let running: string | null = null;

async function pump(): Promise<void> {
  if (running) return;
  const task = queue.shift();
  if (!task) return;
  running = task.key;
  db.prepare("UPDATE slices SET status = 'running' WHERE key = ?").run(task.key);
  const started = Date.now();
  try {
    const { input, plan } = task;
    const result = await runSlicer({
      bin: slicerStatus().path!,
      lib: library()!,
      input,
      plan,
      original: originalFile(input),
      previewStl: path.join(uploadDir(input.uploadId), 'preview.stl'),
      dir: sliceDir(input.uploadId, task.key),
      dataDir: SLICER_DATA,
    });
    finishSlice(task.key, result);
    console.log(`[slicer] ${plan.mode} slice ${task.key} done in ${Date.now() - started} ms`);
  } catch (err) {
    const msg = (err as Error).message || 'Slicing failed.';
    finishSlice(task.key, new Error(msg));
    console.warn(`[slicer] ${task.key} failed: ${msg}`);
  } finally {
    running = null;
    setImmediate(pump);
  }
}

/** Forget unfinished slices from a previous run. */
export function resetSliceQueue(): void {
  db.prepare("DELETE FROM slices WHERE status IN ('queued', 'running')").run();
}
