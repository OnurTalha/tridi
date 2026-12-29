/**
 * Draws a plate's layers (shared/layers.ts): every printed line is a bead with the line's width and
 * height, one instance each.
 *
 * The outside of the print is one mesh, in print order, so showing it up to a layer is a matter of
 * how many instances are drawn. The infill is only seen from above, in the top layers of what's
 * shown, so only those are drawn.
 */
import * as THREE from 'three';
import { LINE_KINDS, ORIGIN, UNIT, type LineKind, type PlateLayers } from '../../../shared/layers.ts';
import { LIGHT } from './stage3d.ts';

/** Layers of infill drawn below the top one. */
const INFILL_DEPTH = 40;
/** from (x, y, z), to (x, y), width, height, look */
const STRIDE = 8;
const MAX_TOOLS = 32;
const LYING = 32;
const SUPPORT = 64;
const SPARSE = 128;
/** How far down the gaps in the infill get dark, mm. */
const GAP_DEPTH = 5;

const is = (...kinds: LineKind[]) => LINE_KINDS.map((k) => kinds.includes(k));
const INSIDE = is('sparse', 'solid');
const SUPPORTS = is('support', 'interface');
/** Seen from the side, as part of a wall. The others are seen from above. */
const UPRIGHT = is('outer', 'overhang', 'support', 'tower', 'sparse');
const SPARSE_KIND = LINE_KINDS.indexOf('sparse');

export interface LayersMesh {
  group: THREE.Group;
  /** The print's size, for the camera. */
  box: THREE.Box3;
  hasSupports: boolean;
  /** Shows the print up to a layer, 1 … layers. */
  show: (layer: number) => void;
  /** `grey`: what supports look like, and what the layers below the picked one lean to. */
  setColors: (tools: string[], grey: THREE.Color) => void;
  /** Size of a pixel at a distance of 1 mm. */
  setPixel: (size: number) => void;
  dispose: () => void;
}

const vertexShader = /* glsl */ `
  attribute vec3 from;
  attribute vec2 to;
  attribute vec3 line;
  uniform vec3 tools[${MAX_TOOLS}];
  uniform vec3 grey;
  uniform int current;
  uniform float top;
  uniform float pixel;
  varying vec3 vNormal;
  varying vec3 vColor;

  void main() {
    vec2 along = to - from.xy;
    vec2 dir = along / max(length(along), 1e-4);
    vec2 side = vec2(-dir.y, dir.x);
    float w = line.x * 0.53; // a little wider than half, so neighbours leave no cracks
    float h = line.y * 0.53;
    vec3 p = vec3(mix(from.xy, to, position.x) + dir * (position.x * 2.0 - 1.0) * w * 0.7 + side * position.y * w, from.z + position.z * h);

    int look = int(line.z + 0.5);
    int tool = look % ${LYING};
    bool lying = (look / ${LYING}) % 2 == 1;
    bool isSupport = (look / ${SUPPORT}) % 2 == 1;
    bool isSparse = look >= ${SPARSE};

    // From far away the beads are smaller than a pixel: light them as the surface they make together.
    vec3 view = cameraPosition - p;
    vec3 surface = lying ? vec3(0.0, 0.0, view.z < 0.0 ? -1.0 : 1.0) : vec3(side * (dot(side, view.xy) < 0.0 ? -1.0 : 1.0), 0.0);
    float small = smoothstep(0.2, 0.9, length(view) * pixel / line.y);
    vNormal = mix(vec3(side * position.y, position.z), surface, small);

    vec3 color = tools[tool];
    if (isSupport) color = mix(color, grey, 0.7);
    if (gl_InstanceID < current) color = mix(color, grey, 0.25);
    if (isSparse) color *= mix(1.0, 0.35, clamp((top - p.z) / ${GAP_DEPTH.toFixed(1)}, 0.0, 1.0));
    vColor = color;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;

const vec = (v: number[]) => `vec3(${v.map((n) => n.toFixed(4)).join(', ')})`;
const light = ({ from, strength }: typeof LIGHT.key) => `${strength.toFixed(2)} * max(dot(n, ${vec(new THREE.Vector3(...from).normalize().toArray())}), 0.0)`;

const fragmentShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 light = mix(${vec(new THREE.Color(LIGHT.ground).toArray())}, vec3(1.0), 0.5 * n.z + 0.5) * ${LIGHT.ambient.toFixed(2)}
      + ${light(LIGHT.key)} + ${light(LIGHT.rim)};
    gl_FragColor = vec4(vColor * light / 3.14159, 1.0);
    #include <colorspace_fragment>
  }
`;

/** A bead: a diamond along x from 0 to 1. y and z are -1 … 1. */
function bead(): { position: THREE.BufferAttribute; index: THREE.BufferAttribute } {
  const corners = [[-1, 0], [0, 1], [1, 0], [0, -1]];
  const position = new Float32Array([0, 1].flatMap((x) => corners.flatMap(([y, z]) => [x, y, z])));
  const index = new Uint16Array(corners.flatMap((_, i) => [i, 4 + i, (i + 1) % 4, (i + 1) % 4, 4 + i, 4 + ((i + 1) % 4)]));
  return { position: new THREE.BufferAttribute(position, 3), index: new THREE.BufferAttribute(index, 1) };
}

function beads(data: Float32Array, usage: THREE.Usage): { geometry: THREE.InstancedBufferGeometry; buffer: THREE.InstancedInterleavedBuffer } {
  const geometry = new THREE.InstancedBufferGeometry();
  const { position, index } = bead();
  geometry.setAttribute('position', position);
  geometry.setIndex(index);
  const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE);
  buffer.setUsage(usage);
  geometry.setAttribute('from', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute('to', new THREE.InterleavedBufferAttribute(buffer, 2, 3));
  geometry.setAttribute('line', new THREE.InterleavedBufferAttribute(buffer, 3, 5));
  geometry.instanceCount = 0;
  return { geometry, buffer };
}

/** `centre`: the middle of the plate, which goes to the origin. */
export function buildLayers(d: PlateLayers, centre: [number, number]): LayersMesh {
  let inside = 0;
  for (let p = 0; p < d.paths; p++) if (INSIDE[d.kind[p]]) inside += d.count[p] - 1;
  const outer = new Float32Array((d.points - d.paths - inside) * STRIDE);
  const inner = new Float32Array(inside * STRIDE);
  /** How many lines there are up to and including each layer; [0] is 0. */
  const outerEnd = new Uint32Array(d.layers.length + 1);
  const innerEnd = new Uint32Array(d.layers.length + 1);

  const box = new THREE.Box3();
  let hasSupports = false;
  let o = 0;
  let i = 0;
  let path = 0;
  let point = 0;
  const dx = ORIGIN - centre[0];
  const dy = ORIGIN - centre[1];
  d.layers.forEach((layer, l) => {
    for (const end = path + layer.paths; path < end; path++) {
      const kind = d.kind[path];
      const height = d.height[path] * UNIT;
      const top = d.z[path] * UNIT;
      const look = (d.tool[path] % MAX_TOOLS) + (UPRIGHT[kind] ? 0 : LYING) + (SUPPORTS[kind] ? SUPPORT : 0) + (kind === SPARSE_KIND ? SPARSE : 0);
      hasSupports ||= SUPPORTS[kind];
      box.min.z = Math.min(box.min.z, top - height);
      box.max.z = Math.max(box.max.z, top);
      for (const last = point + d.count[path] - 1; point <= last; point++) {
        const x = d.x[point] * UNIT + dx;
        const y = d.y[point] * UNIT + dy;
        if (x < box.min.x) box.min.x = x;
        if (x > box.max.x) box.max.x = x;
        if (y < box.min.y) box.min.y = y;
        if (y > box.max.y) box.max.y = y;
        if (point === last) continue;
        const row = [x, y, top - height / 2, d.x[point + 1] * UNIT + dx, d.y[point + 1] * UNIT + dy, d.width[path] * UNIT, height, look];
        if (INSIDE[kind]) inner.set(row, i++ * STRIDE);
        else outer.set(row, o++ * STRIDE);
      }
    }
    outerEnd[l + 1] = o;
    innerEnd[l + 1] = i;
  });

  let most = 0;
  for (let l = 1; l <= d.layers.length; l++) most = Math.max(most, innerEnd[l] - innerEnd[Math.max(0, l - INFILL_DEPTH)]);
  const shell = beads(outer, THREE.StaticDrawUsage);
  const infill = beads(new Float32Array(Math.max(1, most) * STRIDE), THREE.DynamicDrawUsage);

  const shared = {
    tools: { value: Array.from({ length: MAX_TOOLS }, () => new THREE.Color('#9aa3af')) },
    grey: { value: new THREE.Color() },
    top: { value: 0 },
    pixel: { value: 0.001 },
  };
  const material = () => new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.DoubleSide, uniforms: { ...shared, current: { value: 0 } } });
  const group = new THREE.Group();
  const [shellMesh, infillMesh] = [shell, infill].map(({ geometry }) => {
    const mesh = new THREE.Mesh(geometry, material());
    mesh.frustumCulled = false; // its real size isn't in the geometry
    group.add(mesh);
    return mesh;
  });

  return {
    group,
    box,
    hasSupports,
    show(layer) {
      const all = layer >= d.layers.length;
      shared.top.value = d.layers[layer - 1].z;
      shell.geometry.instanceCount = outerEnd[layer];
      shellMesh.material.uniforms.current.value = all ? 0 : outerEnd[layer - 1];
      const from = innerEnd[Math.max(0, layer - INFILL_DEPTH)];
      (infill.buffer.array as Float32Array).set(inner.subarray(from * STRIDE, innerEnd[layer] * STRIDE));
      infill.buffer.needsUpdate = true;
      infill.geometry.instanceCount = innerEnd[layer] - from;
      infillMesh.material.uniforms.current.value = all ? 0 : innerEnd[layer - 1] - from;
    },
    setColors(tools, grey) {
      shared.tools.value.forEach((c, n) => c.set(tools[n] ?? tools[0] ?? '#9aa3af'));
      shared.grey.value.copy(grey);
    },
    setPixel(size) {
      shared.pixel.value = size;
    },
    dispose() {
      for (const mesh of [shellMesh, infillMesh]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
