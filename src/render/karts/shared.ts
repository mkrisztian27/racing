/**
 * Resources every kart shares: the two materials, the item icons, the shield bubble, the carrier
 * beam and the warp shell. Counted,
 * so they are created with the first kart (or bust) and freed with the last one.
 */
import { SphereGeometry, type BufferGeometry } from 'three';
import { GeoBuilder } from './builder';
import { createItemIcons, type ItemIcons } from './items';
import { createKartMaterials, type KartMaterials } from './materials';

export interface KartShared {
  readonly materials: KartMaterials;
  readonly icons: ItemIcons;
  /** A unit bubble; each kart scales it to its own size. */
  readonly shield: BufferGeometry;
  readonly shieldTriangles: number;
  /** The carrier beam that lifts a kart back to the track: 7 m tall, 1 wide at its foot ring; scaled per kart. */
  readonly beam: BufferGeometry;
  /** The warp shell and its wake: a unit bubble with a tail along +Z; scaled per kart. */
  readonly warp: BufferGeometry;
  readonly stateTriangles: number;
}

let shared: KartShared | null = null;
let users = 0;

function create(): KartShared {
  // The shield: a smooth dome that is all rim light, with a honeycomb drifting up it (materials.ts).
  const bubble = new GeoBuilder('medium', 'glow');
  bubble.add(
    new SphereGeometry(1, 20, 7, 0, Math.PI * 2, 0, Math.PI * 0.67),
    { color: '#58d8ff', glow: 0.95, alpha: 0.015 },
    null,
    8,
  );
  bubble.gem(0.07, { color: '#ffffff', glow: 0.8, at: [-0.42, 0.66, 0.6], scale: [1.8, 0.7, 0.5] });
  const beam = new GeoBuilder('medium', 'glow');
  beam.band(0.16, 1.1, 7, { color: '#8fe9ff', glow: 0.13, fade: 0.15, at: [0, 3.6, 0] }, 10);
  beam.torus(
    1,
    0.04,
    { color: '#c9f6ff', glow: 0.9, at: [0, 0.16, 0], rot: [Math.PI / 2, 0, 0] },
    Math.PI * 2,
    8,
  );
  const warp = new GeoBuilder('medium', 'glow');
  warp.ball(1, { color: '#ff4fd8', glow: 0.5, fresnel: true }, 3);
  warp.cone(
    0.66,
    1.5,
    { color: '#a54dff', glow: 0.3, fade: 0, at: [0, -0.05, 1.6], rot: [Math.PI / 2, 0, 0] },
    8,
    false,
  );
  return {
    materials: createKartMaterials(),
    icons: createItemIcons(),
    shield: bubble.build(false),
    shieldTriangles: bubble.triangles,
    beam: beam.build(false),
    warp: warp.build(false),
    stateTriangles: Math.max(beam.triangles, warp.triangles),
  };
}

export function acquireShared(): KartShared {
  users++;
  shared ??= create();
  return shared;
}

export function releaseShared(): void {
  users = Math.max(0, users - 1);
  if (users > 0 || !shared) return;
  shared.materials.toon.dispose();
  shared.materials.glow.dispose();
  shared.icons.dispose();
  shared.shield.dispose();
  shared.beam.dispose();
  shared.warp.dispose();
  shared = null;
}
