/**
 * Reads Bambu Studio's bundled system profiles and produces fully "flattened" presets.
 *
 * The CLI does not resolve `inherits`/`include` for presets passed with --load-settings,
 * so we merge each chain ourselves (parent → includes → own keys) and write the result
 * as standalone JSON files.
 */
import fs from 'node:fs';
import path from 'node:path';

type Preset = Record<string, unknown>;

interface Entry {
  name: string;
  file: string;
  vendor: string;
  category: 'machine' | 'process' | 'filament';
}

export interface ProfileLibrary {
  root: string;
  byName: Map<string, Entry>;
  flatten(name: string): Preset;
  /** Machine preset for a printer model and nozzle, e.g. ("Bambu Lab A1", 0.4) -> "Bambu Lab A1 0.4 nozzle". */
  machineFor(model: string, nozzle: number): string | null;
  /** Closest process preset for a layer height that is compatible with the machine. */
  processFor(machine: string, layerHeight: number): string | null;
  /** Best filament preset for a spool's material/brand on this machine. */
  filamentFor(machine: string, material: string, brand?: string): string | null;
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);

let cached: ProfileLibrary | null = null;
let cachedRoot = '';

export function loadProfiles(root: string): ProfileLibrary {
  if (cached && cachedRoot === root) return cached;
  // Base presets like "fdm_process_common" exist in every vendor folder with different
  // values, so names are resolved per vendor (Bambu's "BBL" first for top-level lookups).
  const byVendor = new Map<string, Map<string, Entry>>();
  const byName = new Map<string, Entry>();
  const vendorFiles = fs
    .readdirSync(root)
    .filter((f) => f.endsWith('.json'))
    .sort((a, b) => (a === 'BBL.json' ? -1 : b === 'BBL.json' ? 1 : a.localeCompare(b)));
  for (const vendorFile of vendorFiles) {
    let vendor: Record<string, unknown>;
    try {
      vendor = JSON.parse(fs.readFileSync(path.join(root, vendorFile), 'utf8'));
    } catch {
      continue;
    }
    const vendorName = vendorFile.replace(/\.json$/, '');
    const dir = path.join(root, vendorName);
    const own = new Map<string, Entry>();
    byVendor.set(vendorName, own);
    const lists: [string, Entry['category']][] = [
      ['machine_list', 'machine'],
      ['process_list', 'process'],
      ['filament_list', 'filament'],
    ];
    for (const [key, category] of lists) {
      for (const e of (vendor[key] as { name: string; sub_path: string }[] | undefined) ?? []) {
        const entry: Entry = { name: e.name, file: path.join(dir, e.sub_path), vendor: vendorName, category };
        if (!own.has(e.name)) own.set(e.name, entry);
        if (!byName.has(e.name)) byName.set(e.name, entry);
      }
    }
  }

  const lookup = (name: string, vendor?: string): Entry | undefined => (vendor && byVendor.get(vendor)?.get(name)) || byName.get(name);

  const rawCache = new Map<string, Preset>();
  const readEntry = (e: Entry): Preset | null => {
    if (rawCache.has(e.file)) return rawCache.get(e.file)!;
    try {
      const p = JSON.parse(fs.readFileSync(e.file, 'utf8')) as Preset;
      rawCache.set(e.file, p);
      return p;
    } catch {
      return null;
    }
  };
  const raw = (name: string): Preset | null => {
    const e = byName.get(name);
    return e ? readEntry(e) : null;
  };

  const flattenEntry = (e: Entry, depth: number): Preset => {
    const self = readEntry(e);
    if (!self) throw new Error(`Slicer profile "${e.name}" could not be read.`);
    if (depth > 24) throw new Error(`Profile inheritance too deep at "${e.name}".`);
    const parent = (n: string) => {
      const p = lookup(n, e.vendor);
      if (!p) throw new Error(`Slicer profile "${n}" (parent of "${e.name}") not found.`);
      return flattenEntry(p, depth + 1);
    };
    let out: Preset = typeof self.inherits === 'string' && self.inherits ? parent(self.inherits) : {};
    for (const inc of listOf(self.include)) out = { ...out, ...parent(inc) };
    out = { ...out, ...self };
    delete out.inherits;
    delete out.include;
    return out;
  };
  const flatten = (name: string): Preset => {
    const e = byName.get(name);
    if (!e) throw new Error(`Slicer profile "${name}" not found.`);
    return flattenEntry(e, 0);
  };

  const instantiable = (category: Entry['category']) =>
    [...byName.values()].filter((e) => e.category === category && raw(e.name)?.instantiation === 'true');

  const compatibleWith = (machine: string, e: Entry) => listOf(raw(e.name)?.compatible_printers).includes(machine);

  const lib: ProfileLibrary = {
    root,
    byName,
    flatten: (name) => flatten(name),

    machineFor(model, nozzle) {
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const want = norm(model);
      let best: string | null = null;
      for (const e of instantiable('machine')) {
        const f = flatten(e.name);
        if (norm(String(f.printer_model ?? '')) !== want) continue;
        const nz = Number(listOf(f.nozzle_diameter)[0]);
        if (Math.abs(nz - nozzle) < 0.01) return e.name;
        if (!best && Math.abs(nz - 0.4) < 0.01) best = e.name;
      }
      return best;
    },

    processFor(machine, layerHeight) {
      const prefer = ['Standard', 'Optimal', 'Fine', 'Draft', 'Extra Draft', 'High Quality', 'Strength', 'Extra Fine'];
      let best: { name: string; score: number } | null = null;
      for (const e of instantiable('process')) {
        if (!compatibleWith(machine, e)) continue;
        const lh = Number(e.name.match(/^(\d+(?:\.\d+)?)mm/)?.[1]);
        if (!Number.isFinite(lh)) continue;
        const kind = prefer.findIndex((p) => e.name.includes(` ${p} @`));
        const score = Math.abs(lh - layerHeight) * 100 + (kind === -1 ? prefer.length : kind) * 0.01;
        if (!best || score < best.score) best = { name: e.name, score };
      }
      return best?.name ?? null;
    },

    filamentFor(machine, material, brand = '') {
      const machineFlat = flatten(machine);
      const fallback = listOf(machineFlat.default_filament_profile)[0] ?? null;
      const candidates = instantiable('filament').filter((e) => compatibleWith(machine, e));
      const names = candidates.map((e) => e.name);
      const find = (prefix: string) => names.find((n) => n.toLowerCase().startsWith(`${prefix.toLowerCase()} @`));

      const mat = material.trim().replace(/\s+/g, ' ');
      const base = mat.split(/[\s]/)[0];
      const isBambu = /bambu/i.test(brand) || brand === '';
      const tries: string[] = [];
      if (brand && !/bambu/i.test(brand)) tries.push(`${brand} ${mat}`, `${brand} ${base}`);
      if (isBambu) tries.push(`Bambu ${mat}`, `Bambu ${mat} Basic`);
      tries.push(`Generic ${mat}`);
      if (isBambu) tries.push(`Bambu ${base} Basic`, `Bambu ${base}`);
      tries.push(`Generic ${base}`);
      for (const t of tries) {
        const hit = find(t);
        if (hit) return hit;
      }
      return fallback;
    },
  };
  cached = lib;
  cachedRoot = root;
  return lib;
}
