/**
 * The layers of a sliced plate, small enough to send to a browser: what's extruded, as lines on
 * the bed, without travel moves. The server makes it from the plate's G-code
 * (server/layers-worker.ts), the New print page draws it (client/src/components/LayerViewer.tsx).
 *
 * File layout, little-endian: magic, length of the header, the header (JSON, padded with spaces to
 * 4 bytes), then for every path z, points (u16), for every point x, y (u16), and for every path
 * kind, tool, width, height (u8). Lengths are in 0.01 mm. Each x and y is stored as the difference
 * from the one before (modulo 65536), which gzip likes better.
 */
export const LINE_KINDS = ['other', 'outer', 'inner', 'overhang', 'sparse', 'solid', 'top', 'bottom', 'bridge', 'gap', 'brim', 'support', 'interface', 'tower', 'ironing'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

export interface LayersHeader {
  /** The printer's bed (min x, min y, max x, max y in mm), when the file says it. */
  bed: [number, number, number, number] | null;
  paths: number;
  points: number;
  layers: { z: number; paths: number }[];
}

export interface PlateLayers extends LayersHeader {
  /** Per path. */
  z: Uint16Array;
  count: Uint16Array;
  kind: Uint8Array;
  tool: Uint8Array;
  width: Uint8Array;
  height: Uint8Array;
  /** Per point, from ORIGIN. */
  x: Uint16Array;
  y: Uint16Array;
}

export const UNIT = 0.01;
/** Where x = 0 and y = 0 are, so lines a bit off the bed still fit in a u16 (mm). */
export const ORIGIN = -100;

const MAGIC = 0x314c5254; // "TRL1"

export function encodeLayers(d: PlateLayers): Uint8Array<ArrayBuffer> {
  let json = JSON.stringify({ bed: d.bed, paths: d.paths, points: d.points, layers: d.layers } satisfies LayersHeader);
  while (json.length % 4) json += ' ';
  const head = new TextEncoder().encode(json);
  const out = new Uint8Array(8 + head.length + d.paths * 8 + d.points * 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, head.length, true);
  out.set(head, 8);
  let at = 8 + head.length;
  const words = (a: Uint16Array, delta = false) => {
    for (let i = 0; i < a.length; i++, at += 2) view.setUint16(at, delta && i ? (a[i] - a[i - 1]) & 0xffff : a[i], true);
  };
  words(d.z);
  words(d.count);
  words(d.x, true);
  words(d.y, true);
  for (const a of [d.kind, d.tool, d.width, d.height]) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

export function decodeLayers(buf: ArrayBuffer): PlateLayers {
  const view = new DataView(buf);
  if (buf.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Not a layers file.');
  const length = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, length))) as LayersHeader;
  const { paths, points } = header;
  let at = 8 + length;
  const words = (n: number, delta = false) => {
    const a = new Uint16Array(n);
    for (let i = 0; i < n; i++, at += 2) a[i] = view.getUint16(at, true) + (delta && i ? a[i - 1] : 0);
    return a;
  };
  const bytes = () => new Uint8Array(buf, (at += paths) - paths, paths);
  return { ...header, z: words(paths), count: words(paths), x: words(points, true), y: words(points, true), kind: bytes(), tool: bytes(), width: bytes(), height: bytes() };
}
