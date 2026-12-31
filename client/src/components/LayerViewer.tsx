import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { api, errorMessage } from '../api.ts';
import { decimal } from '../lib/format.ts';
import { t, tr } from '../lib/i18n.tsx';
import { buildLayers, type LayersMesh } from '../lib/layersMesh.ts';
import { disposeGroup, makePlate, token } from '../lib/stage3d.ts';
import { useTheme } from '../lib/theme.ts';
import { decodeLayers, type LayersHeader } from '../../../shared/layers.ts';
import { Segmented } from './ui.tsx';

interface Props {
  uploadId: string;
  /** Which sliced file to show (the quote's `layers`). Null while it's being sliced. */
  of: string | null;
  /** The colour of each filament in the file. */
  colors: string[];
  bed: { x: number; y: number };
}

interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  layers: LayersMesh | null;
  plate: THREE.Group | null;
  /** Draws the next frame. Nothing is drawn while nothing changes. */
  draw: () => void;
}

/** The print as it was sliced: plate by plate, up to the layer picked with the slider. */
export function LayerViewer({ uploadId, of, colors, bed }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const [plates, setPlates] = useState<{ of: string; numbers: number[] } | null>(null);
  const [plate, setPlate] = useState<number | null>(null);
  const [shown, setShown] = useState<{ key: string; header: LayersHeader; size: [number, number]; hasSupports: boolean } | null>(null);
  const [layer, setLayer] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const { scheme } = useTheme();

  const numbers = plates && plates.of === of ? plates.numbers : null;
  const current = numbers && (plate !== null && numbers.includes(plate) ? plate : numbers[0]);
  const key = of && current ? `/api/uploads/${uploadId}/layers/${current}?of=${of}` : null;
  const loading = !error && (key === null || shown?.key !== key);
  const total = shown?.header.layers.length ?? 1;
  const latest = useRef({ layer, total });
  latest.current = { layer, total };

  // Scene setup, once.
  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.prepend(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
    camera.up.set(0, 0, 1);
    camera.position.set(150, -220, 160);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;

    let dirty = true;
    // Zooming moves the camera right away, not in the loop below.
    controls.addEventListener('change', () => (dirty = true));
    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      if (!dirty) return;
      dirty = false;
      renderer.render(scene, camera);
    };
    const stage: Stage = { scene, camera, controls, layers: null, plate: null, draw: () => (dirty = true) };
    stageRef.current = stage;
    loop();

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      stage.layers?.setPixel(pixelAt(camera, host));
      dirty = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      stage.layers?.dispose();
      disposeGroup(scene);
      renderer.dispose();
      renderer.domElement.remove();
      stageRef.current = null;
    };
  }, []);

  // Which plates the sliced file has.
  useEffect(() => {
    if (!of) return;
    let cancelled = false;
    setError(null);
    api<{ plates: number[] }>(`/uploads/${uploadId}/layers?of=${of}`)
      .then((r) => !cancelled && (r.plates.length ? setPlates({ of, numbers: r.plates }) : setError(t('The file has no layers to show.'))))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [uploadId, of]);

  // The picked plate.
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    setError(null);
    fetch(key, { credentials: 'same-origin' })
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't load the layers.");
        return decodeLayers(await r.arrayBuffer());
      })
      .then((data) => {
        const stage = stageRef.current;
        if (cancelled || !stage) return;
        const [x0, y0, x1, y1] = data.bed ?? [0, 0, bed.x, bed.y];
        const next = buildLayers(data, [(x0 + x1) / 2, (y0 + y1) / 2]);
        const first = !stage.layers;
        if (stage.layers) {
          stage.scene.remove(stage.layers.group);
          stage.layers.dispose();
        }
        stage.layers = next;
        stage.scene.add(next.group);
        next.setPixel(pixelAt(stage.camera, hostRef.current!));
        const n = data.layers.length;
        // Sliced again with other settings: the same view, from the top if it was at the top.
        const same = !first && shown?.key.split('?')[0] === key.split('?')[0];
        if (!same) look(stage, next.box);
        const was = latest.current;
        const at = same && was.layer < was.total ? Math.min(was.layer, n) : n;
        next.show(at);
        setLayer(at);
        setShown({ key, header: { bed: data.bed, paths: data.paths, points: data.points, layers: data.layers }, size: [x1 - x0, y1 - y0], hasSupports: next.hasSupports });
        stage.draw();
      })
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const stage = stageRef.current!;
    stage.layers?.show(Math.min(layer, total));
    stage.draw();
  }, [layer, total]);

  useEffect(() => {
    const stage = stageRef.current!;
    const el = hostRef.current!;
    stage.layers?.setColors(colors, token(el, '--line-strong', '#8C8174'));
    stage.draw();
  }, [colors.join(), scheme, shown?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const [w, d] = shown?.size ?? [bed.x, bed.y];
  useEffect(() => {
    const stage = stageRef.current!;
    if (stage.plate) {
      stage.scene.remove(stage.plate);
      disposeGroup(stage.plate);
    }
    stage.plate = makePlate(w, d, hostRef.current!);
    stage.scene.add(stage.plate);
    stage.draw();
  }, [w, d, scheme]);

  const z = shown?.header.layers[layer - 1]?.z ?? 0;
  return (
    <div className="layer-view">
      <div className={`viewer ${loading || error ? 'waiting' : ''}`} ref={hostRef}>
        {error ? (
          <div className="viewer-overlay">{error}</div>
        ) : loading ? (
          <div className="viewer-overlay stack" style={{ gap: 'var(--space-2)' }} role="status">
            <span className="spinner" />
            <span>{of ? t('Loading the layers…') : t('Slicing…')}</span>
          </div>
        ) : (
          <div className="viewer-hint">{t('Drag to rotate · scroll or pinch to zoom')}</div>
        )}
      </div>
      <div className="card card-tight stack">
        {numbers && numbers.length > 1 && (
          <Segmented value={current!} options={numbers.map((n) => ({ value: n, label: t('Plate {n}', { n }) }))} onChange={setPlate} label={t('Plate')} />
        )}
        <div className="row-between">
          <span className="small">{tr('Layer <b>{n}</b> of {total}', { n: shown ? layer : '–', total: shown ? total : '–' })}</span>
          <span className="fig-sm muted">{shown ? `${decimal(z, 2)} mm` : ''}</span>
        </div>
        <input
          type="range"
          min={1}
          max={total}
          value={layer}
          disabled={!shown || !!error}
          onChange={(e) => setLayer(Number(e.target.value))}
          aria-label={t('Layer')}
          aria-valuetext={t('Layer {n} of {total}, {z} mm', { n: layer, total, z: decimal(z, 2) })}
        />
        {shown?.hasSupports && <span className="small muted">{t('Supports are shown in grey.')}</span>}
      </div>
    </div>
  );
}

/** How big a pixel is at 1 mm from the camera. */
const pixelAt = (camera: THREE.PerspectiveCamera, host: HTMLElement) =>
  (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / ((host.clientHeight || 1) * Math.min(window.devicePixelRatio, 2));

/** Points the camera at the print, from the same side as the model preview. */
function look(stage: Stage, box: THREE.Box3): void {
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.length() / 2, 10);
  const distance = (radius / Math.sin(THREE.MathUtils.degToRad(stage.camera.fov / 2))) * 1.05;
  const centre = box.getCenter(new THREE.Vector3());
  stage.controls.target.copy(centre);
  stage.camera.position.set(0.55, -0.95, 0.6).normalize().multiplyScalar(distance).add(centre);
  stage.camera.near = distance / 200;
  stage.camera.far = distance * 50;
  stage.camera.updateProjectionMatrix();
  stage.controls.update();
}
