/**
 * Effects: item entities (bolts, seekers, mines, comet, pulse), particles (sparks, boost flames,
 * dust, hits), speed lines and screen flashes — design §10.
 *
 * Everything is drawn by a handful of pooled batches with fixed capacity (at most eight draw
 * calls when every kind of thing is on screen at once):
 *   sprites.ts   every particle and glow            1 draw call
 *   rings.ts     rings lying on the road            1
 *   overlay.ts   speed lines, vignette, flash       1 (only while showing)
 *   models.ts    bolt / seeker / mine / comet / rock   1 each (only while any exist)
 * Placement always uses the kart's or the track's own frame; nothing assumes world +Y is up.
 */
import type { Camera, PerspectiveCamera, Scene } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { Quality } from '@/core/types';
import { BUDGETS, type FxContext } from './context';
import { EntityLayer } from './entities';
import { handleEvent } from './events';
import { KartEffects } from './karts';
import { ScreenOverlay } from './overlay';
import { RingBatch, type RingSample } from './rings';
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
  const ctx: FxContext = { sprites, rings, overlay, budget, reducedMotion };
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
