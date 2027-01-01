/**
 * Dev page for the kart models: all eight pilots on turntables over a neutral neon floor, with
 * query parameters to force any state. Serve the repo root with Vite and open
 * /tools/kart-preview/index.html (see e2e/kart-preview.cjs).
 *
 * window.__kartPreview = { ready, stats } lets the browser script wait and read the numbers.
 */
import {
  CanvasTexture,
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
import { PILOT_IDS, type ItemId, type PilotId, type Quality } from '@/core/types';
import { BASE_FOV, verticalFovFor } from '@/render/camera/fov';
import { CHASE_BACK, CHASE_UP } from '@/render/camera/rig';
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
  /** Stops drawing for good: the page costs nothing while its picture is saved. */
  pause(): void;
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
/**
 * view=chase  the first pilot shown as the player sees it all race (the game's own chase camera: 4.4 m behind, 1.9 m up,
 *             looking forward), with the other pilots ahead at 9 to 60 m: the distant, tiny view.
 * view=turn   one pilot four times: front three-quarter, side, rear three-quarter, straight behind.
 * view=top    the grid seen from straight above.
 * view=bust   only the menu busts, as portraits.
 * seat=N      every kart in seat N's colour (to compare two players with the same pilot).
 */
const view = params.get('view') ?? 'grid';
const seatOverride = params.has('seat') ? Number(params.get('seat')) | 0 : null;
const reducedMotion = params.get('calm') === '1';
const zoom = Math.max(1, Number(params.get('zoom') ?? 1) || 1);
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

const TURN_ANGLES = [205, 90, 35, 0];
const chase = view === 'chase';
const turn = view === 'turn';
const portraits = view === 'bust';
const lineup: PilotId[] = turn ? TURN_ANGLES.map(() => shown[0] as PilotId) : [...shown];
const COLS = Math.min(4, lineup.length);
const ROWS = Math.ceil(lineup.length / COLS);
const SPACING_X = portraits ? 1.7 : 3.2;
const SPACING_Z = 4.2;
/** Where the pilots ahead of the chase camera sit: metres ahead, metres to the side. */
const AHEAD: [number, number][] = [
  [9, -2.6],
  [14, 2.4],
  [22, -1.2],
  [30, 2.8],
  [40, -3],
  [50, 0.6],
  [60, 3],
];
/**
 * A soft contact shadow, as the race scene draws under every kart (it is not part of the kart
 * model, so the preview brings its own): a blurred dark blob from a small generated texture.
 */
function makeBlob(): MeshBasicMaterial {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const fade = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  fade.addColorStop(0, 'rgba(0,0,0,0.62)');
  fade.addColorStop(0.55, 'rgba(0,0,0,0.4)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  return new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true, depthWrite: false });
}
const blobMaterial = makeBlob();
const blobGeometry = new PlaneGeometry(1, 1);
const blobs: Mesh[] = [];
const karts: { visual: KartVisual; state: KartState; turntable: Group; angle: number | null }[] = [];
const all = new Group();
scene.add(all);
lineup.forEach((pilot, n) => {
  const i = PILOT_IDS.indexOf(pilot);
  const seat = seatOverride ?? (turn ? 0 : i);
  const col = n % COLS;
  const row = Math.floor(n / COLS);
  const turntable = new Group();
  let angle = fixedAngle;
  if (chase) {
    const spot = n === 0 ? [0, 0] : (AHEAD[(n - 1) % AHEAD.length] as [number, number]);
    turntable.position.set(spot[1], 0, -spot[0]);
    angle = n === 0 ? (fixedAngle ?? 0) : 0;
  } else if (portraits) {
    turntable.position.set((col - (COLS - 1) / 2) * SPACING_X, (ROWS - 1) / 2 - row * 1.75, 0);
    angle = Math.PI + (fixedAngle ?? 0.35);
  } else {
    turntable.position.set((col - (COLS - 1) / 2) * SPACING_X, 0, (row - (ROWS - 1) / 2) * SPACING_Z);
    if (turn) angle = ((TURN_ANGLES[n] ?? 0) * Math.PI) / 180;
  }
  const visual = createKartVisual(pilot, seat, quality, { reducedMotion });
  if (!portraits) {
    const blob = new Mesh(blobGeometry, blobMaterial);
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.012;
    blob.scale.set(2.5, 3.4, 1);
    blobs.push(blob);
    turntable.add(blob, visual.object);
  }
  if (busts || portraits) {
    const bust: Object3D = createPilotBust(pilot, seat, quality);
    bust.position.set(0, portraits ? 0 : 2.2, 0);
    turntable.add(bust);
  }
  all.add(turntable);
  karts.push({ visual, state: sampleKartState(i, pilot, seat), turntable, angle });
});
if (portraits) backdrop.visible = false;

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  if (chase) {
    camera.fov = verticalFovFor(BASE_FOV, camera.aspect);
    camera.position.set(0, CHASE_UP, CHASE_BACK);
    camera.lookAt(0, 1, -8);
    // zoom=N: the same view through a longer lens, aimed at the player's kart, to inspect it.
    if (zoom > 1) {
      camera.fov = (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) / zoom) * 180) / Math.PI;
      camera.lookAt(0, 0.9, 0);
    }
  } else if (portraits) {
    const tall = ROWS * 1.75 + 0.3;
    const wide = COLS * SPACING_X + 0.2;
    const distance = Math.max(wide / camera.aspect, tall) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.position.set(0, 0.75, distance);
    camera.lookAt(0, 0.55, 0);
  } else {
    // Frame the whole grid whatever the window shape: far away through a long lens, so both rows look alike.
    const wide = COLS * SPACING_X + 1;
    const deep = ROWS * SPACING_Z + (busts ? 3 : 0);
    const distance =
      Math.max(wide / camera.aspect, deep * 0.72) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    if (view === 'top') {
      camera.position.set(0, distance * 1.25, 0.01);
      camera.lookAt(0, 0, 0);
    } else {
      camera.position.set(0, 0.45 * distance + 0.8, 0.9 * distance);
      camera.lookAt(0, busts ? 1.5 : 0.8, 0);
    }
  }
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

/** Draw calls and triangles of each kart alone, in the state being shown, straight from the renderer. */
function measure(): PreviewStats[] {
  const stats: PreviewStats[] = [];
  backdrop.visible = false;
  for (const blob of blobs) blob.visible = false;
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
  for (const blob of blobs) blob.visible = true;
  backdrop.visible = !portraits;
  return stats;
}

const handle: PreviewHandle = {
  ready: false,
  stats: [],
  pause() {
    paused = true;
  },
};
window.__kartPreview = handle;
const statsBox = document.getElementById('stats') as HTMLDivElement;
if (params.get('labels') === '0') {
  statsBox.style.display = 'none';
  (document.getElementById('help') as HTMLDivElement).style.display = 'none';
}

let last = performance.now();
let time = 0;
let frames = 0;
let paused = false;
function frame(now: number): void {
  if (paused) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  for (const k of karts) {
    force(k.state, time);
    k.visual.update(k.state, dt, time);
    k.turntable.rotation.y = k.angle ?? time * 0.6;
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
