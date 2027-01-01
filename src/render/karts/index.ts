/**
 * Kart and pilot models, built entirely from Three.js primitives (design §6.5, §10).
 *
 * Model space: origin on the ground under the kart's centre, +Y up, **-Z forward**, +X right,
 * sized for a kart about 1.6 m wide and 2.4 m long. The renderer sets `object`'s position and
 * orientation every frame; everything inside (hover bob, lean, hop, spin-out, flames, sparks,
 * shield bubble, item icon, carrier beam …) is animated by update().
 *
 * Cost per kart: 2 draw calls always (solid body, glow parts) and up to 3 more while they show
 * (sparks or smoke, shield bubble, item icon). All karts share two materials.
 */
import { Group, Mesh, type Object3D } from 'three';
import { PILOTS } from '@/core/catalog';
import type { KartState } from '@/core/sim';
import type { PilotId, Quality } from '@/core/types';
import { GeoBuilder } from './builder';
import { CHASSIS, type ChassisLayout } from './chassis';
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
  dispose(): void;
  /** Triangles per draw call (the last three only count while they show). */
  readonly triangles?: { solid: number; glow: number; shards: number; shield: number; icon: number };
}

export function createKartVisual(pilot: PilotId, seat: number, quality: Quality): KartVisual {
  return new KartRig(pilot, seat, quality);
}

/**
 * Where things are on a pilot's kart, in model space: thruster nozzles, the rear corner that
 * throws drift sparks, the engine, the seat. For effects that want to attach to a kart.
 */
export function getKartLayout(pilot: PilotId): ChassisLayout {
  return CHASSIS[PILOTS[pilot].weight];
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
