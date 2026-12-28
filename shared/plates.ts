/**
 * Which plates a model's parts go on, for the 3D preview and the geometry estimate.
 *
 * - A Bambu Studio / Orca project says which plate each part is on. Its plates lie side by side
 *   in the file, so they're drawn where they are.
 * - Other files (or a project for a bigger printer) may have parts that don't fit on one plate
 *   together. Those are laid out over as many plates as they need. It's a suggestion: the real
 *   arrangement is made when slicing.
 */
import type { MeshStats, ModelPart } from './types.ts';

/** Bambu Studio leaves a fifth of a plate between plates. */
const PLATE_GAP = 1 / 5;
/** Space between parts laid out here, mm. */
const PART_GAP = 5;

/** Middle of plate `i` (0-based) of `count`, in Bambu Studio's grid: rows run towards the front. */
export function plateCentre(i: number, count: number, bed: [number, number]): { x: number; y: number } {
  const cols = Math.ceil(Math.sqrt(count));
  const col = i % cols;
  const row = Math.floor(i / cols);
  return { x: bed[0] / 2 + col * bed[0] * (1 + PLATE_GAP), y: bed[1] / 2 - row * bed[1] * (1 + PLATE_GAP) };
}

export interface LayoutPlate {
  /** Middle of the plate, in the preview's coordinates. */
  x: number;
  y: number;
  /** Indexes into mesh.partList. */
  parts: number[];
}

export interface PlateLayout {
  /** file: as saved in the project. suggested: worked out here. */
  source: 'file' | 'suggested';
  plates: LayoutPlate[];
  /** Suggested only: where each part's middle goes, and whether it's turned a quarter. By part index. */
  moves: { x: number; y: number; turned: boolean }[] | null;
}

const sizeOf = (p: ModelPart): [number, number] => [p.max[0] - p.min[0], p.max[1] - p.min[1]];

interface Placed {
  part: number;
  x: number;
  y: number;
  w: number;
  d: number;
  turned: boolean;
}

/** Fills plates in rows, deepest parts first. `turn` picks which way round each part starts. */
function pack(parts: ModelPart[], bed: [number, number], turn: (w: number, d: number) => boolean): Placed[][] {
  const items = parts.map((p, part) => {
    const [w, d] = sizeOf(p);
    const fits = w <= bed[0] && d <= bed[1];
    const fitsTurned = d <= bed[0] && w <= bed[1];
    const turned = fitsTurned && (!fits || turn(w, d));
    return turned ? { part, w: d, d: w, turned } : { part, w, d, turned };
  });
  items.sort((a, b) => b.d - a.d || b.w - a.w);

  const plates: { placed: Placed[]; rows: { y: number; d: number; x: number }[] }[] = [];
  for (const it of items) {
    const place = (plate: (typeof plates)[number]) => {
      for (const row of plate.rows) {
        if (it.d <= row.d && row.x + it.w <= bed[0]) {
          plate.placed.push({ ...it, x: row.x, y: row.y });
          row.x += it.w + PART_GAP;
          return true;
        }
      }
      const last = plate.rows.at(-1);
      const y = last ? last.y + last.d + PART_GAP : 0;
      // A part too big for any plate still gets a plate of its own.
      if (last && (y + it.d > bed[1] || it.w > bed[0])) return false;
      plate.rows.push({ y, d: it.d, x: it.w + PART_GAP });
      plate.placed.push({ ...it, x: 0, y });
      return true;
    };
    if (!plates.some(place)) {
      const plate = { placed: [], rows: [] };
      plates.push(plate);
      place(plate);
    }
  }
  return plates.map((p) => p.placed);
}

function suggest(parts: ModelPart[], bed: [number, number]): PlateLayout {
  const tries = [pack(parts, bed, () => false), pack(parts, bed, (w, d) => w < d), pack(parts, bed, (w, d) => w > d)];
  const best = tries.reduce((a, b) => (b.length < a.length ? b : a));
  const moves: NonNullable<PlateLayout['moves']> = parts.map(() => ({ x: 0, y: 0, turned: false }));
  const plates = best.map((placed, i) => {
    const c = plateCentre(i, best.length, bed);
    const w = Math.max(...placed.map((p) => p.x + p.w));
    const d = Math.max(...placed.map((p) => p.y + p.d));
    for (const p of placed) moves[p.part] = { x: c.x - w / 2 + p.x + p.w / 2, y: c.y - d / 2 + p.y + p.d / 2, turned: p.turned };
    return { ...c, parts: placed.map((p) => p.part) };
  });
  return { source: 'suggested', plates, moves };
}

/** The plates a model needs on a printer, or null when everything goes on one (or it isn't known). */
export function platesFor(mesh: MeshStats | null, buildX: number, buildY: number): PlateLayout | null {
  const parts = mesh?.partList;
  if (!mesh || !parts || parts.length < 2) return null;
  const bed: [number, number] = [buildX, buildY];

  if (mesh.plates && parts.every((p) => p.plate !== undefined)) {
    const plates = mesh.plates.map((c, i) => ({ ...c, parts: parts.flatMap((p, j) => (p.plate === i ? [j] : [])) })).filter((p) => p.parts.length > 0);
    const fits = plates.every((pl) =>
      pl.parts.every((j) => {
        const { min, max } = parts[j];
        return min[0] >= pl.x - buildX / 2 - 1 && max[0] <= pl.x + buildX / 2 + 1 && min[1] >= pl.y - buildY / 2 - 1 && max[1] <= pl.y + buildY / 2 + 1;
      }),
    );
    if (fits) return plates.length > 1 ? { source: 'file', plates, moves: null } : null;
  }

  const [w, d] = mesh.size;
  if ((w <= buildX && d <= buildY) || (d <= buildX && w <= buildY)) return null;
  const layout = suggest(parts, bed);
  return layout.plates.length > 1 ? layout : null;
}
