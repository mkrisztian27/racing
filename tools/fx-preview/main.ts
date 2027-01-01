/**
 * Effects preview: fires any entity or SimEvent on demand against a stand-in race.
 *
 * Query parameters:
 *   scene=<name>   a scripted scenario (see SCENES); default "idle"
 *   t=<seconds>    run the scenario to this time with a fixed step, draw one frame and stop
 *   cam=chase|side|high|front     camera preset (placed in the track frame)
 *   focus=<kart>   which kart the camera looks at (default 0, the local kart)
 *   tilt=<deg>     turns the whole road about the start straight; 180 = upside-down
 *   quality=low|medium|high   reduced=1   ui=0 (hide the buttons)   speed=<m/s>
 *
 * From the console or a test: __fx.fire(name), __fx.shot({scene, t, cam, ...}), __fx.info().
 */
import { Color, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { makeFrame } from '@/core/track';
import type { Quality } from '@/core/types';
import { createEffects, type Effects, type EffectsStats } from '@/render/fx';
import { seedFx } from '@/render/fx/random';
import { createActions, SCENES } from './script';
import { DT, Stage } from './stage';

type Cam = 'chase' | 'side' | 'high' | 'front';

interface Options {
  scene: string;
  t: number;
  cam: Cam;
  focus: number;
  tilt: number;
  quality: Quality;
  reduced: boolean;
  speed: number;
}

interface Info extends EffectsStats {
  scene: string;
  time: number;
  /** renderer.info for the last frame: every draw call, and the part that is not effects. */
  calls: number;
  baseCalls: number;
  triangles: number;
  ringNormal: [number, number, number] | null;
  /** The frame just drawn, shrunk to a 32 × 18 grid of brightness 0..1 (only from shot()). */
  thumb?: number[];
}

const canvas = document.getElementById('view') as HTMLCanvasElement;
const panel = document.getElementById('panel') as HTMLDivElement;
const readout = document.getElementById('readout') as HTMLDivElement;
const renderer = new WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(1);
const camera = new PerspectiveCamera(70, 1, 0.1, 2000);
const frame = makeFrame();

let scene = new Scene();
let stage: Stage;
let fx: Effects;
let options: Options;
let time = 0;
let timeline: [number, string][] = [];
let actions: Record<string, () => void> = {};

function build(next: Options): void {
  if (fx) fx.dispose();
  if (stage) stage.dispose();
  options = next;
  scene = new Scene();
  scene.background = new Color(0x070a1a);
  stage = new Stage(next.tilt, next.speed);
  scene.add(stage.group);
  if (next.scene === 'geyser') {
    // The oval's one geyser is on the far straight: start the karts just short of it.
    const g = stage.track.features.find((f) => f.type === 'geyser');
    if (g) stage.drivers.forEach((drv, i) => (drv.s = g.s - 26 + i * 5));
    stage.step(0);
    stage.step(0);
  }
  fx = createEffects(scene, next.quality, next.reduced);
  seedFx(7);
  time = 0;
  timeline = (SCENES[next.scene] ?? []).map((entry) => [entry[0], entry[1]]);
  actions = createActions(stage, next.speed);
}

function fire(name: string): boolean {
  const action = actions[name];
  if (!action) return false;
  action();
  return true;
}

// ---- stepping and drawing ---------------------------------------------------------------------------

function step(dt: number): void {
  for (const entry of timeline) {
    if (entry[0] >= 0 && entry[0] <= time + 1e-9) {
      fire(entry[1]);
      entry[0] = -1;
    }
  }
  stage.step(dt);
  time += dt;
  fx.handleEvents(stage.drainEvents(), stage.world, 0);
}

function aim(): void {
  const k = stage.kart(options.focus) ?? stage.kart(0);
  const f = stage.track.frameAt(k.at.ribbon, k.at.s, frame);
  const at = (t: number, r: number, n: number): [number, number, number] => [
    k.pos.x + f.t.x * t + f.r.x * r + f.n.x * n,
    k.pos.y + f.t.y * t + f.r.y * r + f.n.y * n,
    k.pos.z + f.t.z * t + f.r.z * r + f.n.z * n,
  ];
  const [eye, look] =
    options.cam === 'side'
      ? [at(4, 13, 4), at(6, 0, 1)]
      : options.cam === 'high'
        ? [at(-16, 0, 15), at(10, 0, 0)]
        : options.cam === 'front'
          ? [at(16, 2, 3.5), at(0, 0, 1)]
          : [at(-7.5, 0, 3.4), at(7, 0, 1)];
  // The camera's up is the road's normal: on an upside-down road the picture is the right way up.
  camera.up.set(f.n.x, f.n.y, f.n.z);
  camera.position.set(...eye);
  camera.lookAt(...look);
}

function draw(alpha: number, dt: number): void {
  const w = canvas.clientWidth || 1;
  const h = canvas.clientHeight || 1;
  if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  stage.pose(alpha);
  aim();
  fx.update(stage.world, 0, alpha, dt, camera);
  renderer.render(scene, camera);
  const i = info();
  readout.textContent = `${i.scene} t=${i.time.toFixed(2)}\ndraw calls ${i.calls} (effects ${i.drawCalls})\nparticles ${i.particles}  sprites ${i.sprites}  rings ${i.rings}`;
}

function info(): Info {
  const stats = fx.stats();
  const ring = fx.peekRing(0);
  return {
    ...stats,
    scene: options.scene,
    time,
    calls: renderer.info.render.calls,
    baseCalls: renderer.info.render.calls - stats.drawCalls,
    triangles: renderer.info.render.triangles,
    ringNormal: ring ? ring.normal : null,
  };
}

/** Rebuilds the stage, runs the scenario to a fixed time with a fixed step, and draws one frame. */
function shot(partial: Partial<Options>): Info {
  live = false;
  build({ ...options, ...partial });
  const frames = Math.round(options.t / DT);
  for (let i = 0; i < frames; i++) {
    step(DT);
    // Effects are advanced every step, exactly as at a steady 60 fps, but drawn only once.
    if (i < frames - 1) fx.update(stage.world, 0, 1, DT, camera);
  }
  draw(1, DT);
  return { ...info(), thumb: thumbnail() };
}

/** Must run in the same task as the draw: the drawing buffer is cleared once the frame is shown. */
function thumbnail(): number[] {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const cols = 32;
  const rows = 18;
  const sum = new Array<number>(cols * rows).fill(0);
  const hits = new Array<number>(cols * rows).fill(0);
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const cell =
        Math.min(rows - 1, Math.floor((y / h) * rows)) * cols +
        Math.min(cols - 1, Math.floor((x / w) * cols));
      const o = (y * w + x) * 4;
      sum[cell] = sum[cell]! + (px[o]! + px[o + 1]! + px[o + 2]!) / 765;
      hits[cell] = hits[cell]! + 1;
    }
  }
  return sum.map((v, i) => v / Math.max(1, hits[i]!));
}

let live = true;
let last = performance.now();
let acc = 0;
function loop(now: number): void {
  requestAnimationFrame(loop);
  if (!live) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  acc += dt;
  while (acc >= DT) {
    step(DT);
    acc -= DT;
  }
  draw(acc / DT, dt);
}

// ---- start-up -----------------------------------------------------------------------------------------

const query = new URLSearchParams(location.search);
const num = (key: string, fallback: number): number => {
  const v = Number(query.get(key));
  return query.has(key) && Number.isFinite(v) ? v : fallback;
};
const quality = query.get('quality');
const cam = query.get('cam');
const initial: Options = {
  scene: query.get('scene') ?? 'idle',
  t: num('t', 0),
  cam: cam === 'side' || cam === 'high' || cam === 'front' ? cam : 'chase',
  focus: num('focus', 0),
  tilt: num('tilt', 0),
  quality: quality === 'low' || quality === 'medium' ? quality : 'high',
  reduced: query.get('reduced') === '1',
  speed: num('speed', 30),
};

if (query.get('ui') === '0') {
  panel.style.display = 'none';
} else {
  const heading = (text: string): void => {
    const h = document.createElement('h2');
    h.textContent = text;
    panel.append(h);
  };
  heading('Scenes');
  for (const name of Object.keys(SCENES)) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => {
      build({ ...options, scene: name });
      live = true;
    };
    panel.append(b);
  }
  heading('Fire');
  for (const name of Object.keys(actions)) {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => fire(name);
    panel.append(b);
  }
}

build(initial);
if (query.has('t')) shot({});
requestAnimationFrame(loop);

const api = { fire, shot, info, scenes: Object.keys(SCENES), actions: Object.keys(actions), ready: true };
(window as unknown as { __fx: typeof api }).__fx = api;
