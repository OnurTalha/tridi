/**
 * Server-side slicing with the Bambu Studio CLI, for exact time and filament numbers.
 *
 * Three plans:
 *  - model:    STL/OBJ/plain 3MF → flattened machine + process (+ user overrides) + one filament
 *  - project:  Bambu project 3MF for the same printer → slice the project's own settings
 *              (with user overrides written into project_settings.config)
 *  - retarget: Bambu project 3MF for another printer, or with different materials →
 *              flattened machine + process + one filament preset per project filament
 *
 * Results are cached per configuration in the `slices` table; slicing runs in the
 * background one job at a time, and newer requests for an upload replace queued ones.
 */
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { db, nowIso } from '../db.ts';
import { DATA_DIR } from '../config.ts';
import { getSettings } from '../settings.ts';
import { uploadDir } from '../repo.ts';
import { analyzeModel, extensionFor } from '../analysis/index.ts';
import { loadProfiles, type ProfileLibrary } from './profiles.ts';
import { baseMaterial } from '../../shared/color.ts';
import type { ModelAnalysis, ModelFormat, Printer, PrintSettings, SlicedInfo, SlicerStatus, SliceStatus } from '../../shared/types.ts';

const TIMEOUT_MS = 4 * 60_000;
const PLAN_VERSION = 1;

// ---------- detection ----------

function candidates(configured: string): string[] {
  const home = os.homedir();
  return [
    configured,
    process.env.SLICER_PATH ?? '',
    '/Applications/BambuStudio.app/Contents/MacOS/BambuStudio',
    path.join(home, 'Applications/BambuStudio.app/Contents/MacOS/BambuStudio'),
    '/usr/bin/bambu-studio',
    '/usr/local/bin/bambu-studio',
    '/opt/bambu-studio/bin/bambu-studio',
  ].filter(Boolean);
}

function profilesRootFor(bin: string): string | null {
  const roots = [
    process.env.SLICER_PROFILES ?? '',
    path.resolve(path.dirname(bin), '../Resources/profiles'), // macOS app bundle
    path.resolve(path.dirname(bin), '../resources/profiles'), // Linux AppImage (extracted)
    path.resolve(path.dirname(bin), '../share/BambuStudio/profiles'),
  ].filter(Boolean);
  return roots.find((r) => fs.existsSync(path.join(r, 'BBL.json'))) ?? null;
}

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
  const bin = candidates(slicerPath).find((p) => fs.existsSync(p)) ?? null;
  const root = bin ? profilesRootFor(bin) : null;
  status = {
    available: !!bin && !!root,
    path: bin,
    version: null,
    error: !bin ? 'Bambu Studio was not found. Install it, or set its path in Settings.' : !root ? 'Found the slicer, but not its printer profiles.' : null,
    root,
    checkedFor: slicerPath,
  };
  if (bin) {
    const current = status;
    const dataDir = path.join(DATA_DIR, 'slicer-data');
    fs.mkdirSync(dataDir, { recursive: true });
    // cwd = dataDir: the CLI drops a result.json in its working directory.
    execFile(bin, ['--datadir', dataDir, '--help'], { timeout: 60_000, cwd: dataDir }, (_err, stdout, stderr) => {
      const m = `${stdout}${stderr}`.match(/(BambuStudio|OrcaSlicer)[- ]?v?(\d+(?:\.\d+)+)/i);
      if (m) current.version = `${m[1]} ${m[2]}`;
    });
  }
  return slicerStatus();
}

function library(): ProfileLibrary | null {
  slicerStatus();
  return status?.root ? loadProfiles(status.root) : null;
}

// ---------- planning ----------

export interface SliceInput {
  uploadId: string;
  format: ModelFormat;
  analysis: ModelAnalysis;
  printer: Printer;
  settings: PrintSettings;
  /** Chosen spool per model slot. */
  spools: Map<number, { material: string; brand: string; colorHex: string } | null>;
}

interface Plan {
  mode: 'model' | 'project' | 'retarget';
  machine: string | null;
  process: string | null;
  overrides: Record<string, string> | null;
  filaments: { preset: string; color: string }[];
  projectEdits: Record<string, string> | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function userOverrides(s: PrintSettings, bedType: string): Record<string, string> {
  return {
    layer_height: String(s.layerHeight),
    sparse_infill_density: `${s.infill}%`,
    // At 100% Bambu Studio only accepts the solid-fill patterns and the CLI rejects the rest
    // ("Invalid parameter value(s)"); its app switches to rectilinear ("zig-zag") the same way.
    ...(s.infill >= 100 ? { sparse_infill_pattern: 'zig-zag' } : {}),
    wall_loops: String(s.walls),
    enable_support: s.supports ? '1' : '0',
    curr_bed_type: bedType,
  };
}

function readProjectSettings(file: string): Record<string, unknown> | null {
  try {
    const files = unzipSync(fs.readFileSync(file), { filter: (f) => f.name === 'Metadata/project_settings.config' });
    const raw = files['Metadata/project_settings.config'];
    return raw ? (JSON.parse(strFromU8(raw)) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(';') : []);

function plan(input: SliceInput, lib: ProfileLibrary, machine: string, original: string): Plan {
  const { analysis, settings, printer } = input;
  const overrides = userOverrides(settings, printer.bedType);
  const spoolFor = (slot: number) => input.spools.get(slot) ?? null;

  const project = analysis.format === '3mf' && analysis.project ? readProjectSettings(original) : null;
  if (!project) {
    const spool = spoolFor(analysis.slots[0]?.slot ?? 1);
    const preset = lib.filamentFor(machine, spool?.material ?? 'PLA', spool?.brand ?? '');
    return {
      mode: 'model',
      machine,
      process: lib.processFor(machine, settings.layerHeight),
      overrides,
      filaments: preset ? [{ preset, color: spool?.colorHex ?? '#FFFFFF' }] : [],
      projectEdits: null,
    };
  }

  const p = analysis.project!;
  const changed =
    Math.abs((p.layerHeight ?? settings.layerHeight) - settings.layerHeight) > 1e-6 ||
    (p.infill ?? settings.infill) !== settings.infill ||
    (p.walls ?? settings.walls) !== settings.walls ||
    (p.supports ?? settings.supports) !== settings.supports;
  const types = arr(project.filament_type);
  const count = Math.max(arr(project.filament_settings_id).length, types.length, 1);
  const samePrinter = !!p.printerModel && norm(p.printerModel) === norm(printer.model);
  const materialsMatch = analysis.slots.every((s) => {
    const spool = spoolFor(s.slot);
    const want = types[s.slot - 1];
    return !spool || !want || baseMaterial(spool.material) === baseMaterial(want);
  });

  if (samePrinter && materialsMatch) {
    // Keep the designer's settings; only apply what the user changed, plus the owner's actual plate.
    const projectEdits = changed ? overrides : { curr_bed_type: printer.bedType };
    return { mode: 'project', machine: null, process: null, overrides: null, filaments: [], projectEdits };
  }

  const colors = arr(project.filament_colour);
  const filaments: Plan['filaments'] = [];
  for (let i = 1; i <= count; i++) {
    const spool = spoolFor(i);
    const preset = spool ? lib.filamentFor(machine, spool.material, spool.brand) : lib.filamentFor(machine, types[i - 1] ?? 'PLA');
    if (preset) filaments.push({ preset, color: spool?.colorHex ?? colors[i - 1] ?? '#FFFFFF' });
  }
  return { mode: 'retarget', machine, process: lib.processFor(machine, settings.layerHeight), overrides, filaments, projectEdits: null };
}

// ---------- queue ----------

interface Task {
  key: string;
  uploadId: string;
  input: SliceInput;
  plan: Plan;
}

const queue: Task[] = [];
let running: string | null = null;

export interface SliceLookup {
  status: SliceStatus;
  message: string | null;
  result: SlicedInfo | null;
  key: string | null;
}

/** Returns the cached slice for this configuration, or queues one. */
export function sliceFor(input: SliceInput): SliceLookup {
  const none = (message: string | null = null): SliceLookup => ({ status: 'none', message, result: null, key: null });
  if (!getSettings().slicerEnabled) return none();
  if (input.format === 'gcode' || input.format === 'gcode.3mf' || input.format === 'makerworld') return none();
  const lib = library();
  if (!lib) return none();
  const machine = lib.machineFor(input.printer.model, input.printer.nozzle);
  if (!machine) return none(`No Bambu Studio profile for “${input.printer.model || input.printer.name}”, so numbers are estimated.`);

  const original = path.join(uploadDir(input.uploadId), `original${extensionFor(input.format)}`);
  let p: Plan;
  try {
    p = plan(input, lib, machine, original);
  } catch (err) {
    return { status: 'failed', message: (err as Error).message, result: null, key: null };
  }
  if (p.mode !== 'project' && (!p.process || p.filaments.length === 0)) return none('No matching slicer profiles for this printer.');

  const key = crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        v: PLAN_VERSION,
        upload: input.uploadId,
        printer: input.printer.model,
        nozzle: input.printer.nozzle,
        plan: { ...p, filaments: p.filaments.map((f) => f.preset) },
      }),
    )
    .digest('hex')
    .slice(0, 20);

  const row = db.prepare('SELECT status, error, result FROM slices WHERE key = ?').get(key) as { status: SliceStatus; error: string; result: string | null } | undefined;
  if (row) {
    return {
      status: row.status,
      message: row.status === 'failed' ? row.error : null,
      result: row.status === 'done' && row.result ? (JSON.parse(row.result) as SlicedInfo) : null,
      key,
    };
  }

  // Newer settings for the same upload replace anything still waiting.
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].uploadId === input.uploadId) {
      db.prepare("DELETE FROM slices WHERE key = ? AND status = 'queued'").run(queue[i].key);
      queue.splice(i, 1);
    }
  }
  db.prepare("INSERT INTO slices (key, upload_id, status) VALUES (?, ?, 'queued')").run(key, input.uploadId);
  queue.push({ key, uploadId: input.uploadId, input, plan: p });
  setImmediate(pump);
  return { status: 'queued', message: null, result: null, key };
}

export function slicedFilePath(uploadId: string, key: string): string {
  return path.join(uploadDir(uploadId), 'slices', key, 'out.gcode.3mf');
}

async function pump(): Promise<void> {
  if (running) return;
  const task = queue.shift();
  if (!task) return;
  running = task.key;
  db.prepare("UPDATE slices SET status = 'running' WHERE key = ?").run(task.key);
  const started = Date.now();
  try {
    const result = await run(task);
    db.prepare("UPDATE slices SET status = 'done', result = ?, finished_at = ? WHERE key = ?").run(JSON.stringify(result), nowIso(), task.key);
    console.log(`[slicer] ${task.plan.mode} slice ${task.key} done in ${Date.now() - started} ms`);
  } catch (err) {
    const msg = (err as Error).message || 'Slicing failed.';
    db.prepare("UPDATE slices SET status = 'failed', error = ?, finished_at = ? WHERE key = ?").run(msg, nowIso(), task.key);
    console.warn(`[slicer] ${task.key} failed: ${msg}`);
  } finally {
    running = null;
    setImmediate(pump);
  }
}

/** Makes per-filament arrays in a Bambu project consistent (mismatched sizes crash the CLI's prime tower code). */
function normaliseProject(cfg: Record<string, unknown>, colors: string[] | null): void {
  const count = Math.max(arr(cfg.filament_settings_id).length, arr(cfg.filament_type).length, 1);
  const pad = (list: string[], fill: string) => Array.from({ length: count }, (_, i) => list[i] ?? list[list.length - 1] ?? fill);
  cfg.filament_colour = colors ? pad(colors, '#FFFFFF') : pad(arr(cfg.filament_colour), '#FFFFFF');
  if (arr(cfg.filament_map).length !== count) cfg.filament_map = Array(count).fill('1');
  if (arr(cfg.flush_volumes_matrix).length !== count * count) {
    cfg.flush_volumes_matrix = Array.from({ length: count * count }, (_, i) => (Math.floor(i / count) === i % count ? '0' : '280'));
  }
  if (arr(cfg.flush_volumes_vector).length !== count * 2) cfg.flush_volumes_vector = Array(count * 2).fill('140');
}

function run(task: Task): Promise<SlicedInfo> {
  const { input, plan: p, key } = task;
  const bin = slicerStatus().path!;
  const lib = library()!;
  const dir = path.join(uploadDir(input.uploadId), 'slices', key);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const original = path.join(uploadDir(input.uploadId), `original${extensionFor(input.format)}`);

  // A private data dir keeps the CLI away from the desktop app's config and locks
  // (sharing it with a running Bambu Studio makes the CLI hang).
  const dataDir = path.join(DATA_DIR, 'slicer-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const args = ['--datadir', dataDir, '--debug', '1', '--slice', '0', '--outputdir', dir, '--export-3mf', 'out.gcode.3mf'];
  if (p.machine && p.process) {
    fs.writeFileSync(path.join(dir, 'machine.json'), JSON.stringify(lib.flatten(p.machine)));
    fs.writeFileSync(path.join(dir, 'process.json'), JSON.stringify({ ...lib.flatten(p.process), ...p.overrides }));
    args.push('--load-settings', `${path.join(dir, 'machine.json')};${path.join(dir, 'process.json')}`);
    const files = p.filaments.map((f, i) => {
      const file = path.join(dir, `filament_${i + 1}.json`);
      fs.writeFileSync(file, JSON.stringify({ ...lib.flatten(f.preset), filament_colour: [f.color], filament_map: ['1'] }));
      return file;
    });
    args.push('--load-filaments', files.join(';'));
  }

  let inputFile = original;
  if (input.format === '3mf' && p.mode !== 'model') {
    const files = unzipSync(fs.readFileSync(original));
    const cfgRaw = files['Metadata/project_settings.config'];
    if (cfgRaw) {
      const cfg = JSON.parse(strFromU8(cfgRaw)) as Record<string, unknown>;
      normaliseProject(cfg, p.mode === 'retarget' ? p.filaments.map((f) => f.color) : null);
      if (p.projectEdits) Object.assign(cfg, p.projectEdits);
      files['Metadata/project_settings.config'] = strToU8(JSON.stringify(cfg, null, 4));
    }
    inputFile = path.join(dir, 'input.3mf');
    fs.writeFileSync(inputFile, zipSync(files));
  }
  if (p.mode === 'model') args.push('--arrange', '1');

  const attempt = exec(bin, [...args, inputFile], dir, input.printer.model);
  // Plain 3MFs from other tools are sometimes rejected by Bambu Studio's parser; our own
  // preview STL of the same geometry is a safe fallback for time/filament numbers.
  const previewStl = path.join(uploadDir(input.uploadId), 'preview.stl');
  if (p.mode === 'model' && input.format === '3mf' && fs.existsSync(previewStl)) {
    return attempt.catch((err: Error) => {
      if (!/can ?not be parsed|failed to load|parse/i.test(err.message)) throw err;
      console.warn('[slicer] original 3MF rejected, retrying with the preview mesh');
      return exec(bin, [...args, previewStl], dir, input.printer.model);
    });
  }
  return attempt;
}

function exec(bin: string, args: string[], dir: string, printerModel: string): Promise<SlicedInfo> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (b: Buffer) => {
      tail = (tail + b.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not start the slicer: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      try {
        resolve(readResult(dir, printerModel));
      } catch (err) {
        if (signal === 'SIGKILL') return reject(new Error('Slicing took too long.'));
        const resultJson = readJson(path.join(dir, 'result.json'));
        const reason = typeof resultJson?.error_string === 'string' && resultJson.error_string !== 'Success.' ? resultJson.error_string : null;
        if (reason) return reject(new Error(`Bambu Studio: ${reason}`));
        if (code === 139 || signal === 'SIGSEGV') return reject(new Error('The slicer crashed on this file.'));
        const lastError = tail.split('\n').reverse().find((l) => /\[error\]/.test(l));
        reject(new Error(lastError ? lastError.replace(/^.*\[error\]\s*/, '').trim() : (err as Error).message));
      } finally {
        fs.rmSync(path.join(dir, 'plate_1.gcode'), { force: true });
      }
    });
  });
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readResult(dir: string, printerModel: string): SlicedInfo {
  const out = path.join(dir, 'out.gcode.3mf');
  if (!fs.existsSync(out)) throw new Error('The slicer produced no output.');
  const tmp = path.join(dir, 'analysis');
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const a = analyzeModel(out, 'gcode.3mf', tmp);
    if (!a.sliced || !(a.sliced.timeS > 0)) throw new Error('The sliced file has no time estimate.');
    return { ...a.sliced, printerModel };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Forget unfinished slices from a previous run. */
export function resetSliceQueue(): void {
  db.prepare("DELETE FROM slices WHERE status IN ('queued', 'running')").run();
}
