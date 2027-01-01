/**
 * Rain: a block of thin streaks that repeats in all three directions. The block is moved in
 * whole steps of its period so the camera is always inside it, and slid down by the distance
 * fallen so far; because the pattern repeats, neither move can be seen. No buffer is touched.
 */
import { AdditiveBlending, DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import type { Rng } from '@/core/rng';
import { SURF_TUNNEL, type TrackRuntime } from '@/core/track';
import type { Animated } from './ambient';
import { Batch, type V3 } from './batch';

const PERIOD = 36;
const HEIGHT = 28;
const SPEED = 42;
/** The streaks lean with the wind: metres sideways per metre fallen. */
const LEAN = 0.12;

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/** Boxes round every roofed stretch: it does not rain in a tunnel. */
function shelters(track: TrackRuntime): Box[] {
  const boxes: Box[] = [];
  for (const rb of track.ribbons) {
    let box: Box | null = null;
    for (let i = 0; i < rb.n; i++) {
      if ((rb.surface[i]! & SURF_TUNNEL) === 0) {
        box = null;
        continue;
      }
      if (!box) {
        box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
        boxes.push(box);
      }
      const reach = rb.halfWidth[i]! + 1;
      box.minX = Math.min(box.minX, rb.pos[i * 3]! - reach);
      box.maxX = Math.max(box.maxX, rb.pos[i * 3]! + reach);
      box.minY = Math.min(box.minY, rb.pos[i * 3 + 1]! - 1);
      box.maxY = Math.max(box.maxY, rb.pos[i * 3 + 1]! + 7);
      box.minZ = Math.min(box.minZ, rb.pos[i * 3 + 2]! - reach);
      box.maxZ = Math.max(box.maxZ, rb.pos[i * 3 + 2]! + reach);
    }
  }
  return boxes;
}

export function buildRain(track: TrackRuntime, rng: Rng, streaks: number): Animated {
  const batch = new Batch();
  const tint: V3 = [0.3, 0.42, 0.62];
  for (let k = 0; k < streaks; k++) {
    const x = rng.next() * PERIOD;
    const y = rng.next() * HEIGHT;
    const z = rng.next() * PERIOD;
    const length = rng.range(1.1, 2.2);
    const alongX = k % 2 === 0;
    const w = 0.035;
    // the same streak in all eight copies of the period, so the block can be stepped unseen
    for (let copy = 0; copy < 8; copy++) {
      const ox = x + (copy & 1 ? PERIOD : 0);
      const oy = y + (copy & 2 ? HEIGHT : 0);
      const oz = z + (copy & 4 ? PERIOD : 0);
      const dx = alongX ? w : 0;
      const dz = alongX ? 0 : w;
      batch.quad([ox - dx, oy, oz - dz], [ox + dx, oy, oz + dz], [ox + dx + LEAN * length, oy + length, oz + dz], [ox - dx + LEAN * length, oy + length, oz - dz], tint, true);
    }
  }
  const material = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false });
  const mesh = new Mesh(batch.build()!, material);
  mesh.name = 'megacity-rain';
  mesh.frustumCulled = false;
  // rain falls on the road too; it is far too thin to hide anything
  mesh.userData.ignoreRoadCheck = true;
  const boxes = shelters(track);
  return {
    object: mesh,
    update(time, _dt, camera) {
      const { x, y, z } = camera.position;
      let dry = false;
      for (let k = 0; k < boxes.length; k++) {
        const b = boxes[k]!;
        if (x > b.minX && x < b.maxX && y > b.minY && y < b.maxY && z > b.minZ && z < b.maxZ) dry = true;
      }
      mesh.visible = !dry;
      const fallen = time * SPEED;
      const drift = fallen * LEAN;
      mesh.position.set(
        Math.floor((x - PERIOD / 2 + drift) / PERIOD) * PERIOD - drift,
        Math.floor((y - HEIGHT / 2 + fallen) / HEIGHT) * HEIGHT - fallen,
        Math.floor((z - PERIOD / 2) / PERIOD) * PERIOD,
      );
    },
  };
}
