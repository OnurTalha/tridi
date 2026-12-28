import type { ModelPart } from '../../shared/types.ts';

/**
 * Accumulates triangles from any model format, computing volume, surface area and
 * bounding boxes on the fly, and can serialise everything to a binary STL for preview.
 *
 * Structure: a model has parts (build items / objects); a part has meshes; each mesh is
 * assigned a filament slot. Volume is taken per mesh as |signed volume|, which is
 * robust to inverted normals and mirrored transforms.
 */
export class MeshBuilder {
  private pos = new Float32Array(9 * 8192);
  triangles = 0;
  volume = 0;
  area = 0;
  parts = 0;
  readonly min = [Infinity, Infinity, Infinity];
  readonly max = [-Infinity, -Infinity, -Infinity];
  readonly maxPartSize: [number, number, number] = [0, 0, 0];
  readonly slotVolumes = new Map<number, number>();

  private partMin = [Infinity, Infinity, Infinity];
  private partMax = [-Infinity, -Infinity, -Infinity];
  private partTris = 0;
  private partVolume = 0;
  private partArea = 0;
  private partPlate: number | undefined;
  readonly partList: ModelPart[] = [];
  private meshSigned = 0;
  private meshSlot = 1;

  /** `plate`: which of the file's plates it's on, if the file says. */
  beginPart(plate?: number): void {
    this.partPlate = plate;
    this.partVolume = this.volume;
    this.partArea = this.area;
    this.partMin = [Infinity, Infinity, Infinity];
    this.partMax = [-Infinity, -Infinity, -Infinity];
    this.partTris = 0;
  }

  endPart(): void {
    if (this.partTris === 0) return;
    this.parts++;
    this.partList.push({
      triangles: this.partTris,
      min: [this.partMin[0], this.partMin[1], this.partMin[2]],
      max: [this.partMax[0], this.partMax[1], this.partMax[2]],
      volume: this.volume - this.partVolume,
      area: this.area - this.partArea,
      plate: this.partPlate,
    });
    for (let i = 0; i < 3; i++) {
      this.maxPartSize[i] = Math.max(this.maxPartSize[i], this.partMax[i] - this.partMin[i]);
    }
  }

  beginMesh(slot: number): void {
    this.meshSigned = 0;
    this.meshSlot = slot;
  }

  endMesh(): void {
    const v = Math.abs(this.meshSigned) / 6;
    this.volume += v;
    this.slotVolumes.set(this.meshSlot, (this.slotVolumes.get(this.meshSlot) ?? 0) + v);
    this.meshSigned = 0;
  }

  add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): void {
    if (!(Number.isFinite(ax + ay + az + bx + by + bz + cx + cy + cz))) return;

    // Signed volume of the tetrahedron (origin, a, b, c) * 6.
    this.meshSigned += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    this.area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;

    this.grow(ax, ay, az);
    this.grow(bx, by, bz);
    this.grow(cx, cy, cz);

    if ((this.triangles + 1) * 9 > this.pos.length) {
      const next = new Float32Array(this.pos.length * 2);
      next.set(this.pos);
      this.pos = next;
    }
    const o = this.triangles * 9;
    const p = this.pos;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
    p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    p[o + 6] = cx; p[o + 7] = cy; p[o + 8] = cz;
    this.triangles++;
    this.partTris++;
  }

  private grow(x: number, y: number, z: number): void {
    const { min, max, partMin, partMax } = this;
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
    if (x < partMin[0]) partMin[0] = x; if (x > partMax[0]) partMax[0] = x;
    if (y < partMin[1]) partMin[1] = y; if (y > partMax[1]) partMax[1] = y;
    if (z < partMin[2]) partMin[2] = z; if (z > partMax[2]) partMax[2] = z;
  }

  size(): [number, number, number] {
    if (this.triangles === 0) return [0, 0, 0];
    return [this.max[0] - this.min[0], this.max[1] - this.min[1], this.max[2] - this.min[2]];
  }

  toBinaryStl(): Buffer {
    const n = this.triangles;
    const buf = Buffer.alloc(84 + n * 50);
    buf.write('printdesk preview', 0, 'ascii');
    buf.writeUInt32LE(n, 80);
    const p = this.pos;
    let o = 84;
    for (let t = 0; t < n; t++) {
      const i = t * 9;
      const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
      const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= len; ny /= len; nz /= len;
      buf.writeFloatLE(nx, o); buf.writeFloatLE(ny, o + 4); buf.writeFloatLE(nz, o + 8);
      for (let k = 0; k < 9; k++) buf.writeFloatLE(p[i + k], o + 12 + k * 4);
      o += 50; // 2-byte attribute count stays 0
    }
    return buf;
  }
}

/** 3MF affine transform: 12 numbers, row-major 4x3, applied to row vectors. */
export type Mat = number[];
export const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function parseTransform(s: string | undefined): Mat | null {
  if (!s) return null;
  const m = s.trim().split(/\s+/).map(Number);
  return m.length === 12 && m.every(Number.isFinite) ? m : null;
}

/** Combined transform equivalent to applying `a` first, then `b`. */
export function compose(a: Mat, b: Mat): Mat {
  const out = new Array<number>(12);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      let v = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      if (r === 3) v += b[9 + c];
      out[r * 3 + c] = v;
    }
  }
  return out;
}
