/**
 * Render preview: a track, eight computer-driven karts and the real renderer, with nothing else
 * of the game around them. Serve the repository root with Vite and open
 * /tools/render-preview/index.html. Query parameters:
 *
 *   track=test|megacity|orbital|alien   (test = the renderer test loop; default)
 *   theme=megacity|orbital|alien        palette for the test loop
 *   cam=chase|lookBack|intro|finish|spectate
 *   quality=low|medium|high|auto        (default medium)
 *   kart=0..7                           which kart the camera follows (default 3)
 *   t=<seconds>                         run the race to this race time, then freeze
 *   s=<metres>                          run until the followed kart reaches this distance, then freeze
 *   pause=1                             freeze right after the countdown position
 *   humans=<n>                          mark the first n karts as humans (name tags)
 *   menu=1                              show the menu pad instead of a race
 *   reduced=1                           reduced motion
 *   hud=0                               hide the readout
 *   hdr=0                               screen effects on 8-bit buffers, as on a device without
 *                                       half-float render targets
 *   post=0                              no screen effects at all, as after the chain failed to build
 *   lowglow=1                           Low with the small glow chain
 *   rail=1                              the followed kart ignores its driver and glides along the
 *                                       centre line at 27 m/s (v=), so a picture of "the road at
 *                                       s" does not depend on how well anyone drives; with it,
 *                                       s= is where it stands, d= its lateral offset, ribbon= the
 *                                       ribbon index (1 = the shortcut)
 *
 * Freezing is done in simulation time, not wall time: the last second before the freeze is
 * rendered tick by tick so the camera settles the same way whatever the viewport or frame rate.
 * Tests read window.__rp.
 */
import type { KartSetup, KartState, RaceSetup, SimEvent } from '@/core/sim';
import type { TrackDef } from '@/core/track';
import { PILOT_IDS, type Quality, type ThemeId } from '@/core/types';
import type { CameraMode, RenderStats } from '@/core/view';
import { Vector3 } from 'three';
import { makeFrame } from '@/core/track';
import type { PostInfo } from '@/render/post';
import { createNebulaRenderer, rendererMemory, rendererPost, rendererPulse, rendererView, type RendererMemory } from '@/render/core/renderer';
import { buildTrack } from '@/sim/track/build';
import { createWorld, type World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { makeTestTrack } from './testTrack';

const params = new URLSearchParams(location.search);
const themes: readonly ThemeId[] = ['megacity', 'orbital', 'alien'];
const oneOf = <T extends string>(value: string | null, options: readonly T[], fallback: T): T => (options as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
const num = (name: string): number | null => {
  const raw = params.get(name);
  if (raw === null || raw === '') return null;
  const v = Number(raw);
  return Number.isFinite(v) ? v : null;
};

const trackName = oneOf(params.get('track'), ['test', 'megacity', 'orbital', 'alien'] as const, 'test');
const theme = oneOf(params.get('theme'), themes, 'megacity');
const cameraMode = oneOf<CameraMode>(params.get('cam'), ['chase', 'lookBack', 'intro', 'finish', 'spectate'], 'chase');
const quality = oneOf<'auto' | Quality>(params.get('quality'), ['auto', 'low', 'medium', 'high'], 'medium');
const localKart = Math.min(7, Math.max(0, Math.round(num('kart') ?? 3)));
const humans = Math.round(num('humans') ?? 0);
const DT = 1 / 60;

interface Preview {
  ready: boolean;
  error: string | null;
  frames: number;
  stats(): RenderStats;
  memory(): RendererMemory | null;
  info(): { time: number; s: number; ribbon: number; surface: number; paused: boolean; triangles: number };
  setCamera(mode: CameraMode): void;
  /** Loads and disposes a race `n` times, ending on the empty menu; resolves to the GPU object counts before and after. */
  cycle(n: number): Promise<{ before: RendererMemory | null; after: RendererMemory | null }>;
  /** What a script needs to know about the layout to choose its pictures. */
  layout(): { length: number; startS: number; ribbons: { id: string; length: number }[]; tags: Record<string, { ribbon: number; s: number }>; min: number[]; max: number[] };
  /** Rail mode: stands the followed kart at s as if it had driven there, lets the camera settle, freezes. */
  railTo(s: number, d?: number, ribbon?: number): void;
  /**
   * Holds the camera at a fixed place: `back`/`height`/`side` metres from the centre line at s,
   * looking at the centre line at `lookS`; or world coordinates. null gives the camera back.
   */
  photo(shot: PhotoShot | null): void;
  /** Restarts the intro flyover and plays it to `seconds` (of 6), then freezes there. */
  intro(seconds: number): void;
  /** Where the camera is relative to the track: its own track coordinates and how its up compares with the road's. */
  cameraInfo(): { ribbon: number; s: number; d: number; h: number; halfWidth: number; upDot: number } | null;
  loseContext(): void;
  restoreContext(): void;
  /** The screen effects of the last frame: passes, buffers, whether they are half float. Null without a chain object. */
  post(): (PostInfo & { passes: number }) | null;
  /**
   * Puts the followed kart into a boost or a warp (seconds left; 0 ends it), optionally plays a
   * hit on the picture, then draws `frames` frames of `dt` seconds without stepping the race so
   * the screen effects ease to the new state.
   */
  fx(state: { boost?: number; warp?: number; hit?: boolean }, frames?: number, dt?: number): void;
  /**
   * Stages a moment of a race on the followed kart without stepping the race: a drift at a charge
   * tier (0 ends it), a held shield or item, a spin-out, any simulation events (a hit, a pickup),
   * and the other karts stood `pack` metres ahead of it in turn. Then draws `frames` frames.
   */
  stage(state: StageState, frames?: number, dt?: number): void;
  /** Changes the quality (or reduced motion) as Settings would, in the middle of whatever is showing. */
  setOptions(options: { quality?: 'auto' | Quality; reducedMotion?: boolean }): void;
  /** Back to the home screen's launch pad. */
  showMenu(): void;
}

interface StageState {
  drift?: number;
  shield?: number;
  item?: number;
  spin?: number;
  boost?: number;
  events?: SimEvent[];
  pack?: number[];
}

type PhotoShot =
  | { s: number; ribbon?: number; back?: number; height?: number; side?: number; lookS?: number }
  | { pos: [number, number, number]; look: [number, number, number]; up?: [number, number, number] };

declare global {
  interface Window {
    __rp: Preview;
  }
}

const canvas = document.getElementById('view') as HTMLCanvasElement;
const readout = document.getElementById('readout') as HTMLElement;
if (params.get('hud') === '0') readout.style.display = 'none';

const def: TrackDef = trackName === 'test' ? makeTestTrack(theme) : TRACK_DEFS[trackName];
const track = buildTrack(def);

function makeSetup(): RaceSetup {
  const karts: KartSetup[] = [];
  for (let i = 0; i < 8; i++) {
    karts.push({ id: i, seat: i, name: i < humans ? `Player ${i + 1}` : PILOT_IDS[i]!, pilot: PILOT_IDS[i]!, human: i < humans, entrant: `cpu:${i}`, upgrades: [] });
  }
  return { raceId: 1, trackId: def.id, laps: def.laps, speed: 'race', cpu: 'normal', seed: 7, karts };
}

const renderer = createNebulaRenderer(
  canvas,
  { quality, reducedMotion: params.get('reduced') === '1' },
  { hdr: params.get('hdr') === '0' ? false : undefined, post: params.get('post') === '0' ? false : undefined, lowGlow: params.get('lowglow') === '1' },
);
let world: World = createWorld(makeSetup(), track);
let paused = false;
let showingRace = false;
let loseExtension: WEBGL_lose_context | null = null;

const rail = { on: params.get('rail') === '1', s: num('s') ?? track.startS, d: num('d') ?? 0, ribbon: Math.round(num('ribbon') ?? 0), speed: num('v') ?? 27 };
const railFrame = makeFrame();

/** Overwrites a kart with "driving down the ribbon at s, d metres off the centre line": pose, velocity and track position. */
function place(k: KartState, ribbon: number, at: number, d: number): void {
  const rb = track.ribbons[ribbon] ?? track.main;
  const s = rb.closed ? ((at % rb.length) + rb.length) % rb.length : Math.min(rb.length, Math.max(0, at));
  const f = track.frameAt(rb.index, s, railFrame);
  k.prevPos = { ...k.pos };
  k.prevFwd = { ...k.fwd };
  k.prevUp = { ...k.up };
  k.pos = { x: f.p.x + f.r.x * d, y: f.p.y + f.r.y * d, z: f.p.z + f.r.z * d };
  k.fwd = { ...f.t };
  k.up = { ...f.n };
  k.vel = { x: f.t.x * rail.speed, y: f.t.y * rail.speed, z: f.t.z * rail.speed };
  k.speed = rail.speed;
  k.at = { ribbon: rb.index, s, d, h: 0 };
  k.grounded = true;
  k.respawnT = 0;
  k.spinT = 0;
  k.invulnT = 0;
}

function applyRail(): void {
  place(world.karts[localKart]!, rail.ribbon, rail.s, rail.d);
}

function step(): void {
  world.step();
  renderer.handleEvents(world.drainEvents());
  world.drainNetEvents();
  if (rail.on) {
    rail.s += rail.speed * DT;
    applyRail();
  }
}

/** Plays `seconds` of simulation in a few large frames, so the camera settles without drawing every tick. */
function settle(seconds: number): void {
  const frames = 6;
  const ticks = Math.round((seconds * 60) / frames);
  for (let i = 0; i < frames; i++) {
    for (let t = 0; t < ticks; t++) step();
    renderer.render(1, ticks * DT);
  }
  paused = true;
}

function railTo(s: number, d = 0, ribbon = 0): void {
  rail.on = true;
  rail.d = d;
  rail.ribbon = ribbon;
  rail.s = s - rail.speed * 1.0;
  applyRail();
  applyRail();
  rendererView(renderer)?.rig?.cut();
  settle(1);
}

/** Runs the simulation ahead without drawing, then draws the last second tick by tick. */
function runTo(done: () => boolean, limitTicks: number): void {
  let ticks = 0;
  while (!done() && ticks++ < limitTicks) step();
  for (let i = 0; i < 60; i++) {
    step();
    renderer.render(1, DT);
  }
  paused = true;
}

async function start(): Promise<void> {
  if (params.get('menu') === '1') {
    renderer.showMenu(PILOT_IDS.slice(0, Math.max(1, humans || 4)).map((pilot, seat) => ({ pilot, seat, name: `Player ${seat + 1}` })));
  } else {
    await renderer.loadRace(track, world, localKart);
    showingRace = true;
    renderer.setCamera(cameraMode);
    const t = num('t');
    const s = num('s');
    if (rail.on) {
      railTo(rail.s, rail.d, rail.ribbon);
    } else if (s !== null) {
      // one second early, because runTo() plays one more second while drawing
      const speed = 27;
      const target = ((s - speed) % track.length + track.length) % track.length;
      runTo(() => {
        const k = world.karts[localKart]!;
        return world.time > 0 && k.at.ribbon === 0 && Math.abs(k.at.s - target) < 2;
      }, 60 * 240);
    } else if (t !== null) {
      runTo(() => world.time >= t - 1, 60 * 600);
    } else if (params.get('pause') === '1') {
      renderer.render(1, DT);
      paused = true;
    }
  }

  let last = performance.now();
  let acc = 0;
  const frame = (now: number): void => {
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    if (showingRace && !paused) {
      acc += dt;
      // software WebGL can be slow: catch up a few ticks per frame, drop the rest
      let n = 0;
      while (acc >= DT && n++ < 8) {
        step();
        acc -= DT;
      }
      if (acc > DT) acc = 0;
      renderer.render(acc / DT, dt);
    } else {
      renderer.render(1, paused ? 0 : dt);
    }
    window.__rp.frames++;
    if (window.__rp.frames % 10 === 0 && readout.style.display !== 'none') {
      const st = renderer.stats();
      const post = rendererPost(renderer);
      const effects = post ? `${post.passes} passes${post.chain ? (post.hdr ? ' hdr' : ' 8-bit') : ''}` : 'no effects';
      readout.textContent = `${trackName}/${def.theme} ${st.quality} x${st.resolutionScale.toFixed(2)}  ${st.drawCalls} calls  ${effects}  ${(st.triangles / 1000).toFixed(1)}k tris  ${st.fps.toFixed(0)} fps  t=${world.time.toFixed(1)}`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // "ready" means a frame with the final scene has actually been drawn
  requestAnimationFrame(() => requestAnimationFrame(() => (window.__rp.ready = true)));
}

window.__rp = {
  ready: false,
  error: null,
  frames: 0,
  stats: () => renderer.stats(),
  memory: () => rendererMemory(renderer),
  info() {
    const k = world.karts[localKart]!;
    const sample = Math.round(k.at.s / track.ribbons[k.at.ribbon]!.step) % track.ribbons[k.at.ribbon]!.n;
    return { time: world.time, s: k.at.s, ribbon: k.at.ribbon, surface: track.ribbons[k.at.ribbon]!.surface[sample]!, paused, triangles: renderer.stats().triangles };
  },
  setCamera: (mode) => renderer.setCamera(mode),
  layout() {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const rb of track.ribbons) {
      for (let i = 0; i < rb.n * 3; i++) {
        min[i % 3] = Math.min(min[i % 3]!, rb.pos[i]!);
        max[i % 3] = Math.max(max[i % 3]!, rb.pos[i]!);
      }
    }
    return { length: track.length, startS: track.startS, ribbons: track.ribbons.map((rb) => ({ id: rb.id, length: rb.length })), tags: Object.fromEntries(track.tags), min, max };
  },
  railTo,
  photo(shot) {
    const rig = rendererView(renderer)?.rig;
    if (!rig) return;
    if (!shot) {
      rig.photo = null;
    } else if ('pos' in shot) {
      rig.photo = { pos: new Vector3(...shot.pos), look: new Vector3(...shot.look), up: new Vector3(...(shot.up ?? [0, 1, 0])) };
    } else {
      const ribbon = shot.ribbon ?? 0;
      const f = track.frameAt(ribbon, shot.s, makeFrame());
      const at = (d: number, h: number, a: number): Vector3 => new Vector3(f.p.x + f.r.x * d + f.n.x * h + f.t.x * a, f.p.y + f.r.y * d + f.n.y * h + f.t.y * a, f.p.z + f.r.z * d + f.n.z * h + f.t.z * a);
      const pos = at(shot.side ?? 0, shot.height ?? 30, -(shot.back ?? 40));
      const up = new Vector3(f.n.x, f.n.y, f.n.z);
      const g = track.frameAt(ribbon, shot.lookS ?? shot.s, makeFrame());
      rig.photo = { pos, look: new Vector3(g.p.x, g.p.y, g.p.z), up };
    }
    renderer.render(1, 0);
  },
  intro(seconds) {
    const rig = rendererView(renderer)?.rig;
    if (!rig) return;
    rig.photo = null;
    rig.reset();
    renderer.setCamera('chase');
    renderer.setCamera('intro');
    for (let t = 0; t < seconds - 1e-6; t += 0.1) renderer.render(1, 0.1);
    paused = true;
  },
  cameraInfo() {
    const view = rendererView(renderer);
    if (!view) return null;
    const k = world.karts[localKart]!;
    const c = view.camera.position;
    // the flyover is half a lap from the kart: search the whole track unless the camera is chasing
    const chasing = view.rig?.mode === 'chase' || view.rig?.mode === 'lookBack';
    const blank = { ribbon: 0, s: 0, d: 0, h: 0 };
    const at = chasing ? track.locate(k.at.ribbon, k.at.s, { x: c.x, y: c.y, z: c.z }, blank, 12) : track.locateGlobal({ x: c.x, y: c.y, z: c.z }, blank);
    const f = track.frameAt(at.ribbon, at.s, makeFrame());
    const up = new Vector3(0, 1, 0).applyQuaternion(view.camera.quaternion);
    return { ribbon: at.ribbon, s: at.s, d: at.d, h: at.h, halfWidth: f.halfWidth, upDot: up.x * f.n.x + up.y * f.n.y + up.z * f.n.z };
  },
  async cycle(n) {
    showingRace = false;
    renderer.showMenu([]);
    renderer.render(1, DT);
    const before = rendererMemory(renderer);
    for (let i = 0; i < n; i++) {
      world = createWorld(makeSetup(), track);
      await renderer.loadRace(track, world, localKart);
      for (let f = 0; f < 3; f++) {
        step();
        renderer.render(1, DT);
      }
      renderer.showMenu([]);
      renderer.render(1, DT);
    }
    return { before, after: rendererMemory(renderer) };
  },
  loseContext() {
    const gl = canvas.getContext('webgl2');
    loseExtension = gl?.getExtension('WEBGL_lose_context') ?? null;
    loseExtension?.loseContext();
  },
  restoreContext() {
    loseExtension?.restoreContext();
  },
  post: () => rendererPost(renderer),
  fx(state, frames = 10, dt = 0.1) {
    const k = world.karts[localKart]!;
    if (state.boost !== undefined) k.boostT = state.boost;
    if (state.warp !== undefined) k.warpT = state.warp;
    if (state.hit) rendererPulse(renderer, 'hit');
    for (let i = 0; i < frames; i++) renderer.render(1, dt);
  },
  stage(state, frames = 12, dt = 1 / 30) {
    const k = world.karts[localKart]!;
    if (state.pack) {
      let n = 0;
      for (const other of world.karts) {
        if (other.id === localKart) continue;
        const ahead = state.pack[n];
        if (ahead === undefined) break;
        const d = ((n % 3) - 1) * 2.6;
        place(other, rail.ribbon, rail.s + ahead, d);
        place(other, rail.ribbon, rail.s + ahead, d);
        n++;
      }
    }
    if (state.drift !== undefined) {
      k.driftDir = state.drift > 0 ? 1 : 0;
      k.driftTier = Math.max(0, Math.min(3, Math.round(state.drift))) as KartState['driftTier'];
      k.steer = state.drift > 0 ? 0.7 : 0;
    }
    if (state.shield !== undefined) k.shieldT = state.shield;
    if (state.item !== undefined) k.item = state.item as KartState['item'];
    if (state.spin !== undefined) k.spinT = state.spin;
    if (state.boost !== undefined) {
      k.boostT = state.boost;
      k.boostMul = state.boost > 0 ? 1.35 : 1;
    }
    if (state.events) renderer.handleEvents(state.events);
    for (let i = 0; i < frames; i++) renderer.render(1, dt);
  },
  setOptions: (options) => renderer.setOptions(options),
  showMenu() {
    showingRace = false;
    renderer.showMenu(PILOT_IDS.slice(0, 4).map((pilot, seat) => ({ pilot, seat, name: `Player ${seat + 1}` })));
    renderer.render(1, DT);
  },
};

start().catch((error: unknown) => {
  window.__rp.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(error);
});
