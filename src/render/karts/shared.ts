/**
 * Resources every kart shares: the two materials, the item icons and the shield bubble. Counted,
 * so they are created with the first kart (or bust) and freed with the last one.
 */
import type { BufferGeometry } from 'three';
import { GeoBuilder } from './builder';
import { createItemIcons, type ItemIcons } from './items';
import { createKartMaterials, type KartMaterials } from './materials';

export interface KartShared {
  readonly materials: KartMaterials;
  readonly icons: ItemIcons;
  /** A unit bubble; each kart scales it to its own size. */
  readonly shield: BufferGeometry;
  readonly shieldTriangles: number;
}

let shared: KartShared | null = null;
let users = 0;

function create(): KartShared {
  const bubble = new GeoBuilder('medium', 'glow');
  bubble.ball(1, { color: '#4dd2ff', glow: 0.45, alpha: 0.03, fresnel: true });
  bubble.bead(0.1, { color: '#ffffff', glow: 0.7, at: [-0.45, 0.6, -0.55], scale: [1.6, 0.7, 0.5] });
  return {
    materials: createKartMaterials(),
    icons: createItemIcons(),
    shield: bubble.build(false),
    shieldTriangles: bubble.triangles,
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
  shared = null;
}
