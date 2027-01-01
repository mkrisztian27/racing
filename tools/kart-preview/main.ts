/**
 * Dev page for the kart models: all eight pilots on turntables over a neutral neon floor, with
 * query parameters to force any state. Serve the repo root with Vite and open
 * /tools/kart-preview/index.html (see e2e/kart-preview.cjs).
 *
 * window.__kartPreview = { ready, stats } lets the browser script wait and read the numbers.
 */
import {
  Color,
  GridHelper,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { PILOTS } from '@/core/catalog';
import type { KartState } from '@/core/sim';
import { PILOT_IDS, type ItemId, type Quality } from '@/core/types';
import { createKartVisual, createPilotBust, type KartVisual } from '@/render/karts';
import { sampleKartState } from '@/render/karts/sample-state';

interface PreviewStats {
  pilot: string;
  calls: number;
  triangles: number;
}
interface PreviewHandle {
  ready: boolean;
  stats: PreviewStats[];
}
declare global {
  interface Window {
    __kartPreview?: PreviewHandle;
  }
}

const params = new URLSearchParams(location.search);
const state = params.get('state') ?? '';
const quality = (
  ['low', 'medium', 'high'].includes(params.get('quality') ?? '') ? params.get('quality') : 'high'
) as Quality;
const item = Math.max(0, Math.min(9, Number(params.get('item') ?? 0) | 0)) as ItemId;
const fixedAngle = params.has('angle') ? (Number(params.get('angle')) * Math.PI) / 180 : null;
const steer = Number(params.get('steer') ?? 0) || 0;
const speed = params.has('speed') ? Number(params.get('speed')) || 0 : 22;
const busts = params.get('bust') === '1';
/** `only=pix,rook` shows just those pilots, in one row and closer up. */
const only = (params.get('only') ?? '')
  .split(',')
  .filter((id) => (PILOT_IDS as readonly string[]).includes(id));
const shown = only.length > 0 ? PILOT_IDS.filter((id) => only.includes(id)) : PILOT_IDS;

/** Switches on what `?state=` asks for. Timers are held, so the state lasts as long as the page. */
function force(k: KartState, time: number): void {
  k.speed = speed;
  k.steer = steer;
  k.input.throttle = 1;
  k.item = item;
  k.itemCount = item ? 1 : 0;
  switch (state) {
    case 'drift1':
    case 'drift2':
    case 'drift3':
      k.driftDir = steer < 0 ? -1 : 1;
      k.driftTier = Number(state.slice(5)) as 1 | 2 | 3;
      k.steer = k.driftDir * 0.7;
      break;
    case 'boost':
      k.boostT = 1;
      k.boostMul = 1.3;
      k.speed = 36;
      break;
    case 'spin':
      k.spinT = 1;
      k.speed = 6;
      break;
    case 'blink':
      k.invulnT = 1;
      break;
    case 'shield':
      k.shieldT = 5;
      break;
    case 'warp':
      k.warpT = 2;
      k.boostT = 2;
      k.boostMul = 1.6;
      k.speed = 46;
      break;
    case 'stall':
      k.stallT = 1;
      k.speed = 0;
      k.input.throttle = 0;
      break;
    case 'respawn':
      k.respawnT = 1;
      k.speed = 0;
      k.grounded = false;
      break;
    case 'finished':
      k.finished = true;
      k.speed = 12;
      break;
    case 'brake':
      k.input.brake = 1;
      k.input.throttle = 0;
      break;
    case 'roulette':
      k.rouletteT = 1;
      break;
    case 'lookback':
      k.input.lookBack = true;
      break;
    case 'hop':
      // A hop every second.
      k.hopT = Math.max(0, 0.3 - (((time % 1) + 1) % 1));
      break;
    case 'land':
      // In the air for half of every 1.2 s, so the landing squash keeps replaying.
      k.grounded = ((time % 1.2) + 1.2) % 1.2 > 0.6;
      break;
    default:
  }
}

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(1);
const scene = new Scene();
scene.background = new Color('#0a0b1c');
const camera = new PerspectiveCamera(22, 1, 0.1, 300);

// Neutral neon backdrop: a dark floor with a glowing grid.
const floor = new Mesh(new PlaneGeometry(400, 400), new MeshBasicMaterial({ color: '#10122a' }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.01;
const grid = new GridHelper(40, 40, '#3a2f8f', '#232a66');
const backdrop = new Group();
backdrop.add(floor, grid);
scene.add(backdrop);

const COLS = Math.min(4, shown.length);
const ROWS = Math.ceil(shown.length / COLS);
const SPACING_X = 3.2;
const SPACING_Z = 4.2;
const karts: { visual: KartVisual; state: KartState; turntable: Group }[] = [];
const all = new Group();
scene.add(all);
shown.forEach((pilot, n) => {
  const i = PILOT_IDS.indexOf(pilot);
  const col = n % COLS;
  const row = Math.floor(n / COLS);
  const turntable = new Group();
  turntable.position.set((col - (COLS - 1) / 2) * SPACING_X, 0, (row - (ROWS - 1) / 2) * SPACING_Z);
  const visual = createKartVisual(pilot, i, quality);
  turntable.add(visual.object);
  if (busts) {
    const bust: Object3D = createPilotBust(pilot, i, quality);
    bust.position.set(0, 2.2, 0);
    turntable.add(bust);
  }
  all.add(turntable);
  karts.push({ visual, state: sampleKartState(i, pilot, i), turntable });
});

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Frame the whole grid whatever the window shape: far away through a long lens, so both rows look alike.
  const wide = COLS * SPACING_X + 1;
  const deep = ROWS * SPACING_Z + (busts ? 3 : 0);
  const distance = Math.max(wide / camera.aspect, deep * 0.72) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  camera.position.set(0, 0.45 * distance + 0.8, 0.9 * distance);
  camera.lookAt(0, busts ? 1.5 : 0.8, 0);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/** Draw calls and triangles of each kart alone, in the state being shown, straight from the renderer. */
function measure(): PreviewStats[] {
  const stats: PreviewStats[] = [];
  backdrop.visible = false;
  for (const k of karts) {
    for (const other of karts) other.turntable.visible = other === k;
    renderer.render(scene, camera);
    stats.push({
      pilot: k.state.setup.pilot,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    });
  }
  for (const k of karts) k.turntable.visible = true;
  backdrop.visible = true;
  return stats;
}

const handle: PreviewHandle = { ready: false, stats: [] };
window.__kartPreview = handle;
const statsBox = document.getElementById('stats') as HTMLDivElement;
if (params.get('labels') === '0') {
  statsBox.style.display = 'none';
  (document.getElementById('help') as HTMLDivElement).style.display = 'none';
}

let last = performance.now();
let time = 0;
let frames = 0;
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  for (const k of karts) {
    force(k.state, time);
    k.visual.update(k.state, dt, time);
    k.turntable.rotation.y = fixedAngle ?? time * 0.6;
  }
  frames++;
  // Sparks and smoke need a moment to fill before the numbers and pictures mean anything.
  if (frames === 40) {
    handle.stats = measure();
    statsBox.textContent =
      `${quality} quality${state ? `, state ${state}` : ''}\n` +
      handle.stats
        .map(
          (s) =>
            `${PILOTS[s.pilot as keyof typeof PILOTS].name.padEnd(9)} ${s.calls} calls  ${s.triangles} tris`,
        )
        .join('\n');
    handle.ready = true;
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
