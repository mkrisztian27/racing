/**
 * Where scenery may stand. Everything is measured in the road's own frame (forward, up, right),
 * never against world +Y, so it also works where the road runs up a wall or inside a ring.
 */
import type { Vec3 } from '@/core/math';
import type { Rng } from '@/core/rng';
import { makeFrame, type TrackRuntime } from '@/core/track';

/** The space above the road that scenery must leave empty, metres. */
export const ROAD_CLEAR_HEIGHT = 7;

/**
 * Distance from a world position to the nearest road (shoulders included), measured across the
 * road: 0 at the outer edge of the shoulder, negative over the road itself. Only road whose
 * surface lies between `below` metres under the point's feet and `above` metres over its head is
 * considered, so a bridge far overhead or a tunnel far below does not count. Returns Infinity
 * when no road is near.
 */
export function roadClearance(
  track: TrackRuntime,
  x: number,
  y: number,
  z: number,
  above = ROAD_CLEAR_HEIGHT,
  below = 1.5,
): number {
  let best = Infinity;
  for (const rb of track.ribbons) {
    const { pos: P, tan: T, up: U, right: R, halfWidth, shoulderL, shoulderR, n } = rb;
    const reach = rb.step * 1.5;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const px = x - P[i3]!;
      const py = y - P[i3 + 1]!;
      const pz = z - P[i3 + 2]!;
      const along = px * T[i3]! + py * T[i3 + 1]! + pz * T[i3 + 2]!;
      if (along > reach || along < -reach) continue;
      const h = px * U[i3]! + py * U[i3 + 1]! + pz * U[i3 + 2]!;
      if (h < -below || h > above) continue;
      const lat = px * R[i3]! + py * R[i3 + 1]! + pz * R[i3 + 2]!;
      const c = lat < 0 ? -lat - halfWidth[i]! - shoulderL[i]! : lat - halfWidth[i]! - shoulderR[i]!;
      if (c < best) best = c;
    }
  }
  return best;
}

/** True when a position is at least `margin` metres clear of every road. */
export function clearOfRoad(track: TrackRuntime, pos: Vec3, margin: number): boolean {
  return roadClearance(track, pos.x, pos.y, pos.z) >= margin;
}

export interface RoadsidePlace {
  /** World position, level with the road surface at that point. */
  pos: Vec3;
  /** The road's frame there. Build upward along `up`, not along world +Y. */
  fwd: Vec3;
  up: Vec3;
  right: Vec3;
  ribbon: number;
  s: number;
  /** -1 = left of the road, +1 = right. */
  side: -1 | 1;
  /** Distance from the outer edge of the shoulder, metres. */
  offset: number;
  /** Surface flags of the road at that point (SURF_* bits), e.g. to skip tunnels. */
  surface: number;
}

export interface ScatterOptions {
  /** Average distance between candidates along the road, metres. */
  spacing: number;
  /** Range of distances from the outer edge of the shoulder, metres. */
  minOffset: number;
  maxOffset: number;
  sides?: 'both' | 'left' | 'right';
  /** Minimum clearance from EVERY road, metres (default: minOffset × 0.8). */
  margin?: number;
  /** How much each candidate may slide along the road, as a fraction of spacing (default 0.5). */
  jitter?: number;
  /** Which ribbons to walk (default: all of them, shortcuts included). */
  ribbons?: 'main' | 'all';
  /** Height above (+) or below (−) the road surface, metres (default 0). */
  h?: number;
  /** Return false to skip a candidate before it is placed. */
  filter?(ribbon: number, s: number, side: -1 | 1, surface: number): boolean;
}

/**
 * Candidate spots beside the road, walked along every ribbon. Spots that would come closer than
 * `margin` to any road (this one further on, a shortcut, a bridge below) are dropped.
 * Deterministic for a given Rng.
 */
export function scatterAlongRoad(track: TrackRuntime, rng: Rng, options: ScatterOptions): RoadsidePlace[] {
  const { spacing, minOffset, maxOffset } = options;
  const margin = options.margin ?? minOffset * 0.8;
  const jitter = options.jitter ?? 0.5;
  const h = options.h ?? 0;
  const sides: Array<-1 | 1> = options.sides === 'left' ? [-1] : options.sides === 'right' ? [1] : [-1, 1];
  const ribbons = options.ribbons === 'main' ? [track.main] : track.ribbons;
  const F = makeFrame();
  const out: RoadsidePlace[] = [];
  for (const rb of ribbons) {
    const count = Math.max(1, Math.floor(rb.length / spacing));
    for (let k = 0; k < count; k++) {
      for (const side of sides) {
        let s = (k + 0.5 + (rng.next() - 0.5) * jitter) * (rb.length / count);
        s = rb.closed ? ((s % rb.length) + rb.length) % rb.length : Math.min(Math.max(s, 0), rb.length);
        const offset = minOffset + rng.next() * (maxOffset - minOffset);
        track.frameAt(rb.index, s, F);
        const surface = rb.surface[Math.min(rb.n - 1, Math.round(s / rb.step) % rb.n)]!;
        if (options.filter && !options.filter(rb.index, s, side, surface)) continue;
        const d = side * (F.halfWidth + (side < 0 ? F.shoulderL : F.shoulderR) + offset);
        const x = F.p.x + F.r.x * d + F.n.x * h;
        const y = F.p.y + F.r.y * d + F.n.y * h;
        const z = F.p.z + F.r.z * d + F.n.z * h;
        if (roadClearance(track, x, y, z) < margin) continue;
        out.push({
          pos: { x, y, z },
          fwd: { x: F.t.x, y: F.t.y, z: F.t.z },
          up: { x: F.n.x, y: F.n.y, z: F.n.z },
          right: { x: F.r.x, y: F.r.y, z: F.r.z },
          ribbon: rb.index,
          s,
          side,
          offset,
          surface,
        });
      }
    }
  }
  return out;
}
