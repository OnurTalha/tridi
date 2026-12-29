// What the model and layer previews have in common: the printer's plate and the light.
import * as THREE from 'three';

/** Soft studio light: no environment map, no floor reflection. The layer preview's shader does the same sums. */
export const LIGHT: { ground: number; ambient: number; key: Lamp; rim: Lamp } = {
  ground: 0x6b6157,
  ambient: 1.4,
  key: { from: [1, -1.4, 2.2], strength: 1.6 },
  rim: { from: [-1.5, 1.2, 0.8], strength: 0.6 },
};
interface Lamp {
  from: [number, number, number];
  strength: number;
}

export function addStudioLight(scene: THREE.Scene): void {
  const hemi = new THREE.HemisphereLight(0xffffff, LIGHT.ground, LIGHT.ambient);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  for (const { from, strength } of [LIGHT.key, LIGHT.rim]) {
    const light = new THREE.DirectionalLight(0xffffff, strength);
    light.position.set(...from);
    scene.add(light);
  }
}

/** A colour token from the page (tokens.css), so the plate follows the theme. */
export function token(el: Element, name: string, fallback: string): THREE.Color {
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return new THREE.Color(/^#[0-9a-f]{3,8}$/i.test(value) ? value.slice(0, 7) : fallback);
}

export function makePlate(x: number, y: number, el: Element): THREE.Group {
  const lines = token(el, '--line-strong', '#8C8174');
  const fillColor = token(el, '--line', '#E2D9CB');
  const g = new THREE.Group();
  const step = 10;
  const pts: number[] = [];
  for (let i = -x / 2; i <= x / 2 + 0.01; i += step) pts.push(i, -y / 2, 0, i, y / 2, 0);
  for (let j = -y / 2; j <= y / 2 + 0.01; j += step) pts.push(-x / 2, j, 0, x / 2, j, 0);
  const grid = new THREE.BufferGeometry();
  grid.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ color: lines, transparent: true, opacity: 0.3 })));

  const outline = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-x / 2, -y / 2, 0),
    new THREE.Vector3(x / 2, -y / 2, 0),
    new THREE.Vector3(x / 2, y / 2, 0),
    new THREE.Vector3(-x / 2, y / 2, 0),
    new THREE.Vector3(-x / 2, -y / 2, 0),
  ]);
  g.add(new THREE.Line(outline, new THREE.LineBasicMaterial({ color: lines, transparent: true, opacity: 0.9 })));

  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(x, y),
    new THREE.MeshBasicMaterial({ color: fillColor, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
  );
  fill.position.z = -0.05;
  g.add(fill);
  return g;
}

export function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
