/**
 * What a G-code file prints, layer by layer, for the layer preview.
 *
 * Reads Bambu Studio's and OrcaSlicer's comments first of all; PrusaSlicer's and Cura's work too.
 * Without layer comments, a layer starts where the height changes.
 */
import { LINE_KINDS, ORIGIN, UNIT, type LineKind, type PlateLayers } from '../../shared/layers.ts';

/** Points closer to a straight line than this are left out (mm). It can't be seen. */
const TOLERANCE = 0.03;
/** More points than this are thinned further, so phones can draw them. */
const GOOD_POINTS = 1_200_000;
const MAX_POINTS = 3_000_000;
const MAX_BYTES = 1_500_000_000;
/** Splits endless paths, like a spiral vase's. */
const MAX_PATH = 4000;

const KIND = Object.fromEntries(LINE_KINDS.map((k, i) => [k, i])) as Record<LineKind, number>;

/** The kind of line from a slicer's name for it. Null for the printer's own moves, which aren't part of the print. */
function kindOf(name: string): number | null {
  const n = name.trim().toLowerCase();
  if (n === 'custom') return null;
  if (/support/.test(n)) return /interface|transition/.test(n) ? KIND.interface : KIND.support;
  if (/overhang/.test(n)) return KIND.overhang;
  if (/outer|external/.test(n)) return KIND.outer;
  if (/bridge/.test(n)) return KIND.bridge;
  if (/ironing/.test(n)) return KIND.ironing;
  if (/top/.test(n)) return KIND.top;
  if (/bottom/.test(n)) return KIND.bottom;
  if (/gap/.test(n)) return KIND.gap;
  if (/brim|skirt/.test(n)) return KIND.brim;
  if (/tower/.test(n)) return KIND.tower;
  if (/solid|vertical shell/.test(n)) return KIND.solid;
  if (/wall|perimeter/.test(n)) return KIND.inner;
  if (/infill|fill/.test(n)) return KIND.sparse;
  if (n === 'skin') return KIND.top;
  return KIND.other;
}

class Grow<T extends Uint8Array | Uint16Array> {
  length = 0;
  private data: T;
  private make: (n: number) => T;
  constructor(make: (n: number) => T) {
    this.make = make;
    this.data = make(1 << 14);
  }
  push(v: number) {
    if (this.length === this.data.length) {
      const more = this.make(this.length * 2);
      more.set(this.data);
      this.data = more;
    }
    this.data[this.length++] = v;
  }
  done = () => this.data.slice(0, this.length) as T;
}
const words = () => new Grow((n) => new Uint16Array(n));
const bytes = () => new Grow((n) => new Uint8Array(n));

/** Douglas-Peucker: marks the points of a line from `a` to `b` that are needed to keep its shape. */
function mark(x: ArrayLike<number>, y: ArrayLike<number>, a: number, b: number, tolerance: number, keep: Uint8Array): void {
  const stack = [a, b];
  keep[0] = keep[b - a] = 1;
  while (stack.length) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    const dx = x[end] - x[start];
    const dy = y[end] - y[start];
    const len2 = dx * dx + dy * dy;
    let worst = tolerance * tolerance;
    let at = -1;
    for (let i = start + 1; i < end; i++) {
      const px = x[i] - x[start];
      const py = y[i] - y[start];
      const t = len2 > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
      const ex = px - t * dx;
      const ey = py - t * dy;
      const d = ex * ex + ey * ey;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at !== -1) {
      keep[at - a] = 1;
      stack.push(start, at, at, end);
    }
  }
}

function thin(d: PlateLayers, tolerance: number): PlateLayers {
  const x = words();
  const y = words();
  const count = new Uint16Array(d.paths);
  const keep = new Uint8Array(65_536);
  for (let p = 0, at = 0; p < d.paths; at += d.count[p++]) {
    const n = d.count[p];
    keep.fill(0, 0, n);
    mark(d.x, d.y, at, at + n - 1, tolerance / UNIT, keep);
    for (let i = 0; i < n; i++) {
      if (!keep[i]) continue;
      x.push(d.x[at + i]);
      y.push(d.y[at + i]);
      count[p]++;
    }
  }
  return { ...d, points: x.length, x: x.done(), y: y.done(), count };
}

export class ToolpathReader {
  private x = 0;
  private y = 0;
  private z = 0;
  private e = 0;
  private relative = false;
  private relativeE = false;

  private kind: number | null = KIND.other;
  private tool = 0;
  private width = 0;
  private height = 0;
  private bed: PlateLayers['bed'] = null;
  /** Loading another filament: what's pushed out goes to the waste. */
  private changing = false;
  private flushing = false;
  private ended = false;

  private marked = false;
  private newLayer = true;
  private layers: PlateLayers['layers'] = [];
  private out = { z: words(), count: words(), x: words(), y: words(), kind: bytes(), tool: bytes(), width: bytes(), height: bytes() };

  private px: number[] = [];
  private py: number[] = [];
  private path = { kind: 0, tool: 0, width: 0, height: 0, z: 0 };
  private keep = new Uint8Array(MAX_PATH + 1);

  line(s: string): void {
    if (this.ended) return;
    const c = s.charCodeAt(0);
    if (c === 59 /* ; */) this.comment(s);
    else if (c === 71 /* G */) this.move(s);
    else if (c === 77 /* M */) {
      if (s.startsWith('M83')) this.relativeE = true;
      else if (s.startsWith('M82')) this.relativeE = false;
      else if (/^M620 S\d/.test(s)) this.changing = true;
      else if (/^M621 S\d/.test(s)) this.changing = false;
    } else if (c === 84 /* T */) {
      const t = Number(s.slice(1).match(/^\d+/)?.[0] ?? NaN);
      if (t < 32) this.tool = t; // Bambu printers use bigger numbers for other things
    }
  }

  private comment(s: string): void {
    const text = s.slice(1).trim();
    let m: RegExpMatchArray | null;
    if ((m = text.match(/^(?:FEATURE|TYPE):\s*(.+)/))) this.kind = kindOf(m[1]);
    else if (text === 'CHANGE_LAYER' || text === 'LAYER_CHANGE' || /^LAYER:-?\d+$/.test(text)) {
      this.finishPath();
      if (!this.marked) {
        // Everything before the first layer was the printer getting ready.
        this.marked = true;
        this.layers = [];
        this.out = { z: words(), count: words(), x: words(), y: words(), kind: bytes(), tool: bytes(), width: bytes(), height: bytes() };
      }
      this.newLayer = true;
    } else if ((m = text.match(/^(?:LINE_WIDTH|WIDTH):\s*([\d.]+)/))) this.width = Number(m[1]);
    else if ((m = text.match(/^(?:LAYER_HEIGHT|HEIGHT):\s*([\d.]+)/))) this.height = Number(m[1]);
    else if ((m = text.match(/^Layer height:\s*([\d.]+)/))) this.height = Number(m[1]);
    else if (text === 'FLUSH_START') this.flushing = true;
    else if (text === 'FLUSH_END') this.flushing = false;
    else if (text === 'MACHINE_END_GCODE_START' || text === 'EXECUTABLE_BLOCK_END') this.ended = this.marked;
    else if ((m = text.match(/^(?:printable_area|bed_shape)\s*=\s*(.+)/))) {
      const xy = m[1].split(',').map((p) => p.split('x').map(Number));
      if (xy.length >= 3 && xy.every((p) => p.length === 2 && p.every(Number.isFinite))) {
        const xs = xy.map((p) => p[0]);
        const ys = xy.map((p) => p[1]);
        this.bed = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      }
    }
  }

  private move(s: string): void {
    const code = parseInt(s.slice(1), 10);
    if (code === 90) this.relative = false;
    else if (code === 91) this.relative = true;
    if (code > 3 && code !== 92) return;

    let nx = NaN;
    let ny = NaN;
    let nz = NaN;
    let ne = NaN;
    let ci = 0;
    let cj = 0;
    const end = s.indexOf(';');
    for (const word of (end === -1 ? s : s.slice(0, end)).split(' ')) {
      const v = Number(word.slice(1));
      if (word.length < 2 || !Number.isFinite(v)) continue;
      switch (word.charCodeAt(0)) {
        case 88: nx = v; break;
        case 89: ny = v; break;
        case 90: nz = v; break;
        case 69: ne = v; break;
        case 73: ci = v; break;
        case 74: cj = v; break;
      }
    }
    if (code === 92) {
      if (ne === ne) this.e = ne;
      if (nx === nx) this.x = nx;
      if (ny === ny) this.y = ny;
      if (nz === nz) this.z = nz;
      return;
    }
    const x = nx !== nx ? this.x : this.relative ? this.x + nx : nx;
    const y = ny !== ny ? this.y : this.relative ? this.y + ny : ny;
    if (nz === nz) this.z = this.relative ? this.z + nz : nz;
    let pushed = 0;
    if (ne === ne) {
      pushed = this.relativeE ? ne : ne - this.e;
      this.e = this.relativeE ? this.e + ne : ne;
    }
    const moves = x !== this.x || y !== this.y || ((code === 2 || code === 3) && (ci !== 0 || cj !== 0));
    if (moves) {
      if (pushed > 0 && this.kind !== null && !this.changing && !this.flushing && this.onBed(x, y)) {
        if (code >= 2) this.arc(x, y, ci, cj, code === 2, pushed);
        else this.extrude(x, y, pushed);
      } else this.finishPath();
    }
    this.x = x;
    this.y = y;
  }

  private onBed(x: number, y: number): boolean {
    const [x0, y0, x1, y1] = this.bed ?? [0, 0, 500, 500];
    return x >= x0 - 10 && y >= y0 - 10 && x <= x1 + 10 && y <= y1 + 10;
  }

  private arc(x: number, y: number, i: number, j: number, clockwise: boolean, pushed: number): void {
    const cx = this.x + i;
    const cy = this.y + j;
    const r = Math.hypot(i, j);
    const from = Math.atan2(this.y - cy, this.x - cx);
    let sweep = Math.atan2(y - cy, x - cx) - from;
    if (clockwise && sweep >= -1e-6) sweep -= 2 * Math.PI;
    if (!clockwise && sweep <= 1e-6) sweep += 2 * Math.PI;
    const step = 2 * Math.acos(Math.max(0, 1 - TOLERANCE / 2 / Math.max(r, TOLERANCE)));
    const n = Math.min(500, Math.max(1, Math.ceil(Math.abs(sweep) / step)));
    for (let k = 1; k <= n; k++) {
      const a = from + (sweep * k) / n;
      const ax = k === n ? x : cx + r * Math.cos(a);
      const ay = k === n ? y : cy + r * Math.sin(a);
      this.extrude(ax, ay, pushed / n);
      this.x = ax;
      this.y = ay;
    }
  }

  private extrude(x: number, y: number, pushed: number): void {
    const p = this.path;
    if (!this.marked && this.layers.length > 0 && Math.abs(this.z - this.layers.at(-1)!.z) > 0.001) this.newLayer = true;
    if (this.newLayer) {
      this.finishPath();
      this.layers.push({ z: Math.round(this.z * 1000) / 1000, paths: 0 });
      this.newLayer = false;
    }
    const same = this.px.length > 0 && this.px.length < MAX_PATH && p.kind === this.kind && p.tool === this.tool && Math.abs(p.z - this.z) < 0.02 && (!this.width || p.width === this.width);
    if (!same) {
      this.finishPath();
      const height = this.height || 0.2;
      let width = this.width;
      if (!width) {
        // From the plastic pushed out: a line with round sides.
        const area = (pushed * Math.PI * 1.75 ** 2) / 4 / Math.max(0.01, Math.hypot(x - this.x, y - this.y));
        width = Math.min(1.5, Math.max(0.2, area / height + height * (1 - Math.PI / 4)));
      }
      this.path = { kind: this.kind!, tool: this.tool, width, height, z: this.z };
      this.px.push(this.x);
      this.py.push(this.y);
    }
    this.px.push(x);
    this.py.push(y);
  }

  private finishPath(): void {
    const n = this.px.length;
    if (n < 2) return;
    this.keep.fill(0, 0, n);
    mark(this.px, this.py, 0, n - 1, TOLERANCE, this.keep);
    const o = this.out;
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (!this.keep[i]) continue;
      o.x.push(Math.round((this.px[i] - ORIGIN) / UNIT));
      o.y.push(Math.round((this.py[i] - ORIGIN) / UNIT));
      count++;
    }
    const p = this.path;
    o.count.push(count);
    o.z.push(Math.round(Math.max(0, p.z) / UNIT));
    o.kind.push(p.kind);
    o.tool.push(p.tool);
    o.width.push(Math.min(255, Math.round(p.width / UNIT)));
    o.height.push(Math.min(255, Math.round(p.height / UNIT)));
    this.layers.at(-1)!.paths++;
    this.px.length = this.py.length = 0;
  }

  result(): PlateLayers {
    this.finishPath();
    const o = this.out;
    let d: PlateLayers = {
      bed: this.bed,
      layers: this.layers,
      paths: o.z.length,
      points: o.x.length,
      z: o.z.done(),
      count: o.count.done(),
      x: o.x.done(),
      y: o.y.done(),
      kind: o.kind.done(),
      tool: o.tool.done(),
      width: o.width.done(),
      height: o.height.done(),
    };
    if (d.paths === 0) throw new Error('The file has no layers to show.');
    for (const tolerance of [0.06, 0.12, 0.25]) if (d.points > GOOD_POINTS) d = thin(d, tolerance);
    if (d.points > MAX_POINTS) throw new Error('This print is too detailed to show layer by layer.');
    return d;
  }
}

/** Reads G-code as it comes in, e.g. straight from a ZIP. */
export async function readToolpaths(chunks: AsyncIterable<Buffer>): Promise<PlateLayers> {
  const reader = new ToolpathReader();
  let rest = '';
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('This print is too detailed to show layer by layer.');
    const text = rest + chunk.toString('latin1');
    let from = 0;
    for (let to = text.indexOf('\n'); to !== -1; to = text.indexOf('\n', from)) {
      reader.line(text.slice(from, text.charCodeAt(to - 1) === 13 ? to - 1 : to));
      from = to + 1;
    }
    rest = text.slice(from);
    if (rest.length > 1_000_000) rest = ''; // not a line of G-code
  }
  if (rest) reader.line(rest);
  return reader.result();
}
