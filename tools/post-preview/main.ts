/**
 * Screen-effects preview: a neon test scene of its own, drawn through src/render/post and nothing
 * else of the game. Serve the repository root with Vite and open /tools/post-preview/index.html.
 *
 * Query parameters (all optional):
 *   quality=low|medium|high     tier (default high)
 *   theme=megacity|orbital|alien|menu
 *   boost= speed= hit= flash= warp=   0..1, the state the chain is driven with
 *   reduced=1                   reduced motion
 *   off=1                       chain bypassed: the scene straight to the screen, as the game draws Low and Medium today
 *   stock=1                     today's High: the stock bloom of src/render/core/bloom.ts
 *   lowglow=1                   the optional glow chain on Low
 *   ldr=1                       force the 8-bit buffer fallback
 *   grade=0..1                  strength of the colour grade (0 to compare colours with off=1)
 *   alpha=1                     a transparent canvas over a checked page
 *   t=seconds                   clock of the scene and of the chain (default 1.3)
 *   game=megacity|orbital|alien|test   the real race scene instead of the test scene, run to gt= seconds (default 8)
 *   live=1                      keep animating (default: draw a few frames and stop)
 *
 * window.__post.shot(options) redraws with other options without reloading; e2e/post-shots.cjs uses it.
 */
import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshToonMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import type { Quality, ThemeId } from '@/core/types';
import { createBloom, type Bloom } from '@/render/core/bloom';
import { PALETTES, linear } from '@/render/core/palette';
import { createPostPipeline, type PostPipeline, type PostTheme } from '@/render/post';
import { loadGame } from './game';

const NEON_GAIN = 1.7;

interface ShotOptions {
  quality: Quality;
  theme: PostTheme;
  boost: number;
  speed: number;
  hit: number;
  flash: number;
  warp: number;
  reduced: boolean;
  off: boolean;
  stock: boolean;
  lowglow: boolean;
  ldr: boolean;
  grade: number;
  t: number;
}

const query = new URLSearchParams(location.search);
const num = (name: string, fallback: number): number => {
  const v = Number(query.get(name) ?? '');
  return query.has(name) && Number.isFinite(v) ? v : fallback;
};
const flag = (name: string): boolean => query.get(name) === '1';
const initial: ShotOptions = {
  quality: (query.get('quality') as Quality | null) ?? 'high',
  theme: (query.get('theme') as PostTheme | null) ?? 'megacity',
  boost: num('boost', 0),
  speed: num('speed', 0),
  hit: num('hit', 0),
  flash: num('flash', 0),
  warp: num('warp', 0),
  reduced: flag('reduced'),
  off: flag('off'),
  stock: flag('stock'),
  lowglow: flag('lowglow'),
  ldr: flag('ldr'),
  grade: num('grade', 1),
  t: num('t', 1.3),
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const readout = document.getElementById('readout') as HTMLDivElement;
const transparent = flag('alpha');
if (transparent) document.body.style.background = 'repeating-conic-gradient(#556 0% 25%, #223 0% 50%) 50% / 40px 40px';
const gameName = query.get('game');
const game = gameName ? await loadGame(canvas, gameName, num('gt', 8), Math.round(num('kart', 3))) : null;
if (game && !query.has('theme')) initial.theme = game.theme;
const renderer = game ? game.renderer : new WebGLRenderer({ canvas, antialias: true, alpha: transparent, stencil: false });
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = NeutralToneMapping;
renderer.toneMappingExposure = 1.15;
if (transparent) renderer.setClearColor(0x000000, 0);

// ---- the test scene ---------------------------------------------------------------------------------

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Unlit and not tone mapped, colour times gain: the game's convention for things that glow. */
function neon(hex: number, gain = NEON_GAIN): MeshBasicMaterial {
  const [r, g, b] = linear(hex, gain);
  const material = new MeshBasicMaterial({ toneMapped: false });
  material.color.setRGB(r, g, b);
  return material;
}

function windowTexture(random: () => number, warm: number, cool: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#05060c';
  ctx.fillRect(0, 0, 64, 128);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 8; x++) {
      const r = random();
      if (r < 0.45) continue;
      const hex = r > 0.8 ? warm : cool;
      ctx.fillStyle = `#${hex.toString(16).padStart(6, '0')}`;
      ctx.globalAlpha = 0.35 + 0.65 * random();
      ctx.fillRect(x * 8 + 1, y * 8 + 2, 5, 4);
    }
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function signTexture(text: string, hex: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 128);
  const colour = `#${hex.toString(16).padStart(6, '0')}`;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = colour;
  ctx.font = 'bold 76px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 68);
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

interface TestScene {
  scene: Scene;
  camera: PerspectiveCamera;
  update(t: number): void;
  dispose(): void;
}

function buildScene(theme: PostTheme, clear: boolean): TestScene {
  if (game) return { scene: game.scene, camera: game.camera as PerspectiveCamera, update() {}, dispose() {} };
  const id: ThemeId = theme === 'menu' ? 'orbital' : theme;
  const pal = PALETTES[id];
  const random = lcg(id.length * 7919 + 11);
  const scene = new Scene();
  if (!clear) scene.fog = new FogExp2(pal.fog, pal.fogDensity * 1.6);
  const camera = new PerspectiveCamera(72, 16 / 9, 0.3, 2000);
  camera.position.set(0.8, 2.7, 9);
  camera.lookAt(-0.6, 1.2, -30);

  const hemi = new HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  const sun = new DirectionalLight(pal.sun, pal.sunIntensity);
  sun.position.set(...pal.sunDir);
  scene.add(hemi, sun);

  const add = (geometry: BufferGeometry, material: Material, x: number, y: number, z: number, parent: Object3D = scene): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };

  // sky: a slow gradient that shows 8-bit steps unless the last pass dithers
  if (!clear) {
    const sky = new Mesh(
      new SphereGeometry(900, 24, 16),
      new ShaderMaterial({
        uniforms: { uTop: { value: new Color(pal.skyTop) }, uHorizon: { value: new Color(pal.skyHorizon) }, uBottom: { value: new Color(pal.skyBottom) } },
        vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; varying vec3 vDir;
          void main() {
            float h = normalize(vDir).y;
            float up = 1.0 - pow(1.0 - clamp(h, 0.0, 1.0), 3.0);
            vec3 col = h > 0.0 ? mix(uHorizon * 0.55, uTop, up) : mix(uHorizon * 0.55, uBottom, clamp(-h * 6.0, 0.0, 1.0));
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }`,
        side: BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    sky.renderOrder = -10;
    scene.add(sky);
  }

  // road with painted lines and neon edges
  const road = new MeshLambertMaterial({ color: new Color(pal.road).multiplyScalar(0.3) });
  add(new BoxGeometry(16, 0.4, 600), road, 0, -0.2, -280);
  add(new PlaneGeometry(900, 900), new MeshLambertMaterial({ color: new Color(pal.body).multiplyScalar(0.12) }), 0, -0.45, -300).rotation.x = -Math.PI / 2;
  const paint = new MeshLambertMaterial({ color: pal.line });
  const dash = new BoxGeometry(0.22, 0.02, 3.2);
  for (let i = 0; i < 40; i++) {
    add(dash, paint, -2.7, 0.02, 6 - i * 8);
    add(dash, paint, 2.7, 0.02, 6 - i * 8);
  }
  const wall = new MeshLambertMaterial({ color: new Color(pal.wall).multiplyScalar(0.35) });
  const wallGeometry = new BoxGeometry(0.5, 0.9, 600);
  add(wallGeometry, wall, -8.2, 0.45, -280);
  add(wallGeometry, wall, 8.2, 0.45, -280);
  const edge = new BoxGeometry(0.5, 0.16, 600);
  add(edge, neon(pal.glowL), -8.2, 0.98, -280);
  add(edge, neon(pal.glowR), 8.2, 0.98, -280);

  // boost pads: chevrons brighter than the neon
  const pad = new BoxGeometry(2.4, 0.03, 0.5);
  for (let i = 0; i < 5; i++) add(pad, neon(pal.boost, 2.2), 0, 0.03, -14 - i * 1.5).rotation.y = 0;

  // arches over the road, alternating colours
  const arch = new TorusGeometry(9.2, 0.16, 8, 40, Math.PI);
  for (let i = 0; i < 9; i++) add(arch, neon(i % 2 ? pal.glowL : pal.glowR, i % 3 === 0 ? 2.4 : NEON_GAIN), 0, 0.4, -34 - i * 38);

  // a brightness ladder on the left: 0.5 … 4.0, the threshold is at 1.0
  const tile = new BoxGeometry(0.1, 1.3, 1.3);
  const gains = [0.5, 0.8, 1.0, 1.3, 1.7, 2.5, 4.0];
  gains.forEach((gain, i) => add(tile, neon(pal.glass, gain), -7.9, 1.9, 4.5 - i * 1.75));
  add(new BoxGeometry(0.3, 2.1, 13), new MeshLambertMaterial({ color: 0x0a0c18 }), -8.15, 1.95, -0.7);

  // a sign, and towers with lit windows
  const signMaterial = new MeshBasicMaterial({ map: signTexture('NEBULA', pal.glowL), toneMapped: false });
  signMaterial.color.setScalar(2.0);
  add(new PlaneGeometry(12, 3), signMaterial, 15, 9.5, -40).rotation.y = -0.5;
  add(new BoxGeometry(12.6, 3.6, 0.4), new MeshLambertMaterial({ color: 0x080a14 }), 15.1, 9.5, -40.3).rotation.y = -0.5;
  const towerGeometry = new BoxGeometry(1, 1, 1);
  const dark = new MeshLambertMaterial({ color: 0x0b0e22 });
  for (let i = 0; i < 26; i++) {
    const side = i % 2 ? 1 : -1;
    const w = 8 + random() * 10;
    const h = id === 'megacity' ? 18 + random() * 60 : 6 + random() * 16;
    const x = side * (16 + w / 2 + random() * 22);
    const z = -12 - i * 14 - random() * 8;
    if (id === 'alien') {
      // mushrooms: a pale stem and a cap with a glowing rim
      const stem = add(new CylinderGeometry(0.7, 1.1, h, 10), new MeshToonMaterial({ color: 0x9a86c8 }), x, h / 2, z);
      const cap = add(new SphereGeometry(w * 0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new MeshToonMaterial({ color: i % 3 ? 0x3a8f7a : 0x7a3aa8 }), x, h, z);
      cap.scale.y = 0.55;
      add(new TorusGeometry(w * 0.5, 0.18, 6, 28), neon(i % 3 ? pal.glowL : pal.glowR, 1.3 + random()), x, h + 0.05, z).rotation.x = Math.PI / 2;
      void stem;
      continue;
    }
    const tower = add(towerGeometry, dark, x, h / 2, z);
    tower.scale.set(w, h, w);
    const windows = new MeshBasicMaterial({ map: windowTexture(random, pal.glowR, id === 'megacity' ? 0xffd9a0 : 0xbfe4ff), toneMapped: false });
    windows.color.setScalar(0.5 + random() * 1.6);
    windows.map!.repeat.set(Math.round(w / 6), Math.round(h / 12) || 1);
    windows.map!.wrapS = windows.map!.wrapT = 1000;
    const face = add(new PlaneGeometry(w * 0.9, h * 0.94), windows, x - side * (w / 2 + 0.05), h / 2, z);
    face.rotation.y = -side * (Math.PI / 2);
    const front = add(new PlaneGeometry(w * 0.9, h * 0.94), windows, x, h / 2, z + w / 2 + 0.05);
    void front;
    if (i % 4 === 0) add(new BoxGeometry(w + 0.3, 0.35, w + 0.3), neon(i % 8 ? pal.glowL : pal.kerb, 1.5), x, h + 0.2, z);
  }

  // far, tiny and very bright: the lights that make streaks
  const dot = new SphereGeometry(0.35, 8, 6);
  for (let i = 0; i < 14; i++) add(dot, neon([pal.glowL, pal.glowR, pal.kerb, 0xffffff][i % 4]!, 5 + random() * 6), (random() - 0.5) * 150, 6 + random() * 40, -90 - random() * 200);
  if (id === 'orbital') {
    // the sun and the station ring
    add(new SphereGeometry(14, 24, 16), neon(0xfff2d8, 9), -210, 150, -520);
    const ring = add(new TorusGeometry(260, 5, 8, 90), new MeshLambertMaterial({ color: 0xa9b8cc }), 0, 60, -420);
    ring.rotation.set(1.1, 0.3, 0);
    add(new TorusGeometry(260, 1.2, 6, 90), neon(pal.glowL, 1.6), 0, 60, -420).rotation.set(1.1, 0.3, 0);
  }

  // toon-shaded karts: lit, must not glow by themselves; their lamps and flames do
  const karts = new Group();
  scene.add(karts);
  const bodies = [0xff5a3d, 0x3fd6ff, 0xffd23f];
  const places: [number, number][] = [
    [-2.2, -3],
    [2.6, -9],
    [-0.4, -19],
  ];
  const flames: Mesh[] = [];
  places.forEach(([x, z], i) => {
    const kart = new Group();
    kart.position.set(x, 0.55, z);
    karts.add(kart);
    const toon = new MeshToonMaterial({ color: bodies[i]! });
    add(new BoxGeometry(1.7, 0.55, 2.6), toon, 0, 0, 0, kart);
    add(new SphereGeometry(0.62, 16, 12), new MeshToonMaterial({ color: 0xf4f6ff }), 0, 0.55, 0.1, kart);
    const tyre = new MeshToonMaterial({ color: 0x1b1e2c });
    const wheel = new CylinderGeometry(0.42, 0.42, 0.34, 14);
    for (const [wx, wz] of [
      [-0.95, -0.9],
      [0.95, -0.9],
      [-0.95, 0.9],
      [0.95, 0.9],
    ] as const)
      add(wheel, tyre, wx, -0.18, wz, kart).rotation.z = Math.PI / 2;
    add(new BoxGeometry(1.5, 0.12, 0.1), neon(0xff2840, 2.0), 0, 0.12, 1.32, kart);
    // exhaust flame: additive, so the buffer must cope with blending on top of lit surfaces
    const flame = new MeshBasicMaterial({ toneMapped: false, transparent: true, blending: AdditiveBlending, depthWrite: false });
    flame.color.setRGB(...linear(i === 1 ? 0x4dd2ff : 0xffa040, 2.6));
    const cone = add(new ConeGeometry(0.28, 1.5, 10, 1, true), flame, 0, 0.05, 2.05, kart);
    cone.rotation.x = Math.PI / 2;
    flames.push(cone);
  });

  // glass: plain transparency in front of neon
  const glass = new MeshBasicMaterial({ color: pal.glass, transparent: true, opacity: 0.28, side: DoubleSide, depthWrite: false });
  add(new PlaneGeometry(5, 3.4), glass, 5.6, 1.9, -6).rotation.y = -0.9;
  // an item box: a lit cube with a bright core
  const box = add(new BoxGeometry(1.1, 1.1, 1.1), new MeshToonMaterial({ color: 0x7a5cff, transparent: true, opacity: 0.8 }), 0.6, 1.3, -12);
  add(new SphereGeometry(0.3, 10, 8), neon(0xffffff, 3), 0.6, 1.3, -12);

  return {
    scene,
    camera,
    update(t) {
      box.rotation.set(t * 0.7, t * 1.1, 0);
      flames.forEach((flame, i) => flame.scale.set(1, 0.85 + 0.15 * Math.sin(t * 9 + i * 2), 1));
    },
    dispose() {
      scene.traverse((object) => {
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const material = mesh.material as Material & { map?: CanvasTexture | null };
        material.map?.dispose();
        material.dispose();
      });
    },
  };
}

// ---- drawing ------------------------------------------------------------------------------------------

let current = { ...initial };
let test = buildScene(current.theme, transparent);
let post: PostPipeline | null = null;
let postKey = '';
let stock: Bloom | null = null;
let width = 1;
let height = 1;

function ensurePost(o: ShotOptions): PostPipeline {
  // options fixed at creation: a different combination needs a new pipeline
  const key = `${o.lowglow}|${o.ldr}|${o.grade}`;
  if (post && key !== postKey) {
    post.dispose();
    post = null;
  }
  if (!post) {
    post = createPostPipeline(renderer, { quality: o.quality, width, height, pixelRatio: renderer.getPixelRatio(), theme: o.theme, reducedMotion: o.reduced, lowGlow: o.lowglow, hdr: !o.ldr, grade: o.grade });
    postKey = key;
  }
  return post;
}

function resize(): void {
  width = canvas.clientWidth || 1;
  height = canvas.clientHeight || 1;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  test.camera.aspect = width / height;
  test.camera.updateProjectionMatrix();
}

function frame(o: ShotOptions, dt: number, snap: boolean): void {
  test.update(o.t);
  renderer.info.reset();
  if (o.off) {
    renderer.setRenderTarget(null);
    renderer.render(test.scene, test.camera);
    return;
  }
  if (o.stock) {
    stock ??= createBloom(renderer, width, height, renderer.getPixelRatio());
    stock.setSize(width, height, renderer.getPixelRatio());
    stock.render(test.scene, test.camera, dt);
    return;
  }
  const p = ensurePost(o);
  p.setSize(width, height, renderer.getPixelRatio());
  p.setQuality(o.quality);
  p.setTheme(o.theme);
  p.setReducedMotion(o.reduced);
  p.setState({ boost: o.boost, speed: o.speed, hit: o.hit, flash: o.flash, warp: o.warp });
  if (snap) p.snap();
  p.render(test.scene, test.camera, dt);
}

function draw(o: ShotOptions): { passes: number; info: unknown } {
  if (o.theme !== current.theme && !game) {
    test.dispose();
    test = buildScene(o.theme, transparent);
  }
  current = { ...o };
  resize();
  // The chain's clock starts from t so that animated terms (speed lines) are the same in every run.
  if (post && !o.off && !o.stock) {
    post.dispose();
    post = null;
  }
  for (let i = 0; i < 3; i++) frame(o, i === 0 ? o.t : 0, true);
  const info = post && !o.off && !o.stock ? post.info : null;
  const passes = post && !o.off && !o.stock ? post.passes : 0;
  readout.textContent = o.off ? 'chain off' : o.stock ? 'stock bloom' : `${o.quality} · ${o.theme} · ${passes} passes`;
  return { passes, info };
}

declare global {
  interface Window {
    __post: { ready: boolean; shot(options: Partial<ShotOptions>): { passes: number; info: unknown }; loseContext(): void; restoreContext(): void; resizeTo(scale: number): { passes: number; info: unknown } };
  }
}

let lose: { loseContext(): void; restoreContext(): void } | null = null;
window.__post = {
  ready: false,
  shot: (options) => draw({ ...initial, ...options, ...(game && options.theme === undefined ? { theme: game.theme } : {}) }),
  loseContext() {
    lose = renderer.getContext().getExtension('WEBGL_lose_context');
    lose?.loseContext();
  },
  restoreContext() {
    lose?.restoreContext();
  },
  /** Redraws at another pixel ratio, as dynamic resolution does. */
  resizeTo(scale) {
    renderer.setPixelRatio(scale);
    renderer.setSize(width, height, false);
    for (let i = 0; i < 2; i++) {
      const p = ensurePost(current);
      p.setSize(width, height, scale);
      p.render(test.scene, test.camera, 0);
    }
    return { passes: post!.passes, info: post!.info };
  },
};
canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());

draw(initial);
window.__post.ready = true;
if (flag('live')) {
  let last = performance.now();
  const loop = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    current.t += dt;
    resize();
    frame(current, dt, false);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
