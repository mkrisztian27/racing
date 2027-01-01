/**
 * Kart and pilot models, built entirely from Three.js primitives (design §6.5, §10).
 *
 * Model space: origin on the ground under the kart's centre, +Y up, **-Z forward**, +X right,
 * sized for a kart about 1.6 m wide and 2.4 m long. The renderer sets `object`'s position and
 * orientation every frame; everything inside (hover bob, lean, hop, spin-out, flames, stall smoke,
 * shield bubble, item icon, carrier beam …) is animated by update().
 *
 * What is part of the machine is drawn here and nowhere else: one flame per nozzle (the boost
 * flame takes the cruising flame's place), tail lamps, the shield bubble, the held item. What
 * comes off the kart (drift sparks, embers, bursts) belongs to render/fx.
 *
 * Every pilot's kart has its own proportions and signature parts (see chassis.ts), and the rear -
 * what the chase camera shows all race - carries the most detail: wing, thrusters, tail lamps, the
 * seat's number, and something on the back of each pilot.
 *
 * Cost per kart: 2 draw calls always (solid body, glow parts) and up to 4 more while they show
 * (stall smoke, shield bubble, item icon, carrier beam). All karts share two materials. Light is baked into
 * the vertex colours (gradient, undersides, contact shadow), so the models read as solid under the
 * shared cartoon shader whatever the scene's lights do.
 */
import { Group, Mesh, type Object3D } from 'three';
import type { KartState } from '@/core/sim';
import type { PilotId, Quality } from '@/core/types';
import { GeoBuilder } from './builder';
import { Bone, kartLayout, type ChassisLayout } from './chassis';
import { PILOT_DEFS } from './pilots';
import { KartRig, kartColors } from './rig';
import { acquireShared, releaseShared } from './shared';

export { DRIFT_TIER_COLORS } from './particles';
export type { ChassisLayout } from './chassis';

export interface KartVisual {
  readonly object: Object3D;
  /**
   * Animates the model from the kart's state. `dt` is real seconds since the last frame, `time`
   * the race time in seconds.
   */
  update(kart: KartState, dt: number, time: number): void;
  /**
   * Optional cue for the pilot: 'targeted' (something is homing in: duck and squeeze the eyes
   * shut for a moment). Hits need no cue; the pilot reads them from the kart's state.
   */
  react?(cue: 'targeted'): void;
  /**
   * How much of the kart is drawn: 1 = all of it, less = thinned out pixel by pixel, 0 = hidden.
   * The race uses it for a rival that comes between the chase camera and the player's kart.
   */
  setFade?(level: number): void;
  dispose(): void;
  /**
   * Triangles per draw call. `solid` and `glow` are always drawn; the rest only count while they
   * show (`state` is the carrier beam).
   */
  readonly triangles?: {
    solid: number;
    glow: number;
    shards: number;
    shield: number;
    icon: number;
    state?: number;
  };
}

export interface KartVisualOptions {
  /**
   * Keep the gentle idles (hover bob, blinking, swaying parts) but drop shakes and flashes: the
   * stall judder, the invulnerability flicker, the flame flicker, the dizzy head roll. Defaults to
   * the browser's "prefers-reduced-motion" setting.
   */
  reducedMotion?: boolean;
}

export function createKartVisual(
  pilot: PilotId,
  seat: number,
  quality: Quality,
  options: KartVisualOptions = {},
): KartVisual {
  return new KartRig(pilot, seat, quality, options.reducedMotion ?? prefersReducedMotion());
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Where things are on a pilot's kart, in model space: thruster nozzles, the rear corner that
 * throws drift sparks, the engine, the seat. For effects that want to attach to a kart.
 */
export function getKartLayout(pilot: PilotId): ChassisLayout {
  return kartLayout(pilot);
}

/**
 * The pilot without the kart, for menus and the podium: origin at the waist, +Y up, **facing -Z**,
 * 1.1–1.4 m tall. `seat` picks the accent colour of lamps and trim (default: seat 0). Free it
 * with disposePilotBust().
 */
export function createPilotBust(pilot: PilotId, seat = 0, quality: Quality = 'high'): Object3D {
  const shared = acquireShared();
  const solid = new GeoBuilder(quality, 'solid');
  const glow = new GeoBuilder(quality, 'glow');
  // No skeleton here, so nothing could hide the closed eyelids: leave them out.
  solid.omit(Bone.Blink);
  glow.omit(Bone.Blink);
  solid.omit(Bone.Signal);
  glow.omit(Bone.Signal);
  PILOT_DEFS[pilot].build(solid, glow, kartColors(pilot, seat));
  const bust = new Group();
  bust.name = `bust:${pilot}`;
  const meshes: Mesh[] = [new Mesh(solid.build(false), shared.materials.toon)];
  if (glow.triangles > 0) meshes.push(new Mesh(glow.build(false), shared.materials.glow));
  bust.add(...meshes);
  let disposed = false;
  bust.userData.dispose = (): void => {
    if (disposed) return;
    disposed = true;
    bust.removeFromParent();
    for (const mesh of meshes) mesh.geometry.dispose();
    releaseShared();
  };
  return bust;
}

/** Frees a bust made by createPilotBust() (geometry, and the shared materials with the last user). */
export function disposePilotBust(bust: Object3D): void {
  const dispose: unknown = bust.userData.dispose;
  if (typeof dispose === 'function') dispose();
}
