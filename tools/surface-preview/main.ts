/**
 * Surface preview: the real track meshes of the three worlds with the surface shaders on them,
 * seen from chase height, and nothing else of the game. Serve the repository root with Vite and
 * open /tools/surface-preview/index.html. Query parameters:
 *
 *   track=megacity|orbital|alien
 *   s=<metres>            where the (imaginary) kart is along the lap
 *   place=<name>          instead of s: start, straight, corner, pads, items, ramp, tunnel, glass,
 *                         gate, rough, lowgrav, open, geyser, sweeper, pillar, branch
 *   ribbon=<index>        ribbon for s (default 0, the main road)
 *   quality=low|medium|high
 *   time=<seconds>        race time shown (default 12.3)
 *   pause=1               draw a few frames, then stop
 *   old=1                 today's materials (track/trackMesh.ts) to compare against
 *   reduced=1             reduced motion
 *   taken=1               every second item box was just taken (shows the pop)
 *   scenery=1             add the world's scenery
 *   back, up, d, look     camera: metres behind the kart, above the road, to the right; metres ahead it looks at
 *   hide=a,b              hide objects by name or material name (startLine, itemBoxes, hazards, surface-pads, ...)
 *   bare=1                drop the optional vertex attributes (what a one-line material swap gives)
 *   hud=0                 hide the label
 *
 * Scripts read window.__sp.
 */
import { BufferAttribute, BufferGeometry, Color, DirectionalLight, FogExp2, Group, HemisphereLight, Mesh, NeutralToneMapping, PerspectiveCamera, SRGBColorSpace, Scene, Vector3, WebGLRenderer } from 'three';
import { SURF_GLASS, SURF_LAUNCH, SURF_LOWGRAV, SURF_ROUGH, SURF_TUNNEL, EDGE_OPEN, makeFrame, type TrackRuntime } from '@/core/track';
import type { IWorld } from '@/core/sim';
import type { Quality, TrackId } from '@/core/types';
import { createBloom, type Bloom } from '@/render/core/bloom';
import { PALETTES } from '@/render/core/palette';
import { createSky } from '@/render/core/sky';
import { buildScenery } from '@/render/scenery';
import { createSurfaceItemBoxes, createSurfaceHazards, createStartLine, createSurfaceKit, createSurfaceTrackVisual } from '@/render/surface';
import { buildTrackGeometry } from '@/render/track/geometry';
import { createTrackVisual } from '@/render/track/trackMesh';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';

const params = new URLSearchParams(location.search);
const oneOf = <T extends string>(value: string | null, options: readonly T[], fallback: T): T => ((options as readonly string[]).includes(value ?? '') ? (value as T) : fallback);
const num = (name: string, fallback: number): number => {
  const raw = params.get(name);
  if (raw === null || raw === '') return fallback;
  const v = Number(raw);
  return Number.isFinite(v) ? v : fallback;
};
const flag = (name: string): boolean => params.get(name) === '1';

const trackName = oneOf<TrackId>(params.get('track'), ['megacity', 'orbital', 'alien'], 'megacity');
const quality = oneOf<Quality>(params.get('quality'), ['low', 'medium', 'high'], 'high');
const old = flag('old');
const paused = flag('pause');
const reduced = flag('reduced');
const time = num('time', 12.3);
const DT = 1 / 60;

interface Preview {
  ready: boolean;
  error: string | null;
  frames: number;
  info(): { track: string; s: number; place: string; calls: number; triangles: number; programs: number; places: Record<string, number> };
}
declare global {
  interface Window {
    __sp: Preview;
  }
}

const canvas = document.getElementById('view') as HTMLCanvasElement;
const readout = document.getElementById('readout') as HTMLElement;
if (params.get('hud') === '0') readout.style.display = 'none';

/** Interesting places on the main road, as the kart's s a little before each. */
function findPlaces(track: TrackRuntime, onRibbon: Record<string, number>): Record<string, number> {
  const rb = track.ribbons[0]!;
  const out: Record<string, number> = { start: track.startS - 14 };
  const firstWith = (test: (i: number) => boolean): number | null => {
    for (let i = 0; i < rb.n; i++) if (test(i) && !test((i - 1 + rb.n) % rb.n)) return i * rb.step;
    return null;
  };
  const put = (name: string, s: number | null, lead = 16): void => {
    if (s !== null) out[name] = s - lead;
  };
  put('tunnel', firstWith((i) => (rb.surface[i]! & SURF_TUNNEL) !== 0), 8);
  put('glass', firstWith((i) => (rb.surface[i]! & SURF_GLASS) !== 0), 6);
  put('rough', firstWith((i) => (rb.surface[i]! & SURF_ROUGH) !== 0), 10);
  put('ramp', firstWith((i) => (rb.surface[i]! & SURF_LAUNCH) !== 0), 14);
  put('lowgrav', firstWith((i) => (rb.surface[i]! & SURF_LOWGRAV) !== 0), 10);
  put('open', firstWith((i) => rb.edgeL[i] === EDGE_OPEN || rb.edgeR[i] === EDGE_OPEN), 6);
  const feature = (type: string): number | null => track.features.find((f) => f.type === type && f.ribbon === 0)?.s ?? null;
  put('pads', feature('boostPad'), 18);
  put('gate', feature('gate'), 20);
  put('geyser', feature('geyser'), 16);
  put('sweeper', feature('sweeper'), 20);
  put('pillar', feature('pillar'), 18);
  put('items', track.itemBoxes.find((b) => b.ribbon === 0)?.s ?? null, 14);
  // the sharpest corner, seen from its approach; the longest straight, from a little way in
  let sharp = 0;
  let run = 0;
  let best = 0;
  let bestAt = 0;
  for (let i = 0; i < rb.n * 2; i++) {
    const k = Math.abs(rb.curvature[i % rb.n]!);
    if (k > Math.abs(rb.curvature[sharp]!)) sharp = i % rb.n;
    run = k < 0.003 ? run + 1 : 0;
    if (run > best) {
      best = run;
      bestAt = i - run + 1;
    }
  }
  let entry = sharp;
  while (Math.abs(rb.curvature[(entry - 1 + rb.n) % rb.n]!) > 0.01 && entry !== (sharp + 1) % rb.n) entry = (entry - 1 + rb.n) % rb.n;
  out.corner = entry * rb.step - 24;
  out.straight = (bestAt % rb.n) * rb.step + 12;
  const branch = rb.links[0];
  if (branch) out.branch = branch.from - 14;
  // surfaces that only a shortcut has: look on the branches too
  const kinds: [string, number, number][] = [['rough', SURF_ROUGH, 6], ['tunnel', SURF_TUNNEL, 4], ['glass', SURF_GLASS, 4], ['lowgrav', SURF_LOWGRAV, 6], ['ramp', SURF_LAUNCH, 8]];
  for (const [name, bit, lead] of kinds) {
    if (name in out) continue;
    for (const other of track.ribbons) {
      if (other.index === 0) continue;
      let i = 0;
      while (i < other.n && (other.surface[i]! & bit) === 0) i++;
      if (i < other.n) {
        out[name] = Math.max(0, i * other.step - lead);
        onRibbon[name] = other.index;
        break;
      }
    }
  }
  return out;
}

function run(): void {
  const def = TRACK_DEFS[trackName];
  const track = buildTrack(def);
  const pal = PALETTES[def.theme];
  const onRibbon: Record<string, number> = {};
  const places = findPlaces(track, onRibbon);
  const placeName = params.get('place') ?? '';
  const ribbon = Math.max(0, Math.min(track.ribbons.length - 1, Math.round(num('ribbon', onRibbon[placeName] ?? 0))));
  const s = params.has('s') ? num('s', 0) : (places[placeName] ?? places.start!);

  const gl = new WebGLRenderer({ canvas, antialias: quality !== 'high', alpha: false, stencil: false, powerPreference: 'high-performance' });
  gl.outputColorSpace = SRGBColorSpace;
  gl.toneMapping = NeutralToneMapping;
  gl.toneMappingExposure = 1.15;
  gl.setPixelRatio(1);
  gl.info.autoReset = false;
  const camera = new PerspectiveCamera(70, 1, 0.1, 2000);
  const scene = new Scene();
  scene.fog = new FogExp2(pal.fog, pal.fogDensity);
  scene.background = new Color(pal.fog);
  const sky = createSky({ top: pal.skyTop, horizon: pal.skyHorizon, bottom: pal.skyBottom, stars: pal.stars });
  const hemi = new HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  const sun = new DirectionalLight(pal.sun, pal.sunIntensity);
  scene.add(sky.group, hemi, sun);

  const world = { time, boxTimers: new Float32Array(track.itemBoxes.length) };
  if (flag('taken')) for (let i = 0; i < world.boxTimers.length; i += 2) world.boxTimers[i] = 3;
  let update: (dt: number) => void;
  let triangles = 0;
  if (old) {
    const visual = createTrackVisual(track, pal);
    scene.add(visual.group);
    triangles = visual.triangles;
    update = (dt) => visual.update(world as unknown as IWorld, dt);
  } else if (flag('bare')) {
    // the kit's materials on meshes bound exactly as track/trackMesh.ts binds them today
    const kit = createSurfaceKit(def.theme, pal, quality, { reducedMotion: reduced });
    const data = buildTrackGeometry(track, pal);
    const group = new Group();
    const add = (mesh: typeof data.road, kind: 'road' | 'lit' | 'flat', material: Mesh['material'], order = 0): void => {
      if (mesh.indices.length === 0) return;
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(mesh.positions, 3));
      if (kind === 'road') {
        g.setAttribute('aRoad', new BufferAttribute(mesh.uvs, 4));
        g.setAttribute('aSurf', new BufferAttribute(mesh.extras, 4));
      } else {
        g.setAttribute('color', new BufferAttribute(mesh.colors, 3));
        if (kind === 'lit') g.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
      }
      g.setIndex(new BufferAttribute(mesh.indices, 1));
      const object = new Mesh(g, material);
      object.renderOrder = order;
      group.add(object);
      triangles += mesh.indices.length / 3;
    };
    add(data.road, 'road', kit.road);
    add(data.roadBranch, 'road', kit.roadBranch);
    add(data.body, 'lit', kit.body);
    add(data.neon, 'flat', kit.neon);
    add(data.decal, 'flat', kit.decal);
    add(data.boostPads, 'road', kit.pads);
    add(data.glass, 'flat', kit.glass, 5);
    const boxes = createSurfaceItemBoxes(track, kit.ctx);
    const hazards = createSurfaceHazards(track, kit.ctx);
    const start = createStartLine(track, kit.ctx);
    group.add(boxes.group, hazards.group, start.group);
    scene.add(group);
    update = (dt) => {
      kit.update(world.time, dt);
      boxes.update(world, dt);
      hazards.update(world.time, dt);
    };
  } else {
    const visual = createSurfaceTrackVisual(track, pal, quality, { reducedMotion: reduced });
    scene.add(visual.group);
    triangles = visual.triangles;
    update = (dt) => visual.update(world, dt);
  }
  // hide=<names>: switch off objects by their name or their material's name (for hunting a problem)
  const hide = (params.get('hide') ?? '').split(',').filter((n) => n !== '');
  if (hide.length > 0) {
    scene.traverse((o) => {
      const material = (o as Mesh).material as { name?: string } | undefined;
      if (hide.includes(o.name) || (material?.name !== undefined && hide.includes(material.name))) o.visible = false;
    });
  }
  const scenery = flag('scenery') ? buildScenery({ track, quality }) : null;
  if (scenery) scene.add(scenery.group);

  // chase camera in the kart's frame: never world up
  const f = track.frameAt(ribbon, s, makeFrame());
  const back = num('back', 6.5);
  const up = num('up', 2.6);
  const side = num('d', 0);
  const look = num('look', 12);
  const at = (along: number, d: number, h: number): Vector3 => new Vector3(f.p.x + f.t.x * along + f.r.x * d + f.n.x * h, f.p.y + f.t.y * along + f.r.y * d + f.n.y * h, f.p.z + f.t.z * along + f.r.z * d + f.n.z * h);
  camera.position.copy(at(-back, side, up));
  camera.up.set(f.n.x, f.n.y, f.n.z);
  camera.lookAt(at(look, side * 0.3, 0.9));
  hemi.position.copy(camera.up);
  sun.position.set(pal.sunDir[0], 0, pal.sunDir[2]).addScaledVector(camera.up, pal.sunDir[1]);
  sky.follow(camera.position);

  let bloom: Bloom | null = null;
  const resize = (): void => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    gl.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (quality === 'high') {
      if (bloom) bloom.setSize(w, h, 1);
      else bloom = createBloom(gl, w, h, 1);
    }
  };
  resize();
  window.addEventListener('resize', resize);

  readout.textContent = `${trackName}  ${placeName || 's'}=${s.toFixed(0)}  ${quality}  ${old ? 'OLD' : flag('bare') ? 'NEW (bare)' : 'NEW'}${reduced ? '  reduced' : ''}`;
  let calls = 0;
  const preview: Preview = {
    ready: false,
    error: null,
    frames: 0,
    info: () => ({ track: trackName, s, place: placeName, calls, triangles, programs: gl.info.programs?.length ?? 0, places }),
  };
  window.__sp = preview;

  // settle the animated state (box pops, gate doors) over a few steps ending at `time`
  const WARM = 6;
  world.time = time - WARM * DT;
  for (let i = 0; i < WARM; i++) {
    world.time += DT;
    update(DT);
  }
  const draw = (dt: number): void => {
    if (scenery) scenery.update(world.time, dt, camera);
    gl.info.reset();
    if (bloom) bloom.render(scene, camera, dt);
    else gl.render(scene, camera);
    calls = gl.info.render.calls;
    preview.frames++;
  };
  let last = performance.now();
  const frame = (now: number): void => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused) {
      world.time += dt;
      update(dt);
    }
    draw(dt);
    if (preview.frames >= 3) preview.ready = true;
    if (!paused || preview.frames < 3) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

try {
  run();
} catch (e) {
  window.__sp = { ready: false, error: e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e), frames: 0, info: () => ({ track: trackName, s: 0, place: '', calls: 0, triangles: 0, programs: 0, places: {} }) };
  console.error(e);
}
