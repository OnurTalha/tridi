import fs from 'node:fs';
import path from 'node:path';
import { MeshBuilder } from './mesh.ts';
import { parseStl } from './stl.ts';
import { parseObj } from './obj.ts';
import { parse3mf } from './threemf.ts';
import { parseGcodeMeta } from './gcode.ts';
import { badRequest } from '../http.ts';
import type { ModelAnalysis, ModelFormat, ModelSlot } from '../../shared/types.ts';

export function detectFormat(filename: string): ModelFormat | null {
  const n = filename.toLowerCase();
  if (n.endsWith('.gcode.3mf')) return 'gcode.3mf';
  if (n.endsWith('.3mf')) return '3mf';
  if (n.endsWith('.stl')) return 'stl';
  if (n.endsWith('.obj')) return 'obj';
  if (n.endsWith('.gcode') || n.endsWith('.gco') || n.endsWith('.g')) return 'gcode';
  return null;
}

export const extensionFor = (format: ModelFormat) => (format === 'gcode.3mf' ? '.gcode.3mf' : `.${format}`);

function readHeadTail(file: string, bytes: number): string {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    if (size <= bytes * 2) return fs.readFileSync(fd).toString('utf8');
    const head = Buffer.alloc(bytes);
    const tail = Buffer.alloc(bytes);
    fs.readSync(fd, head, 0, bytes, 0);
    fs.readSync(fd, tail, 0, bytes, size - bytes);
    return head.toString('utf8') + '\n' + tail.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Above this many parts, plates aren't worked out: the list is stored and sent with the upload. */
const MAX_PART_LIST = 500;

const roundAll = (v: [number, number, number]) => v.map((n) => round(n)) as [number, number, number];

/**
 * Analyses an uploaded model. Writes `preview.stl` (for non-STL meshes) and
 * `thumbnail.png` (when the file has one) into `outDir`.
 */
export function analyzeModel(file: string, format: ModelFormat, outDir: string): ModelAnalysis {
  const mb = new MeshBuilder();
  const warnings: string[] = [];
  let analysis: Omit<ModelAnalysis, 'mesh' | 'slots' | 'hasPreview' | 'warnings'> = {
    format,
    sliced: null,
    project: null,
    painted: false,
  };
  let plates: { x: number; y: number }[] | null = null;
  let projectFilaments: { slot: number; type?: string; color?: string }[] = [];

  if (format === 'stl') {
    parseStl(fs.readFileSync(file), mb);
  } else if (format === 'obj') {
    parseObj(fs.readFileSync(file, 'utf8'), mb);
  } else if (format === '3mf' || format === 'gcode.3mf') {
    const r = parse3mf(fs.readFileSync(file), mb);
    analysis = { ...analysis, sliced: r.sliced, project: r.project, painted: r.painted };
    projectFilaments = r.projectFilaments;
    plates = r.plates;
    if (r.thumbnail) fs.writeFileSync(path.join(outDir, 'thumbnail.png'), r.thumbnail);
  } else {
    analysis.sliced = parseGcodeMeta(readHeadTail(file, 400_000));
    if (!analysis.sliced) throw badRequest("Couldn't find print time or filament usage in this G-code. Was it exported from a slicer?");
    if (!analysis.sliced.timeS) warnings.push("This G-code doesn't include a print-time estimate.");
  }

  const hasMesh = mb.triangles > 0;
  if (!hasMesh && !analysis.sliced) {
    throw badRequest("Couldn't find a 3D model in this file.");
  }
  if (hasMesh && format !== 'stl') {
    fs.writeFileSync(path.join(outDir, 'preview.stl'), mb.toBinaryStl());
  }

  const size = mb.size().map((n) => round(n, 1)) as [number, number, number];
  if (hasMesh) {
    const longest = Math.max(...size);
    if (longest < 2) warnings.push(`The model is tiny (${longest} mm across). It may have been exported in metres or centimetres.`);
    if (longest > 2000) warnings.push(`The model is huge (${Math.round(longest)} mm across). It may have been exported in the wrong units.`);
    if (mb.volume < 1) warnings.push("Couldn't measure the model's volume. The mesh may be open or broken.");
  }

  let slots: ModelSlot[];
  if (analysis.sliced && analysis.sliced.filaments.length > 0) {
    const totalG = analysis.sliced.filaments.reduce((s, f) => s + f.grams, 0);
    slots = analysis.sliced.filaments.map((f) => ({
      slot: f.slot,
      share: totalG > 0 ? f.grams / totalG : 1 / analysis.sliced!.filaments.length,
      type: f.type,
      color: f.color,
      grams: f.grams,
    }));
  } else if (analysis.painted && projectFilaments.length > 1) {
    slots = projectFilaments.map((f) => ({ ...f, share: 1 / projectFilaments.length }));
    warnings.push(
      'This model is colour-painted. The split between colours is a rough guess. Slice it in Bambu Studio and upload the .gcode.3mf for exact numbers.',
    );
  } else {
    const used = [...mb.slotVolumes.entries()].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);
    const totalV = used.reduce((s, [, v]) => s + v, 0);
    slots = (used.length ? used : [[1, 1] as [number, number]]).map(([slot, v]) => {
      const pf = projectFilaments.find((f) => f.slot === slot);
      return { slot, share: totalV > 0 ? v / totalV : 1, type: pf?.type, color: pf?.color };
    });
  }

  return {
    ...analysis,
    mesh: hasMesh
      ? {
          triangles: mb.triangles,
          volume: round(mb.volume, 1),
          area: round(mb.area, 1),
          size,
          maxPartSize: mb.maxPartSize.map((n) => round(n, 1)) as [number, number, number],
          parts: mb.parts,
          ...(mb.parts > 1 && mb.parts <= MAX_PART_LIST
            ? {
                partList: mb.partList.map((p) => ({ ...p, min: roundAll(p.min), max: roundAll(p.max), volume: round(p.volume, 1), area: round(p.area, 1) })),
                ...(plates ? { plates } : {}),
              }
            : {}),
        }
      : null,
    slots,
    hasPreview: hasMesh,
    warnings,
  };
}
