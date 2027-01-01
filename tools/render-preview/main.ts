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
 *
 * Freezing is done in simulation time, not wall time: the last second before the freeze is
 * rendered tick by tick so the camera settles the same way whatever the viewport or frame rate.
 * Tests read window.__rp.
 */
import type { KartSetup, RaceSetup } from '@/core/sim';
import type { TrackDef } from '@/core/track';
import { PILOT_IDS, type Quality, type ThemeId } from '@/core/types';
import type { CameraMode, RenderStats } from '@/core/view';
import { createRenderer } from '@/render';
import { rendererMemory, type RendererMemory } from '@/render/core/renderer';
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
  loseContext(): void;
  restoreContext(): void;
}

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

const renderer = createRenderer(canvas, { quality, reducedMotion: params.get('reduced') === '1' });
let world: World = createWorld(makeSetup(), track);
let paused = false;
let showingRace = false;
let loseExtension: WEBGL_lose_context | null = null;

function step(): void {
  world.step();
  renderer.handleEvents(world.drainEvents());
  world.drainNetEvents();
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
    if (s !== null) {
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
      readout.textContent = `${trackName}/${def.theme} ${st.quality} x${st.resolutionScale.toFixed(2)}  ${st.drawCalls} calls  ${(st.triangles / 1000).toFixed(1)}k tris  ${st.fps.toFixed(0)} fps  t=${world.time.toFixed(1)}`;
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
};

start().catch((error: unknown) => {
  window.__rp.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(error);
});
