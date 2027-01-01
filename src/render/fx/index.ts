/**
 * Effects: item entities (bolts, seekers, mines, comet, pulse), particles (drift sparks, embers,
 * dust, hits), speed lines and screen flashes — design §10.
 *
 * The player's kart is the hero of the picture, so three rules hold everywhere in this module:
 * nothing here draws what the kart model already draws (flames, shield bubble, held item); no
 * sprite is larger on screen than a share of its distance from the camera, and debris shrinks
 * as it nears the lens; colours stay saturated and a hair under the glow threshold, so one sprite
 * never blooms and a pile of them only a little.
 *
 * Everything is drawn by a handful of pooled batches with fixed capacity (at most eight draw
 * calls when every kind of thing is on screen at once):
 *   sprites.ts   particles and shaded impostors: flames, bubbles, sparkles, puffs …   1 draw call
 *   rings.ts     rings on the road or standing across it                            1
 *   overlay.ts   speed lines, corner tint, flash                                    1 (only while showing)
 *   models.ts    bolt / seeker / mine / comet / chunks     1 each (only while any exist)
 * Placement always uses the kart's or the track's own frame; nothing assumes world +Y is up.
 * Glows are two layers in one sprite (a coloured body that covers, light added on top) and the
 * shaders are told how pale the world is, so colours survive on the station's white deck.
 */
import type { Camera, PerspectiveCamera, Scene } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import { vec3 } from '@/core/math';
import type { Quality, ThemeId } from '@/core/types';
import { BUDGETS, type FxContext } from './context';
import { EntityLayer } from './entities';
import { handleEvent } from './events';
import { KartEffects } from './karts';
import { ScreenOverlay } from './overlay';
import { RingBatch, type RingSample } from './rings';
import { rgb, type Rgb } from './palette';
import { SpriteBatch } from './sprites';

/** Live counts, for the debug overlay, the preview harness and tests. */
export interface EffectsStats {
  particles: number;
  sprites: number;
  rings: number;
  entities: number;
  /** Batches that will issue a draw call this frame. */
  drawCalls: number;
  /** Triangles those batches will draw: two per sprite and ring, plus the item bodies. */
  triangles: number;
  overlay: boolean;
  flash: number;
}

export interface Effects {
  /** One-shot effects for simulation events. */
  handleEvents(events: readonly SimEvent[], world: IWorld, localKart: number): void;
  /** Per-frame update: entity visuals follow world.entities; particles advance by dt. */
  update(world: IWorld, localKart: number, alpha: number, dt: number, camera: Camera): void;
  dispose(): void;
  /** Optional for callers: what is alive right now. */
  stats(): EffectsStats;
  /** Centre, surface normal and radius of the i-th ring drawn this frame (tests and the preview harness). */
  peekRing(index: number): RingSample | null;
}

/** How pale each world's ground is, and the colour of the dust it gives off. */
const WORLD_LOOK: Record<ThemeId, { light: number; dust: Rgb }> = {
  megacity: { light: 0, dust: rgb(0x8d93c9) },
  orbital: { light: 1, dust: rgb(0xd9dde8) },
  alien: { light: 0.45, dust: rgb(0xc9a56b) },
};

/** Rings submitted per frame by entities and kart markers, on top of the timed pool. */
const IMMEDIATE_RINGS = 40;
/** A long frame (tab switch, GC) must not fling every particle across the map. */
const MAX_DT = 0.1;

export function createEffects(scene: Scene, quality: Quality, reducedMotion: boolean): Effects {
  const budget = BUDGETS[quality];
  const sprites = new SpriteBatch(budget.particles, budget.sprites);
  const rings = new RingBatch(budget.rings, IMMEDIATE_RINGS);
  const overlay = new ScreenOverlay(reducedMotion);
  const entities = new EntityLayer(budget.detail);
  const karts = new KartEffects();
  const ctx: FxContext = {
    sprites,
    rings,
    overlay,
    budget,
    reducedMotion,
    chunks: entities,
    light: 0,
    dust: WORLD_LOOK.megacity.dust,
    eye: vec3(),
  };
  let clock = 0;
  const meshes = [
    rings.mesh,
    entities.bodies.bolt.mesh,
    entities.bodies.seeker.mesh,
    entities.bodies.mine.mesh,
    entities.bodies.comet.mesh,
    entities.bodies.rock.mesh,
    sprites.mesh,
    overlay.mesh,
  ];
  for (const mesh of meshes) scene.add(mesh);
  let lastWorld: IWorld | null = null;

  /** A new race: drop whatever the last one left in the air. */
  function watch(world: IWorld): void {
    if (world === lastWorld) return;
    lastWorld = world;
    sprites.clear();
    rings.clear();
    entities.reset();
    karts.reset();
    const look = WORLD_LOOK[world.track.def.theme] ?? WORLD_LOOK.megacity;
    ctx.light = look.light;
    ctx.dust = look.dust;
    rings.setLight(look.light);
    overlay.setLight(look.light);
  }

  return {
    handleEvents(events, world, localKart) {
      watch(world);
      for (let i = 0; i < events.length; i++) handleEvent(ctx, karts, entities, events[i]!, world, localKart);
    },
    update(world, localKart, alpha, dt, camera) {
      watch(world);
      const step = Math.min(Math.max(dt, 0), MAX_DT);
      const aspect = (camera as PerspectiveCamera).isPerspectiveCamera
        ? (camera as PerspectiveCamera).aspect
        : 1;
      clock += step;
      ctx.eye.x = camera.position.x;
      ctx.eye.y = camera.position.y;
      ctx.eye.z = camera.position.z;
      sprites.setFrame(clock, ctx.light);
      sprites.step(step);
      rings.step(step);
      entities.update(ctx, world, alpha, step);
      karts.update(ctx, world, localKart, alpha, step, aspect);
      sprites.finish();
      rings.finish();
    },
    stats() {
      let drawCalls = 0;
      for (const mesh of meshes) if (mesh.visible) drawCalls++;
      return {
        particles: sprites.aliveCount,
        sprites: sprites.drawnCount,
        rings: rings.drawnCount,
        entities: entities.count,
        drawCalls,
        triangles:
          (sprites.drawnCount + rings.drawnCount + (overlay.active ? 1 : 0)) * 2 + entities.triangles,
        overlay: overlay.active,
        flash: overlay.flashLevel,
      };
    },
    peekRing(index) {
      return rings.peek(index);
    },
    dispose() {
      for (const mesh of meshes) scene.remove(mesh);
      sprites.dispose();
      rings.dispose();
      overlay.dispose();
      entities.dispose();
    },
  };
}
