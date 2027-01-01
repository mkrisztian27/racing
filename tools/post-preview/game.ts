/**
 * The real race scene for the screen-effects preview (`?game=megacity|orbital|alien|test`): the
 * game's own renderer builds a race and runs it to a given time with computer drivers, then the
 * frozen scene and camera are handed over so the preview can draw them through the chain.
 * This reaches into the renderer's private fields; it is a looking tool, not an example of wiring.
 */
import type { Camera, Scene, WebGLRenderer } from 'three';
import type { KartSetup, RaceSetup } from '@/core/sim';
import type { TrackDef } from '@/core/track';
import { PILOT_IDS, type ThemeId } from '@/core/types';
import { createNebulaRenderer } from '@/render/core/renderer';
import { buildTrack } from '@/sim/track/build';
import { createWorld } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { makeTestTrack } from '../render-preview/testTrack';

export interface GameScene {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  theme: ThemeId;
}

interface Internals {
  gl: WebGLRenderer;
  camera: Camera;
  content: { scene: Scene } | null;
}

export async function loadGame(canvas: HTMLCanvasElement, name: string, seconds: number, kart: number): Promise<GameScene> {
  const def: TrackDef = name in TRACK_DEFS ? TRACK_DEFS[name as keyof typeof TRACK_DEFS] : makeTestTrack('megacity');
  const track = buildTrack(def);
  const karts: KartSetup[] = [];
  for (let i = 0; i < 8; i++) karts.push({ id: i, seat: i, name: PILOT_IDS[i]!, pilot: PILOT_IDS[i]!, human: false, entrant: `cpu:${i}`, upgrades: [] });
  const setup: RaceSetup = { raceId: 1, trackId: def.id, laps: def.laps, speed: 'race', cpu: 'normal', seed: 7, karts };
  // the game's own screen effects are switched off: the preview draws the scene through its own chain
  const game = createNebulaRenderer(canvas, { quality: 'medium', reducedMotion: false }, { post: false });
  const world = createWorld(setup, track);
  await game.loadRace(track, world, kart);
  game.setCamera('chase');
  const step = (): void => {
    world.step();
    game.handleEvents(world.drainEvents());
    world.drainNetEvents();
  };
  let ticks = 0;
  while (world.time < seconds - 1 && ticks++ < 60 * 600) step();
  // the last second is drawn tick by tick so the camera and the effects settle
  for (let i = 0; i < 60; i++) {
    step();
    game.render(1, 1 / 60);
  }
  const inner = game as unknown as Internals;
  if (!inner.gl || !inner.content) throw new Error('the game renderer has no WebGL scene');
  return { renderer: inner.gl, scene: inner.content.scene, camera: inner.camera, theme: def.theme };
}
