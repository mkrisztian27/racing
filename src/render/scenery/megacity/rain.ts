/**
 * Rain: a ring of thin streaks round the camera, repeated once upward. The ring moves with the
 * camera and slides down by the distance fallen so far, stepping up a whole period whenever it
 * has dropped one; because the pattern repeats, the step cannot be seen. No buffer is touched.
 * Nothing falls within a few metres of the lens, where one streak would fill the screen.
 */
import { AdditiveBlending, DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import type { Rng } from '@/core/rng';
import { SURF_TUNNEL, type TrackRuntime } from '@/core/track';
import type { Animated } from './ambient';
import { Batch, type V3 } from './batch';

const NEAR = 3.5;
const FAR = 20;
const HEIGHT = 28;
const SPEED = 42;
/** The streaks lean with the wind: metres sideways per metre of length. */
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
        box = {
          minX: Infinity,
          maxX: -Infinity,
          minY: Infinity,
          maxY: -Infinity,
          minZ: Infinity,
          maxZ: -Infinity,
        };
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
  const tint: V3 = [0.24, 0.34, 0.52];
  for (let k = 0; k < streaks; k++) {
    const angle = rng.next() * Math.PI * 2;
    const radius = Math.sqrt(NEAR * NEAR + rng.next() * (FAR * FAR - NEAR * NEAR));
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const y = rng.next() * HEIGHT;
    const length = rng.range(1.4, 2.6);
    // each streak is a sliver turned to face the middle, and wider the further out it falls
    const w = 0.006 + radius * 0.0022;
    const dx = -Math.sin(angle) * w;
    const dz = Math.cos(angle) * w;
    for (const oy of [y - HEIGHT, y]) {
      batch.quad(
        [x - dx, oy, z - dz],
        [x + dx, oy, z + dz],
        [x + dx + LEAN * length, oy + length, z + dz],
        [x - dx + LEAN * length, oy + length, z - dz],
        tint,
        true,
      );
    }
  }
  const material = new MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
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
      // the copies span [-HEIGHT, HEIGHT) round the origin: keep the camera within half a period of it
      mesh.position.set(x, y + HEIGHT / 2 - (((fallen % HEIGHT) + HEIGHT) % HEIGHT), z);
    },
  };
}
