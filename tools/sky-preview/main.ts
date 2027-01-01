/**
 * Sky preview: one sky from src/render/sky on its own, over a dark strip of road with a
 * kart-sized box for scale, drawn with the game's renderer settings.
 *
 *   theme=megacity|orbital|alien|menu   quality=low|medium|high   seed=<number>
 *   time=<seconds>     freeze the animation at this time (omit to let it run)
 *   yaw= pitch= roll=  camera angles in degrees (yaw 0 looks down -Z; drag the mouse when running)
 *   reduced=1          the reduced-motion setting
 *   bloom=0|1          the High tier's bloom pass (default: on at high)
 *   compare=1          today's three-colour gradient dome instead, for comparison
 *   stage=0            hide the road and the box (to see the whole sphere)
 *   leave=a,b          parts left out, as the race scene does where the scenery draws them:
 *                      sun, moons, skyline, ground, hills, beams, spores
 *   bright=<number>    brightness of the painted dome (default 1)
 *   ui=0               hide the readout
 *
 * `window.__sky.shot(options)` rebuilds the scene with the same options and returns measurements;
 * e2e/sky-shots.cjs uses it to save pictures.
 */
import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  Euler,
  FloatType,
  FogExp2,
  Group,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { Quality } from '@/core/types';
import { ALL_SKY_PARTS, createThemeSky, type SkyPart, type SkyTheme, type ThemeSky } from '@/render/sky';

interface ShotOptions {
  theme: SkyTheme;
  quality: Quality;
  time: number | null;
  yaw: number;
  pitch: number;
  roll: number;
  reduced: boolean;
  bloom: boolean | null;
  compare: boolean;
  stage: boolean;
  seed: number;
  leave?: SkyPart[];
  bright?: number;
  /** Frames to time after the first (which compiles the shaders). */
  frames: number;
}

interface ShotInfo {
  bakeMs: number;
  frameMs: number;
  calls: number;
  triangles: number;
  points: number;
  hot: number;
  peak: number;
  flash: number;
  horizon: string;
  cost: unknown;
}

const query = new URLSearchParams(location.search);
const number = (name: string, fallback: number): number => {
  const v = Number(query.get(name));
  return query.has(name) && Number.isFinite(v) ? v : fallback;
};
const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const v = query.get(name) as T | null;
  return v && allowed.includes(v) ? v : fallback;
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const readout = document.getElementById('readout') as HTMLDivElement;
if (query.get('ui') === '0') readout.style.display = 'none';

// the game's settings (src/render/core/renderer.ts)
const gl = new WebGLRenderer({
  canvas,
  antialias: false,
  alpha: false,
  stencil: false,
  preserveDrawingBuffer: true,
});
gl.outputColorSpace = SRGBColorSpace;
gl.toneMapping = NeutralToneMapping;
gl.toneMappingExposure = 1.15;
gl.setPixelRatio(1);
gl.setSize(window.innerWidth, window.innerHeight, false);

const camera = new PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.3, 2000);
const FOG_DENSITY: Record<SkyTheme, number> = {
  megacity: 0.0032,
  orbital: 0.0012,
  alien: 0.0042,
  menu: 0.0012,
};
/** Today's gradient (src/render/core/palette.ts): top, horizon, bottom, fog, fraction of 900 stars. */
const OLD_SKY: Record<SkyTheme, [number, number, number, number, number]> = {
  megacity: [0x04051a, 0xb8329a, 0x120a38, 0x1a1245, 0.35],
  orbital: [0x010208, 0x123a6e, 0x02040c, 0x050a18, 1],
  alien: [0x0a0a2a, 0x22b894, 0x0a2420, 0x0f3a3a, 0.6],
  menu: [0x04051a, 0xb8329a, 0x120a38, 0x1a1245, 0.8],
};

/** A copy of the dome the game draws today, kept here only to compare against. */
function legacySky(theme: SkyTheme): { group: Group; dispose(): void } {
  const [top, horizon, bottom, , fraction] = OLD_SKY[theme];
  const group = new Group();
  const domeGeometry = new SphereGeometry(900, 24, 16);
  const domeMaterial = new ShaderMaterial({
    uniforms: {
      uTop: { value: new Color(top) },
      uHorizon: { value: new Color(horizon) },
      uBottom: { value: new Color(bottom) },
    },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; varying vec3 vDir;
      void main() {
        float h = normalize(vDir).y;
        float up = 1.0 - pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
        float down = 1.0 - pow(1.0 - clamp(-h, 0.0, 1.0), 9.0);
        gl_FragColor = vec4(h > 0.0 ? mix(uHorizon, uTop, up) : mix(uHorizon, uBottom, down), 1.0);
        #include <colorspace_fragment>
      }`,
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const dome = new Mesh(domeGeometry, domeMaterial);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  const count = Math.round(900 * fraction);
  let s = 20270101;
  const random = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const z = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    positions.set([Math.cos(a) * r * 855, z * 855, Math.sin(a) * r * 855], i * 3);
    random();
    random();
  }
  const starGeometry = new BufferGeometry();
  starGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  const starMaterial = new ShaderMaterial({
    vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = 2.0; }`,
    fragmentShader: `void main() {
      gl_FragColor = vec4(vec3(0.6), 1.0);
      #include <colorspace_fragment>
    }`,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const stars = new Points(starGeometry, starMaterial);
  stars.renderOrder = -9;
  stars.frustumCulled = false;
  group.add(dome, stars);
  return {
    group,
    dispose: () => (
      domeGeometry.dispose(),
      domeMaterial.dispose(),
      starGeometry.dispose(),
      starMaterial.dispose()
    ),
  };
}

// ---- the stage: a strip of road and a kart-sized box ----------------------------------------------
const scene = new Scene();
const road = new Mesh(new PlaneGeometry(14, 900), new MeshLambertMaterial({ color: 0x1b2036 }));
road.rotation.x = -Math.PI / 2;
road.position.set(0, 0, -380);
const stripes = new Group();
for (let i = 0; i < 40; i++) {
  const stripe = new Mesh(new PlaneGeometry(0.3, 6), new MeshLambertMaterial({ color: 0x9aa6d8 }));
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.set(0, 0.02, 40 - i * 20);
  stripes.add(stripe);
}
const kart = new Mesh(new BoxGeometry(1.6, 0.9, 2.4), new MeshLambertMaterial({ color: 0xe8ecff }));
kart.position.set(0, 0.55, 0);
const hemi = new HemisphereLight(0xbfd0ff, 0x30204a, 2.2);
const sun = new DirectionalLight(0xffffff, 2.4);
const stage = new Group();
stage.add(road, stripes, kart);
scene.add(stage, hemi, sun);

// ---- the High tier's bloom (src/render/core/bloom.ts) ----------------------------------------------
let composer: EffectComposer | null = null;
let renderPass: RenderPass | null = null;
function bloomRender(): void {
  if (!composer) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 2 });
    composer = new EffectComposer(gl, target);
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    composer.addPass(new UnrealBloomPass(new Vector2(w, h), 0.5, 0.5, 1.0));
    composer.addPass(new OutputPass());
    composer.setPixelRatio(1);
    composer.setSize(w, h);
  }
  composer.render(0.016);
}

let sky: ThemeSky | null = null;
let legacy: { group: Group; dispose(): void } | null = null;
let current: ShotOptions = {
  theme: pick('theme', ['megacity', 'orbital', 'alien', 'menu'] as const, 'megacity'),
  quality: pick('quality', ['low', 'medium', 'high'] as const, 'high'),
  time: query.has('time') ? number('time', 0) : null,
  yaw: number('yaw', 0),
  pitch: number('pitch', 8),
  roll: number('roll', 0),
  reduced: query.get('reduced') === '1',
  bloom: query.has('bloom') ? query.get('bloom') === '1' : null,
  compare: query.get('compare') === '1',
  stage: query.get('stage') !== '0',
  seed: number('seed', 20270101),
  leave: (query.get('leave') ?? '').split(',').filter((part): part is SkyPart => part in ALL_SKY_PARTS),
  bright: number('bright', 1),
  frames: 4,
};
const errors: string[] = [];
const probe = new WebGLRenderTarget(240, 135, { type: FloatType });
const probePixels = new Float32Array(240 * 135 * 4);
const onePixel = new Uint8Array(4);
const euler = new Euler(0, 0, 0, 'YXZ');

function build(o: ShotOptions): void {
  sky?.dispose();
  sky = null;
  if (legacy) {
    scene.remove(legacy.group);
    legacy.dispose();
    legacy = null;
  }
  current = o;
  stage.visible = o.stage;
  let fog: number;
  if (o.compare) {
    legacy = legacySky(o.theme);
    scene.add(legacy.group);
    fog = OLD_SKY[o.theme][3];
  } else {
    sky = createThemeSky(o.theme, {
      quality: o.quality,
      renderer: gl,
      reducedMotion: o.reduced,
      seed: o.seed,
      measure: true,
      leaveOut: o.leave ?? [],
      brightness: o.bright ?? 1,
    });
    scene.add(sky.group);
    fog = sky.horizon;
    sun.position.set(sky.lightDirection[0], sky.lightDirection[1], sky.lightDirection[2]);
  }
  scene.fog = new FogExp2(fog, FOG_DENSITY[o.theme]);
  scene.background = new Color(fog);
}

function frame(dt: number): void {
  const o = current;
  euler.set((o.pitch * Math.PI) / 180, (-o.yaw * Math.PI) / 180, (o.roll * Math.PI) / 180);
  camera.position.set(0, 2.6, 6.5);
  camera.quaternion.setFromEuler(euler);
  camera.updateMatrixWorld();
  if (sky) {
    if (o.time !== null) sky.setTime(o.time);
    else sky.update(dt);
    sky.follow(camera.position);
  } else if (legacy) {
    legacy.group.position.copy(camera.position);
  }
  const bloom = o.bloom ?? o.quality === 'high';
  if (bloom && !o.compare) bloomRender();
  else gl.render(scene, camera);
}

function shot(options: Partial<ShotOptions>): ShotInfo {
  running = false;
  build({ ...current, ...options });
  gl.info.autoReset = true;
  frame(0); // compiles the shaders
  const context = gl.getContext();
  const times: number[] = [];
  for (let i = 0; i < current.frames; i++) {
    const t0 = performance.now();
    frame(0);
    context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, onePixel); // waits for the GPU
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  // how much of the picture is above the bloom threshold, measured before tone mapping
  // (the stage is hidden so the counts are the sky's alone)
  stage.visible = false;
  gl.setRenderTarget(probe);
  gl.render(scene, camera);
  stage.visible = current.stage;
  const calls = gl.info.render.calls;
  const triangles = gl.info.render.triangles;
  const points = gl.info.render.points;
  gl.readRenderTargetPixels(probe, 0, 0, 240, 135, probePixels);
  gl.setRenderTarget(null);
  let hot = 0;
  let peak = 0;
  for (let i = 0; i < probePixels.length; i += 4) {
    const m = Math.max(probePixels[i]!, probePixels[i + 1]!, probePixels[i + 2]!);
    if (m > 1) hot++;
    if (m > peak) peak = m;
  }
  frame(0); // the picture the screenshot will read
  return {
    bakeMs: sky?.bakeMs ?? 0,
    frameMs: times[Math.floor(times.length / 2)] ?? 0,
    calls,
    triangles,
    points,
    hot: hot / (240 * 135),
    peak,
    flash: sky?.flash ?? 0,
    horizon: sky ? `#${sky.horizon.toString(16).padStart(6, '0')}` : '',
    cost: sky?.cost ?? null,
  };
}

let running = current.time === null;
let last = performance.now();
function loop(now: number): void {
  if (!running) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frame(dt);
  requestAnimationFrame(loop);
}

canvas.addEventListener('pointermove', (e) => {
  if (e.buttons !== 1) return;
  current.yaw += e.movementX * 0.25;
  current.pitch = Math.max(-89, Math.min(89, current.pitch + e.movementY * 0.25));
  if (!running) frame(0);
});

window.addEventListener('error', (e) => errors.push(String(e.message)));

declare global {
  interface Window {
    __sky: { ready: boolean; errors: string[]; shot(options: Partial<ShotOptions>): ShotInfo };
  }
}
window.__sky = { ready: false, errors, shot };

build(current);
frame(0);
if (sky) {
  const s: ThemeSky = sky;
  readout.textContent = `${current.theme}  ${current.quality}  painted in ${s.bakeMs.toFixed(0)} ms  horizon #${s.horizon.toString(16).padStart(6, '0')}\n${JSON.stringify(s.cost)}`;
}
window.__sky.ready = true;
if (running) requestAnimationFrame(loop);
