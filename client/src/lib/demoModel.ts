// A model built in code for the landing page: a twisted, ribbed vase, the kind of thing people
// print. Solid walls, a floor and a rim, so it renders like a real print in the model viewer.
import * as THREE from 'three';

export function twistedVase(): THREE.BufferGeometry {
  const H = 120; // height, mm
  const WALL = 1.8;
  const FLOOR = 2;
  const SEG = 180;
  const ROWS = 90;
  const LOBES = 9;
  const TWIST = Math.PI * 0.6;
  const radius = (t: number) => 27 + 15 * Math.sin(Math.PI * (0.12 + 0.78 * t)) - 3 * t;
  const lobe = (theta: number, t: number) => 1 + 0.075 * Math.cos(LOBES * (theta + TWIST * t));

  const pos: number[] = [];
  const idx: number[] = [];
  /** A ring of SEG points at height z; returns the index of its first point. */
  const ring = (z: number, inset: number) => {
    const start = pos.length / 3;
    const t = z / H;
    for (let i = 0; i < SEG; i++) {
      const th = (i / SEG) * Math.PI * 2;
      const r = radius(t) * lobe(th, t) - inset;
      pos.push(r * Math.cos(th), r * Math.sin(th), z);
    }
    return start;
  };
  const point = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    return pos.length / 3 - 1;
  };
  /** Joins two rings with quads; `out` faces away from the centre, otherwise towards it. */
  const band = (a: number, b: number, out: boolean) => {
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      if (out) idx.push(a + i, a + j, b + j, a + i, b + j, b + i);
      else idx.push(a + i, b + j, a + j, a + i, b + i, b + j);
    }
  };

  // Walls: shared points within each wall keep it smooth; rim and floors get their own, for crisp edges.
  let prev = -1;
  for (let k = 0; k <= ROWS; k++) {
    const r = ring((k / ROWS) * H, 0);
    if (prev >= 0) band(prev, r, true);
    prev = r;
  }
  prev = -1;
  for (let k = 0; k <= ROWS; k++) {
    const r = ring(FLOOR + (k / ROWS) * (H - FLOOR), WALL);
    if (prev >= 0) band(prev, r, false);
    prev = r;
  }
  // Rim, facing up.
  const rimOut = ring(H, 0);
  const rimIn = ring(H, WALL);
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG;
    idx.push(rimOut + i, rimOut + j, rimIn + j, rimOut + i, rimIn + j, rimIn + i);
  }
  // Underside, facing down, and the floor inside, facing up.
  const base = ring(0, 0);
  const baseC = point(0, 0, 0);
  const floor = ring(FLOOR, WALL);
  const floorC = point(0, 0, FLOOR);
  for (let i = 0; i < SEG; i++) {
    const j = (i + 1) % SEG;
    idx.push(baseC, base + j, base + i);
    idx.push(floorC, floor + i, floor + j);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
