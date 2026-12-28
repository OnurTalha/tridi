/**
 * Runs the Bambu Studio CLI: finding it, working out the settings for a print, slicing and reading
 * the result. Used by the server and by the helper on another computer (worker.ts), so nothing
 * here touches the database.
 *
 * Three plans:
 *  - model:    STL/OBJ/plain 3MF → flattened machine + process (+ user overrides) + one filament
 *  - project:  Bambu project 3MF for the same printer → slice the project's own settings
 *              (with user overrides written into project_settings.config)
 *  - retarget: Bambu project 3MF for another printer, or with different materials →
 *              flattened machine + process (+ what the designer and the user changed) + one
 *              filament preset per project filament
 */
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { analyzeModel } from '../analysis/index.ts';
import { parseSliceInfo } from '../analysis/threemf.ts';
import type { ProfileLibrary } from './profiles.ts';
import { baseMaterial } from '../../shared/color.ts';
import type { ModelAnalysis, ModelFormat, Printer, PrintSettings, SlicedInfo } from '../../shared/types.ts';

const TIMEOUT_MS = 4 * 60_000;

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

/** Bambu Studio and its printer profiles on this computer, as far as they're found. */
export function findSlicer(configured: string): { bin: string | null; root: string | null; error: string | null } {
  const bin = candidates(configured).find((p) => fs.existsSync(p)) ?? null;
  const root = bin ? profilesRootFor(bin) : null;
  return {
    bin,
    root,
    error: !bin ? 'Bambu Studio was not found. Install it, or set its path in Settings.' : !root ? 'Found the slicer, but not its printer profiles.' : null,
  };
}

/** e.g. "BambuStudio 2.9.2.65". */
export function slicerVersion(bin: string, dataDir: string): Promise<string | null> {
  fs.mkdirSync(dataDir, { recursive: true });
  return new Promise((resolve) => {
    // cwd = dataDir: the CLI drops a result.json in its working directory.
    execFile(bin, ['--datadir', dataDir, '--help'], { timeout: 60_000, cwd: dataDir }, (_err, stdout, stderr) => {
      const m = `${stdout}${stderr}`.match(/(BambuStudio|OrcaSlicer)[- ]?v?(\d+(?:\.\d+)+)/i);
      resolve(m ? `${m[1]} ${m[2]}` : null);
    });
  });
}

// ---------- planning ----------

export interface SliceInput {
  uploadId: string;
  /** Set when the file can be replaced (the 3MF added to a MakerWorld print). */
  fileId?: string;
  /** Only these plates of a project count (1-based); all when missing. */
  plates?: number[];
  format: ModelFormat;
  analysis: ModelAnalysis;
  printer: Pick<Printer, 'name' | 'model' | 'nozzle' | 'bedType'>;
  settings: PrintSettings;
  /** Chosen spool per model slot. */
  spools: Map<number, { material: string; brand: string; colorHex: string } | null>;
}

/** What a helper on another computer gets to slice (a Map doesn't survive JSON). */
export interface SliceTask {
  key: string;
  input: Omit<SliceInput, 'spools'>;
  spools: [number, { material: string; brand: string; colorHex: string } | null][];
}

export interface Plan {
  mode: 'model' | 'project' | 'retarget';
  machine: string | null;
  process: string | null;
  overrides: Record<string, unknown> | null;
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

/** Process settings that belong to a printer or a preset rather than to the design. */
const NOT_CARRIED = new Set(['name', 'inherits', 'from', 'print_settings_id', 'compatible_printers', 'compatible_printers_condition', 'print_extruder_id', 'print_extruder_variant', 'post_process']);

/**
 * What the designer changed from the standard process (brim, speeds, wall order…), for the process
 * of another printer: Bambu Studio's "Transfer" when you switch a project's printer. The project
 * lists the names; its first entry is the process, the others filaments and the machine.
 */
function designerChanges(project: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  const list = project.different_settings_to_system;
  const names = String((Array.isArray(list) ? list[0] : list) ?? '').split(';').map((s) => s.trim());
  const out: Record<string, unknown> = {};
  for (const name of names) {
    const value = project[name];
    if (!name || value === undefined || NOT_CARRIED.has(name)) continue;
    // Printers with two nozzles have a value per nozzle; keep as many as this printer's process has.
    const values = Array.isArray(value) ? value : [value];
    const want = base[name];
    if (values.length === 0) continue;
    if (Array.isArray(want)) out[name] = (want.length ? want : [null]).map((_, i) => values[i] ?? values[0]);
    else out[name] = Array.isArray(value) && want === undefined ? [values[0]] : values[0];
  }
  return out;
}

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(';') : []);

export function planSlice(input: SliceInput, lib: ProfileLibrary, machine: string, original: string): Plan {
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
  const process = lib.processFor(machine, settings.layerHeight);
  const kept = process ? designerChanges(project, lib.flatten(process)) : {};
  return { mode: 'retarget', machine, process, overrides: { ...kept, ...overrides }, filaments, projectEdits: null };
}

// ---------- running ----------

/**
 * Makes per-filament arrays in a Bambu project consistent (mismatched sizes crash the CLI's prime tower code).
 * `target`: the project is switched to a printer with this many nozzles, loaded with these colours.
 */
function normaliseProject(cfg: Record<string, unknown>, target: { nozzles: number; colors: string[] } | null): void {
  const colors = target?.colors ?? null;
  const count = Math.max(arr(cfg.filament_settings_id).length, arr(cfg.filament_type).length, 1);
  const pad = (list: string[], fill: string) => Array.from({ length: count }, (_, i) => list[i] ?? list[list.length - 1] ?? fill);
  cfg.filament_colour = colors ? pad(colors, '#FFFFFF') : pad(arr(cfg.filament_colour), '#FFFFFF');
  // Which nozzle prints each filament.
  if (arr(cfg.filament_map).length !== count || target?.nozzles === 1) cfg.filament_map = Array(count).fill('1');
  // One count × count block per nozzle.
  const flush = arr(cfg.flush_volumes_matrix);
  if (flush.length > 0 && flush.length % (count * count) === 0) {
    if (target) cfg.flush_volumes_matrix = Array.from({ length: target.nozzles }, () => flush.slice(0, count * count)).flat();
  } else {
    cfg.flush_volumes_matrix = Array.from({ length: count * count }, (_, i) => (Math.floor(i / count) === i % count ? '0' : '280'));
  }
  if (arr(cfg.flush_volumes_vector).length !== count * 2) cfg.flush_volumes_vector = Array(count * 2).fill('140');
}

/**
 * A project can name scripts to run after slicing. Files come from anyone who signs up, so those
 * never reach Bambu Studio, whether or not its command line would run them.
 */
function removeScripts(files: Record<string, Uint8Array>): void {
  for (const [name, data] of Object.entries(files)) {
    if (!/^metadata\/[^/]*\.config$/i.test(name)) continue;
    const text = strFromU8(data);
    if (!text.includes('post_process')) continue;
    try {
      const cfg = JSON.parse(text) as Record<string, unknown>;
      delete cfg.post_process;
      files[name] = strToU8(JSON.stringify(cfg, null, 4));
    } catch {
      files[name] = strToU8(text.replace(/^.*post_process.*$/gm, '')); // "; post_process = …" from other slicers
    }
  }
}

export interface SliceJob {
  bin: string;
  lib: ProfileLibrary;
  input: SliceInput;
  plan: Plan;
  /** The uploaded file. */
  original: string;
  /** Our own mesh of it, for files Bambu Studio can't read. May not exist. */
  previewStl: string;
  /** Emptied first; the result is `out.gcode.3mf` in it. */
  dir: string;
  /** Bambu Studio's settings folder for these runs. */
  dataDir: string;
}

export function runSlicer(job: SliceJob): Promise<SlicedInfo> {
  const { bin, lib, input, plan: p, original, previewStl, dir, dataDir } = job;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  // A private data dir keeps the CLI away from the desktop app's config and locks
  // (sharing it with a running Bambu Studio makes the CLI hang).
  fs.mkdirSync(dataDir, { recursive: true });
  // 0 slices every plate. With several picked, all are sliced and only the picked ones counted.
  const plate = input.plates?.length === 1 ? input.plates[0] : 0;
  const args = ['--datadir', dataDir, '--debug', '1', '--slice', String(plate), '--outputdir', dir, '--export-3mf', 'out.gcode.3mf'];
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
  if (input.format === '3mf') {
    const files = unzipSync(fs.readFileSync(original));
    removeScripts(files);
    const cfgRaw = files['Metadata/project_settings.config'];
    if (cfgRaw && p.mode !== 'model') {
      const cfg = JSON.parse(strFromU8(cfgRaw)) as Record<string, unknown>;
      normaliseProject(cfg, p.mode === 'retarget' ? { nozzles: Math.max(1, arr(lib.flatten(p.machine!).nozzle_diameter).length), colors: p.filaments.map((f) => f.color) } : null);
      if (p.projectEdits) Object.assign(cfg, p.projectEdits);
      files['Metadata/project_settings.config'] = strToU8(JSON.stringify(cfg, null, 4));
    }
    inputFile = path.join(dir, 'input.3mf');
    fs.writeFileSync(inputFile, zipSync(files));
  }
  if (p.mode === 'model') args.push('--arrange', '1');

  const attempt = exec(bin, [...args, inputFile], dir, input);
  // Plain 3MFs from other tools are sometimes rejected by Bambu Studio's parser; our own
  // preview STL of the same geometry is a safe fallback for time/filament numbers.
  if (p.mode === 'model' && input.format === '3mf' && fs.existsSync(previewStl)) {
    return attempt.catch((err: Error) => {
      if (!/can ?not be parsed|failed to load|parse/i.test(err.message)) throw err;
      console.warn('[slicer] original 3MF rejected, retrying with the preview mesh');
      return exec(bin, [...args, previewStl], dir, input);
    });
  }
  return attempt;
}

function exec(bin: string, args: string[], dir: string, input: SliceInput): Promise<SlicedInfo> {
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
        resolve(readResult(dir, input));
      } catch (err) {
        if (signal === 'SIGKILL') return reject(new Error('Slicing took too long.'));
        const resultJson = readJson(path.join(dir, 'result.json'));
        const reason = typeof resultJson?.error_string === 'string' && resultJson.error_string !== 'Success.' ? resultJson.error_string : null;
        if (reason) return reject(new Error(`Bambu Studio: ${reason}`));
        if (code === 139 || signal === 'SIGSEGV') return reject(new Error('The slicer crashed on this file.'));
        const lastError = tail.split('\n').reverse().find((l) => /\[error\]/.test(l));
        reject(new Error(lastError ? lastError.replace(/^.*\[error\]\s*/, '').trim() : (err as Error).message));
      } finally {
        // One plain G-code file per plate, which the 3MF already contains.
        for (const f of fs.readdirSync(dir)) if (/^plate_\d+\.gcode$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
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

export function readResult(dir: string, input: Pick<SliceInput, 'printer' | 'plates'>): SlicedInfo {
  const { plates, printer } = input;
  const out = path.join(dir, 'out.gcode.3mf');
  if (!fs.existsSync(out)) throw new Error('The slicer produced no output.');
  const tmp = path.join(dir, 'analysis');
  fs.mkdirSync(tmp, { recursive: true });
  try {
    const a = analyzeModel(out, 'gcode.3mf', tmp);
    if (!a.sliced || !(a.sliced.timeS > 0)) throw new Error('The sliced file has no time estimate.');
    const picked = plates && a.sliced.plates > 1 ? pickedPlates(out, plates) : a.sliced;
    return { ...picked, printerModel: printer.model };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Totals for some of the plates in a sliced file. */
function pickedPlates(file: string, plates: number[]): SlicedInfo {
  const name = 'Metadata/slice_info.config';
  const raw = unzipSync(fs.readFileSync(file), { filter: (f) => f.name === name })[name];
  const info = raw ? parseSliceInfo(strFromU8(raw), plates) : null;
  if (!info || info.plates !== plates.length) throw new Error("The sliced file doesn't have the plates you picked.");
  return info;
}
