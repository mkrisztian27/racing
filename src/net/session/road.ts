/**
 * Keeps the picture of a remote kart where a kart can be. A prediction knows nothing about the
 * track: carried forward through a wall hit or a landing it would show the kart inside the wall or
 * under the road until the next snapshot corrects it. These are the walls and the floor of the
 * driving model (sim/kart/surface.ts), applied to the position only.
 */
import { addScaled, dot, type Vec3 } from '@/core/math';
import { EDGE_WALL, SURF_GAP, makeFrame, type TrackPos, type TrackRuntime } from '@/core/track';
import { KART } from '@/sim/tuning';

/** Walls reach this far below the road surface, as in the driving model. */
const WALL_DEPTH = 2.5;
/** Slack at the rim of the floor, as in the driving model. */
const FLOOR_SLACK = 0.3;

const frame = makeFrame();

export interface RoadOptions {
  /** The snapshot behind this position was between the walls (one that is out of the track stays out). */
  walls: boolean;
  /** The kart's own device says it is on the ground. */
  grounded: boolean;
  /** The snapshot behind this position had the kart above the road (so under it means "landed"). */
  fromAbove: boolean;
  /** Samples to search either side of `here` for the new place; wider after a jump. */
  window: number;
}

/**
 * Moves `pos` back inside the walls and onto the floor where it has gone through them, and takes
 * the part of `vel` that leads further in. `here` is where the kart was on the track a moment ago
 * (its ribbon and distance are the starting point of the search) and returns where it is now.
 */
export function keepOnRoad(
  track: TrackRuntime,
  pos: Vec3,
  vel: Vec3,
  here: TrackPos,
  options: RoadOptions,
): void {
  if (options.window > 8) track.locate(here.ribbon, here.s, pos, here, options.window);
  // Like a kart on its own device: follow the ribbon, and hop to another where the roads join.
  track.resolve(pos, here, here);
  const rb = track.ribbons[here.ribbon]!;
  const f = track.frameAt(here.ribbon, here.s, frame);
  // Past the end of a shortcut the track position sticks to its last sample: nothing is known there.
  if (!rb.closed && (here.s <= 0.05 || here.s >= rb.length - 0.05)) return;

  // Nothing falls deeper than where the rescue drone picks a kart up: its own device has stopped
  // it there, and word of that is on its way.
  if (here.h < -KART.fallDepth) {
    addScaled(pos, pos, f.n, -KART.fallDepth - here.h);
    here.h = -KART.fallDepth;
    vel.x = vel.y = vel.z = 0;
    return;
  }

  const fullR = f.halfWidth + f.shoulderR;
  const fullL = f.halfWidth + f.shoulderL;
  if (options.walls && here.h >= -WALL_DEPTH) {
    let shift = 0;
    if (here.d > 0 && f.edgeR === EDGE_WALL) shift = Math.min(0, fullR - KART.radius - here.d);
    else if (here.d < 0 && f.edgeL === EDGE_WALL) shift = Math.max(0, -(fullL - KART.radius) - here.d);
    if (shift !== 0) {
      addScaled(pos, pos, f.r, shift);
      here.d += shift;
      const outward = dot(vel, f.r);
      if (outward * shift < 0) addScaled(vel, vel, f.r, -outward);
    }
  }

  const floor =
    (f.surface & SURF_GAP) === 0 && here.d <= fullR + FLOOR_SLACK && here.d >= -(fullL + FLOOR_SLACK);
  if (!floor) return;
  const under = here.h < 0 && (options.grounded || options.fromAbove || here.h >= -KART.captureDepth);
  // A kart on the ground is glued to the road over crests and dips; one in the air only lands on it.
  if (under || (options.grounded && here.h > 0)) {
    addScaled(pos, pos, f.n, -here.h);
    here.h = 0;
    const sinking = dot(vel, f.n);
    if (sinking < 0) addScaled(vel, vel, f.n, -sinking);
  }
}
