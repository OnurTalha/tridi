import { strFromU8, unzipSync } from 'fflate';
import { IDENTITY, compose, parseTransform, type Mat, type MeshBuilder } from './mesh.ts';
import { parseGcodeMeta } from './gcode.ts';
import { badRequest } from '../http.ts';
import { plateCentre } from '../../shared/plates.ts';
import type { ProjectInfo, SlicedInfo } from '../../shared/types.ts';

interface ObjDef {
  vertices: Float64Array;
  triangles: Uint32Array;
  components: { objectId: string; path: string | null; transform: Mat | null }[];
}

interface PartSetting {
  extruder?: number;
  subtype?: string;
}
interface ObjectSetting {
  extruder?: number;
  parts: Map<string, PartSetting>;
}

export interface ThreeMfResult {
  project: ProjectInfo | null;
  /** Filaments configured in the project (Bambu/Orca), by slot index. */
  projectFilaments: { slot: number; type?: string; color?: string }[];
  sliced: SlicedInfo | null;
  /** Middle of each plate in the project, in the file's coordinates. */
  plates: { x: number; y: number }[] | null;
  painted: boolean;
  thumbnail: Uint8Array | null;
}

const MAX_UNCOMPRESSED = 1.5 * 1024 ** 3;

const attrCache = new Map<string, RegExp>();
function attr(attrs: string, name: string): string | undefined {
  let re = attrCache.get(name);
  if (!re) {
    re = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*"([^"]*)"`);
    attrCache.set(name, re);
  }
  return attrs.match(re)?.[1];
}

const normPath = (p: string) => p.replace(/^\/+/, '');

function parseObjectBody(body: string, state: { painted: boolean }): ObjDef {
  const verts: number[] = [];
  const tris: number[] = [];
  const components: ObjDef['components'] = [];

  const meshStart = body.indexOf('mesh');
  if (meshStart !== -1) {
    const vRe = /<(?:[\w.-]+:)?vertex\b([^>]*)>/g;
    vRe.lastIndex = meshStart;
    let m: RegExpExecArray | null;
    while ((m = vRe.exec(body))) {
      verts.push(Number(attr(m[1], 'x')), Number(attr(m[1], 'y')), Number(attr(m[1], 'z')));
    }
    const tRe = /<(?:[\w.-]+:)?triangle\b([^>]*)>/g;
    tRe.lastIndex = meshStart;
    while ((m = tRe.exec(body))) {
      const a = m[1];
      tris.push(Number(attr(a, 'v1')), Number(attr(a, 'v2')), Number(attr(a, 'v3')));
      if (!state.painted && (a.includes('paint_color') || a.includes('mmu_segmentation'))) state.painted = true;
    }
  }

  const cRe = /<(?:[\w.-]+:)?component\b([^>]*)>/g;
  let c: RegExpExecArray | null;
  while ((c = cRe.exec(body))) {
    const objectId = attr(c[1], 'objectid');
    if (!objectId) continue;
    components.push({ objectId, path: attr(c[1], 'path') ?? null, transform: parseTransform(attr(c[1], 'transform')) });
  }
  return { vertices: Float64Array.from(verts), triangles: Uint32Array.from(tris), components };
}

function parseModelFile(xml: string, path: string, objects: Map<string, ObjDef>, state: { painted: boolean }): void {
  const openRe = /<((?:[\w.-]+:)?)object\b([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(xml))) {
    const id = attr(m[2], 'id');
    let body = '';
    if (m[3] !== '/') {
      const close = xml.indexOf(`</${m[1]}object>`, openRe.lastIndex);
      const end = close === -1 ? xml.length : close;
      body = xml.slice(openRe.lastIndex, end);
      openRe.lastIndex = end;
    }
    if (id) objects.set(`${path}#${id}`, parseObjectBody(body, state));
  }
}

function parseModelSettings(xml: string): Map<string, ObjectSetting> {
  const out = new Map<string, ObjectSetting>();
  const objRe = /<object\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/object>/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(xml))) {
    const body = m[2];
    const firstPart = body.search(/<part\b/);
    const head = firstPart === -1 ? body : body.slice(0, firstPart);
    const ext = head.match(/key="extruder"\s+value="(\d+)"/);
    const setting: ObjectSetting = { extruder: ext ? Number(ext[1]) : undefined, parts: new Map() };
    const partRe = /<part\b([^>]*)>([\s\S]*?)<\/part>/g;
    let p: RegExpExecArray | null;
    while ((p = partRe.exec(body))) {
      const id = attr(p[1], 'id');
      if (!id) continue;
      const pe = p[2].match(/key="extruder"\s+value="(\d+)"/);
      setting.parts.set(id, { subtype: attr(p[1], 'subtype'), extruder: pe ? Number(pe[1]) : undefined });
    }
    out.set(m[1], setting);
  }
  return out;
}

/** Which plate each build item is on ("object id:nth item of that object"), and how many plates there are. */
function parsePlates(xml: string): { count: number; of: Map<string, number> } {
  const of = new Map<string, number>();
  let count = 0;
  for (const [, body] of xml.matchAll(/<plate>([\s\S]*?)<\/plate>/g)) {
    const key = (s: string, k: string) => s.match(new RegExp(`key="${k}"\\s+value="(\\d+)"`))?.[1];
    const plate = Number(key(body, 'plater_id') ?? count + 1) - 1;
    count = Math.max(count, plate + 1);
    for (const [, inst] of body.matchAll(/<model_instance>([\s\S]*?)<\/model_instance>/g)) {
      const object = key(inst, 'object_id');
      if (object) of.set(`${object}:${key(inst, 'instance_id') ?? 0}`, plate);
    }
  }
  return { count, of };
}

/** Totals of the sliced plates in a slice_info.config; `only`: just these (1-based). */
export function parseSliceInfo(xml: string, only?: number[]): SlicedInfo | null {
  const meta = (body: string, key: string) => {
    const m = body.match(new RegExp(`key="${key}"\\s+value="([^"]*)"`));
    return m ? m[1] : undefined;
  };
  let timeS = 0;
  let plates = 0;
  const bySlot = new Map<number, { slot: number; type?: string; color?: string; grams: number; meters: number }>();
  const plateRe = /<plate>([\s\S]*?)<\/plate>/g;
  let m: RegExpExecArray | null;
  while ((m = plateRe.exec(xml))) {
    const prediction = Number(meta(m[1], 'prediction') ?? 0);
    if (!(prediction > 0)) continue;
    if (only && !only.includes(Number(meta(m[1], 'index')))) continue;
    plates++;
    timeS += prediction;
    const fRe = /<filament\b([^>]*)\/?>/g;
    let f: RegExpExecArray | null;
    while ((f = fRe.exec(m[1]))) {
      const slot = Number(attr(f[1], 'id'));
      if (!Number.isFinite(slot)) continue;
      const cur = bySlot.get(slot) ?? { slot, grams: 0, meters: 0, type: attr(f[1], 'type'), color: attr(f[1], 'color') };
      cur.grams += Number(attr(f[1], 'used_g') ?? 0) || 0;
      cur.meters += Number(attr(f[1], 'used_m') ?? 0) || 0;
      bySlot.set(slot, cur);
    }
  }
  if (plates === 0) return null;
  const filaments = [...bySlot.values()]
    .filter((f) => f.grams > 0 || f.meters > 0)
    .sort((a, b) => a.slot - b.slot)
    .map((f) => ({ ...f, color: f.color?.slice(0, 7), meters: f.meters || undefined }));
  return { timeS, plates, filaments };
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string') return v.split(';');
  return [];
}

function parseProjectSettings(json: string): { project: ProjectInfo; filaments: ThreeMfResult['projectFilaments']; bed: [number, number] | null } | null {
  let cfg: Record<string, unknown>;
  try {
    cfg = JSON.parse(json);
  } catch {
    return null;
  }
  const first = (k: string) => asList(cfg[k])[0];
  const numOf = (k: string) => {
    const v = parseFloat(first(k) ?? '');
    return Number.isFinite(v) ? v : undefined;
  };
  const supports = first('enable_support');
  const project: ProjectInfo = {
    printerModel: first('printer_model') || undefined,
    layerHeight: numOf('layer_height'),
    infill: numOf('sparse_infill_density'),
    walls: numOf('wall_loops'),
    supports: supports === undefined ? undefined : supports === '1' || supports === 'true',
  };
  const colors = asList(cfg.filament_colour);
  const types = asList(cfg.filament_type);
  const filaments = colors.map((color, i) => ({
    slot: i + 1,
    color: /^#[0-9a-f]{6}/i.test(color) ? color.slice(0, 7) : undefined,
    type: types[i] || undefined,
  }));
  // The plate's corners, e.g. ["0x0", "256x0", "256x256", "0x256"].
  const corners = asList(cfg.printable_area).map((c) => c.split('x').map(Number));
  const span = (i: number) => Math.max(...corners.map((c) => c[i])) - Math.min(...corners.map((c) => c[i]));
  const bed: [number, number] | null = corners.length >= 3 && span(0) > 0 && span(1) > 0 ? [span(0), span(1)] : null;
  return { project, filaments, bed };
}

export function parse3mf(data: Uint8Array, mb: MeshBuilder): ThreeMfResult {
  let total = 0;
  const gcodeFiles: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, {
      filter: (f) => {
        const n = f.name.toLowerCase();
        if (n.endsWith('.gcode')) {
          gcodeFiles.push(f.name);
          return false;
        }
        const keep =
          n.endsWith('.model') ||
          n.endsWith('.rels') ||
          n.endsWith('.config') ||
          /^(metadata|thumbnails)\/(plate_\d+|thumbnail)\.png$/.test(n);
        if (keep) total += f.originalSize;
        if (total > MAX_UNCOMPRESSED) throw badRequest('This 3MF is too large to analyse.');
        return keep;
      },
    });
  } catch (err) {
    if (err instanceof Error && 'status' in err) throw err;
    throw badRequest('This file is not a valid 3MF (could not unzip it).');
  }

  const byLower = new Map(Object.keys(files).map((k) => [k.toLowerCase(), k]));
  const get = (name: string) => {
    const key = byLower.get(normPath(name).toLowerCase());
    return key ? files[key] : undefined;
  };
  const text = (name: string) => {
    const f = get(name);
    return f ? strFromU8(f) : undefined;
  };

  // Root model, from the package relationships.
  let rootPath = '3D/3dmodel.model';
  const rels = text('_rels/.rels');
  const relTarget = rels?.match(/Target="([^"]+\.model)"[^>]*Type="[^"]*3dmodel"/i) ?? rels?.match(/Type="[^"]*3dmodel"[^>]*Target="([^"]+\.model)"/i);
  if (relTarget) rootPath = normPath(relTarget[1]);
  if (!get(rootPath)) {
    const anyModel = Object.keys(files).find((k) => k.toLowerCase().endsWith('.model'));
    if (anyModel) rootPath = anyModel;
  }

  const state = { painted: false };
  const objects = new Map<string, ObjDef>();
  for (const key of Object.keys(files)) {
    if (key.toLowerCase().endsWith('.model')) parseModelFile(strFromU8(files[key]), normPath(key), objects, state);
  }

  const modelSettingsXml = text('Metadata/model_settings.config');
  const objectSettings = modelSettingsXml ? parseModelSettings(modelSettingsXml) : new Map<string, ObjectSetting>();

  const emit = (key: string, m: Mat, slot: number, depth: number, rootSetting: ObjectSetting | undefined) => {
    const obj = objects.get(key);
    if (!obj || depth > 16) return;
    const { vertices: v, triangles: t } = obj;
    if (t.length > 0) {
      const w = new Float64Array(v.length);
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        w[i] = x * m[0] + y * m[3] + z * m[6] + m[9];
        w[i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
        w[i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
      }
      mb.beginMesh(slot);
      for (let i = 0; i + 2 < t.length; i += 3) {
        const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
        if (c + 2 >= w.length || a + 2 >= w.length || b + 2 >= w.length) continue;
        mb.add(w[a], w[a + 1], w[a + 2], w[b], w[b + 1], w[b + 2], w[c], w[c + 1], w[c + 2]);
      }
      mb.endMesh();
    }
    const basePath = key.slice(0, key.lastIndexOf('#'));
    for (const comp of obj.components) {
      let childSlot = slot;
      if (depth === 0 && rootSetting) {
        const part = rootSetting.parts.get(comp.objectId);
        // Modifiers, negative volumes and support blockers/enforcers are not printed.
        if (part?.subtype && part.subtype !== 'normal_part') continue;
        if (part?.extruder) childSlot = part.extruder;
      }
      const childPath = comp.path ? normPath(comp.path) : basePath;
      emit(`${childPath}#${comp.objectId}`, compose(comp.transform ?? IDENTITY, m), childSlot, depth + 1, undefined);
    }
  };

  const filePlates = modelSettingsXml ? parsePlates(modelSettingsXml) : null;
  const seen = new Map<string, number>(); // items so far per object, including ones that aren't printed

  const rootXml = text(rootPath) ?? '';
  const buildStart = rootXml.search(/<(?:[\w.-]+:)?build\b/);
  if (buildStart !== -1) {
    const itemRe = /<(?:[\w.-]+:)?item\b([^>]*)>/g;
    itemRe.lastIndex = buildStart;
    let m: RegExpExecArray | null;
    while ((m = itemRe.exec(rootXml))) {
      const objectId = attr(m[1], 'objectid');
      if (!objectId) continue;
      const nth = seen.get(objectId) ?? 0;
      seen.set(objectId, nth + 1);
      if (attr(m[1], 'printable') === '0') continue;
      const setting = objectSettings.get(objectId);
      mb.beginPart(filePlates?.of.get(`${objectId}:${nth}`));
      emit(`${rootPath}#${objectId}`, parseTransform(attr(m[1], 'transform')) ?? IDENTITY, setting?.extruder ?? 1, 0, setting);
      mb.endPart();
    }
  }

  const projectJson = text('Metadata/project_settings.config');
  const projectParsed = projectJson ? parseProjectSettings(projectJson) : null;

  const bed = projectParsed?.bed;
  const plates = filePlates?.count && bed ? Array.from({ length: filePlates.count }, (_, i) => plateCentre(i, filePlates.count, bed)) : null;

  const sliceXml = text('Metadata/slice_info.config');
  let sliced = sliceXml ? parseSliceInfo(sliceXml) : null;
  if (!sliced && gcodeFiles.length > 0) {
    // Sliced but without a usable slice_info: read the G-code header instead.
    const target = gcodeFiles[0];
    const g = unzipSync(data, { filter: (f) => f.name === target })[target];
    if (g) {
      const head = strFromU8(g.subarray(0, 400_000));
      const tail = strFromU8(g.subarray(Math.max(0, g.length - 400_000)));
      sliced = parseGcodeMeta(head + '\n' + tail);
    }
  }
  if (sliced) {
    sliced.printerModel ??= projectParsed?.project.printerModel;
    sliced.layerHeight ??= projectParsed?.project.layerHeight;
    // Fill in missing colour/type from the project.
    for (const f of sliced.filaments) {
      const pf = projectParsed?.filaments.find((p) => p.slot === f.slot);
      f.color ??= pf?.color;
      f.type ??= pf?.type;
    }
  }

  const thumbKey =
    byLower.get('metadata/plate_1.png') ??
    byLower.get('thumbnails/thumbnail.png') ??
    byLower.get('metadata/thumbnail.png') ??
    [...byLower.entries()].find(([k]) => k.endsWith('.png'))?.[1];

  return {
    project: projectParsed ? { ...projectParsed.project, plates: filePlates?.count || undefined } : null,
    projectFilaments: projectParsed?.filaments ?? [],
    sliced,
    plates,
    painted: state.painted,
    thumbnail: thumbKey ? files[thumbKey] : null,
  };
}
