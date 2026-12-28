import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { t } from '../lib/i18n.tsx';
import { useTheme } from '../lib/theme.ts';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type { ModelPart } from '../../../shared/types.ts';
import type { PlateLayout } from '../../../shared/plates.ts';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

interface Props {
  /** An STL file to show, or… */
  url?: string;
  /** …a model built in code (the landing page's example). */
  geometry?: THREE.BufferGeometry;
  color: string;
  /** Turns slowly until someone drags it (not when the device asks for less motion). */
  autoRotate?: boolean;
  /** Scroll or pinch to zoom, and pan. Off where the page itself should scroll. */
  zoom?: boolean;
  /** Camera distance as a multiple of what just fits the model, and where it looks (0 = the model's foot, 1 = its top). */
  fit?: number;
  aim?: number;
  /** Moves the picture right and down by these fractions of the view, e.g. to leave room for a card over a corner. */
  shift?: [number, number];
  plate?: { x: number; y: number };
  /** When the model needs several plates: where they are, and where the parts go. */
  layout?: PlateLayout | null;
  parts?: ModelPart[];
  /** Filled with a function that returns a PNG data URL of the current view. */
  captureRef?: MutableRefObject<(() => string | null) | null>;
  /** Called each time a model has loaded and is on screen. */
  onReady?: () => void;
}

interface Stage {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  material: THREE.MeshStandardMaterial;
  mesh: THREE.Mesh | null;
  plate: THREE.Group | null;
  /** The model's points as loaded, before it's moved to the middle or onto its plates. */
  original: Float32Array | null;
  /** Fits the canvas and camera to the viewer's size (and the current shift). */
  resize: () => void;
}

/** A colour token from the page (tokens.css), so the plate follows the theme. */
function token(el: Element, name: string, fallback: string): THREE.Color {
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return new THREE.Color(/^#[0-9a-f]{3,8}$/i.test(value) ? value.slice(0, 7) : fallback);
}

function makePlate(x: number, y: number, el: Element): THREE.Group {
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

function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}

export function ModelViewer({ url, geometry, color, plate, captureRef, onReady, autoRotate = false, zoom = true, fit = 1.05, aim = 0.5, shift, layout, parts }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const shiftRef = useRef(shift);
  shiftRef.current = shift;
  const layoutKey = JSON.stringify([layout ?? null, layout && plate]);
  const arranged = useRef(layoutKey);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  /** Puts the model on its plate or plates, with the middle of it all at the origin, and points the camera at it. */
  const arrange = (stage: Stage) => {
    if (!stage.mesh || !stage.original) return;
    const geometry = stage.mesh.geometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const pos = position.array as Float32Array;
    pos.set(stage.original);
    if (layout?.moves && parts) {
      let v = 0;
      parts.forEach((part, i) => {
        const { x, y, turned } = layout.moves![i];
        const cx = (part.min[0] + part.max[0]) / 2;
        const cy = (part.min[1] + part.max[1]) / 2;
        for (const end = v + part.triangles * 9; v < end; v += 3) {
          const dx = pos[v] - cx;
          const dy = pos[v + 1] - cy;
          pos[v] = x + (turned ? -dy : dx);
          pos[v + 1] = y + (turned ? dx : dy);
          pos[v + 2] -= part.min[2];
        }
      });
    }
    position.needsUpdate = true;
    if (layout) geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const model = geometry.boundingBox!;
    const all = model.clone();
    if (layout && plate) {
      for (const p of layout.plates) {
        all.expandByPoint(new THREE.Vector3(p.x - plate.x / 2, p.y - plate.y / 2, model.min.z));
        all.expandByPoint(new THREE.Vector3(p.x + plate.x / 2, p.y + plate.y / 2, model.min.z));
      }
    }
    const center = all.getCenter(new THREE.Vector3());
    const size = all.getSize(new THREE.Vector3());
    geometry.translate(-center.x, -center.y, -model.min.z);
    geometry.computeBoundingSphere();
    // The plates move with the model.
    stage.plate?.position.set(layout ? -center.x : 0, layout ? -center.y : 0, 0);

    const radius = Math.max(size.length() / 2, 10);
    const dist = (radius / Math.sin(THREE.MathUtils.degToRad(stage.camera.fov / 2))) * (layout ? fit * 0.75 : fit); // plates are flat, so they fit from closer
    const dir = new THREE.Vector3(0.55, -0.95, 0.6).normalize();
    stage.controls.target.set(0, 0, size.z * aim);
    stage.camera.position.copy(dir.multiplyScalar(dist).add(stage.controls.target));
    stage.camera.near = dist / 200;
    stage.camera.far = dist * 50;
    stage.camera.updateProjectionMatrix();
    stage.controls.update();
  };
  const arrangeRef = useRef(arrange);
  arrangeRef.current = arrange;
  // Light or dark: the plate is redrawn in the new colours when it changes.
  const { scheme } = useTheme();

  // Scene setup, once.
  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
    camera.up.set(0, 0, 1); // printers are Z-up
    camera.position.set(150, -220, 160);

    // Soft studio light: no environment map, no floor reflection.
    const hemi = new THREE.HemisphereLight(0xffffff, 0x6b6157, 1.4);
    hemi.position.set(0, 0, 1);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -1.4, 2.2);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    rim.position.set(-1.5, 1.2, 0.8);
    scene.add(rim);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.enableZoom = zoom;
    controls.enablePan = zoom;
    controls.autoRotate = autoRotate && window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
    controls.autoRotateSpeed = 1.2;
    // Once someone turns it themselves, it stays where they left it.
    controls.addEventListener('start', () => {
      controls.autoRotate = false;
    });

    const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.55, metalness: 0.04 });
    const stage: Stage = { renderer, scene, camera, controls, material, mesh: null, plate: null, original: null, resize: () => {} };
    stageRef.current = stage;

    // Only draw while the viewer is on screen.
    let onScreen = true;
    const io = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
    });
    io.observe(host);
    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      if (!onScreen) return;
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // The model still turns about its own centre; only where it appears in the view moves.
      const s = shiftRef.current;
      if (s) camera.setViewOffset(w, h, -s[0] * w, -s[1] * h, w, h);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    };
    stage.resize = resize;
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    if (captureRef) {
      captureRef.current = () => {
        if (!stage.mesh) return null; // not loaded yet: an empty plate is no thumbnail
        try {
          if (stage.plate) stage.plate.visible = false;
          renderer.render(scene, camera);
          const src = renderer.domElement;
          const size = 360;
          const scale = Math.min(size / src.width, size / src.height);
          const c = document.createElement('canvas');
          c.width = Math.round(src.width * scale);
          c.height = Math.round(src.height * scale);
          c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
          return c.toDataURL('image/png');
        } catch {
          return null;
        } finally {
          if (stage.plate) stage.plate.visible = true;
        }
      };
    }

    return () => {
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      controls.dispose();
      disposeGroup(scene);
      renderer.dispose();
      renderer.domElement.remove();
      if (captureRef) captureRef.current = null;
      stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the model.
  useEffect(() => {
    const stage = stageRef.current!;
    let cancelled = false;
    setStatus('loading');
    const loaded: Promise<THREE.BufferGeometry> = geometry
      ? Promise.resolve(geometry)
      : fetch(url ?? '', { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((buf) => {
            const g = new STLLoader().parse(buf);
            g.computeVertexNormals();
            return g;
          });
    loaded
      .then((geometry) => {
        if (cancelled) return;
        if (stage.mesh) {
          stage.scene.remove(stage.mesh);
          if (stage.mesh.geometry !== geometry) stage.mesh.geometry.dispose();
        }
        stage.original = (geometry.getAttribute('position').array as Float32Array).slice();
        stage.mesh = new THREE.Mesh(geometry, stage.material);
        stage.scene.add(stage.mesh);
        arrangeRef.current(stage); // the latest: the printer may have changed while it loaded
        setStatus('ready');
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, [url, geometry]);

  useEffect(() => {
    // Only on the change to 'ready': a new url first goes back to 'loading', so the previous model never counts.
    if (status === 'ready') onReady?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    stageRef.current?.material.color.set(color);
  }, [color]);

  useEffect(() => {
    stageRef.current?.resize();
  }, [shift?.[0], shift?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const stage = stageRef.current!;
    const offset = stage.plate?.position.clone();
    if (stage.plate) {
      stage.scene.remove(stage.plate);
      disposeGroup(stage.plate);
      stage.plate = null;
    }
    if (plate) {
      stage.plate = new THREE.Group();
      for (const p of layout?.plates ?? [{ x: 0, y: 0 }]) {
        const one = makePlate(plate.x, plate.y, hostRef.current!);
        one.position.set(p.x, p.y, 0);
        stage.plate.add(one);
      }
      stage.scene.add(stage.plate);
    }
    // Another printer can need other plates. A change of theme alone keeps the view as it is.
    if (arranged.current !== layoutKey) arrange(stage);
    else if (stage.plate && offset) stage.plate.position.copy(offset);
    arranged.current = layoutKey;
  }, [plate?.x, plate?.y, layoutKey, scheme]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="viewer" ref={hostRef}>
      {status !== 'ready' && (
        <div className="viewer-overlay">{status === 'loading' ? <span className="spinner" /> : t("Couldn't load the 3D preview.")}</div>
      )}
      {status === 'ready' && <div className="viewer-hint">{zoom ? t('Drag to rotate · scroll or pinch to zoom') : t('Drag to rotate')}</div>}
    </div>
  );
}
