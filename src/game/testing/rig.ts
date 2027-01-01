/**
 * Test-only stand-ins for the presentation modules, and a ready-made app built on them.
 * Used by tests/game-app*.test.ts; nothing in the game imports this file.
 */
import { afterEach, beforeEach, vi } from 'vitest';
import type { HudFrame } from '@/core/app';
import { parseFlags } from '@/core/flags';
import type { InputState } from '@/core/input';
import type { IWorld } from '@/core/sim';
import type { AudioEngine, GameRenderer, InputManager, UiHandle } from '@/core/view';
import { createApp, type App, type AppDeps } from '../app';
import type { StorageLike } from '../settings';

export function fakeRenderer() {
  const calls: string[] = [];
  const renderer: GameRenderer = {
    setOptions: (o) => void calls.push(`options:${JSON.stringify(o)}`),
    resize() {},
    showMenu: (lineup) => void calls.push(`menu:${lineup.map((l) => l.name).join(',')}`),
    loadRace: (track, _world, kart) => {
      calls.push(`load:${track.def.id}:${kart}`);
      return Promise.resolve();
    },
    setCamera: (mode) => void calls.push(`camera:${mode}`),
    handleEvents() {},
    render: () => void calls.push('render'),
    stats: () => ({ fps: 60, drawCalls: 1, triangles: 2, quality: 'low', resolutionScale: 1 }),
    dispose() {},
  };
  return { renderer, calls, count: (prefix: string) => calls.filter((c) => c.startsWith(prefix)).length };
}

export function fakeAudio() {
  const calls: string[] = [];
  const audio: AudioEngine = {
    unlock() {},
    setVolumes: (m, s) => void calls.push(`volumes:${m}:${s}`),
    playMusic: (m) => void calls.push(`music:${m === null ? 'none' : typeof m === 'string' ? m : m.mood}`),
    setFinalLap: (on) => void calls.push(`finalLap:${on}`),
    ui: (s) => void calls.push(`ui:${s}`),
    handleEvents() {},
    update: (world) => void (audioWorld = world),
    suspend() {},
    resume() {},
  };
  let audioWorld: IWorld | null = null;
  return { audio, calls, world: () => audioWorld };
}

export function fakeInput() {
  const held: Partial<InputState> = { throttle: 1 };
  const calls: string[] = [];
  /** What the on-screen pause button was told, oldest first. */
  const pause: boolean[] = [];
  const input: InputManager = {
    isTouch: false,
    setOptions: (o) => void calls.push(`options:${JSON.stringify(o)}`),
    setRaceControlsVisible: (v) => void calls.push(`controls:${v}`),
    setPauseButtonVisible: (v) => void pause.push(v),
    setTouchHud() {},
    read(out) {
      Object.assign(out, { steer: 0, throttle: 0, brake: 0, drift: false, item: false, lookBack: false }, held);
      return out;
    },
    onPause: null,
    dispose() {},
  };
  return { input, held, calls, pause };
}

export function memoryStorage(): StorageLike & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

export interface Rig {
  app: App;
  r: ReturnType<typeof fakeRenderer>;
  a: ReturnType<typeof fakeAudio>;
  i: ReturnType<typeof fakeInput>;
  storage: ReturnType<typeof memoryStorage>;
  messages: string[];
  hud: () => HudFrame | null;
  wake: boolean[];
  /** What the HUD was given for its minimap: a track id per race, null when a race is torn down. */
  hudTracks: (string | null)[];
}

export function rig(query = '', extra: Partial<AppDeps> = {}): Rig {
  const r = fakeRenderer();
  const a = fakeAudio();
  const i = fakeInput();
  const storage = memoryStorage();
  const messages: string[] = [];
  const wake: boolean[] = [];
  let hud: HudFrame | null = null;
  const app = createApp({
    flags: parseFlags(query),
    renderer: r.renderer,
    audio: a.audio,
    input: i.input,
    storage,
    baseUrl: 'https://example.org/racing/',
    query,
    random: () => 0,
    wakeLock: (on) => void wake.push(on),
    ...extra,
  });
  const hudTracks: (string | null)[] = [];
  const ui: UiHandle = {
    updateHud: (f) => void (hud = f),
    message: (t) => void messages.push(t),
    setTrack: (track) => void hudTracks.push(track ? track.def.id : null),
    dispose() {},
  };
  app.setUi(ui);
  app.start();
  return { app, r, a, i, storage, messages, hud: () => hud, wake, hudTracks };
}

/** Lets promise callbacks (renderer.loadRace, connection attempts) run. */
export async function settle(): Promise<void> {
  for (let n = 0; n < 5; n++) await Promise.resolve();
}

/** Runs frames of `ms` each until `done()` or the frame limit. Returns the number of frames run. */
export function runUntil(app: App, done: () => boolean, maxFrames: number, ms = 1000 / 60): number {
  let frames = 0;
  while (!done() && frames < maxFrames) {
    vi.advanceTimersByTime(ms);
    app.frame(ms / 1000, false);
    frames++;
  }
  return frames;
}

export const screen = (app: App): string => app.store.get().screen;

/** Puts performance.now() under the test's control, so a whole race runs in milliseconds. */
export function useFakeClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
