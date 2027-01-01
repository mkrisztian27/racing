/**
 * Where across the road a kart can be set down so that it is not pointed straight at a pillar or
 * at the half of a gate that will be shut when it gets there.
 */
import { gateBlockedSide } from '@/core/hazards';
import { makeFrame, type TrackRuntime } from '@/core/track';
import { KART } from '../tuning';

const frame = makeFrame();

/** Solid things within this distance ahead of a set-down place are steered clear of. */
const LOOK_AHEAD = 45;
/** Room left between the kart and a pillar it is set down beside. */
const PILLAR_ROOM = 1.5;
/** Rough acceleration from rest, to guess when a kart set down now reaches a gate. */
const SET_OFF_ACCEL = 14;

/**
 * The lateral position nearest to `d` (within ±`limit`) from which a kart starting at (ribbon, s)
 * at race time `time` drives straight on without meeting a pillar, and meets the nearest gate on
 * its open half.
 */
export function clearLane(
  track: TrackRuntime,
  ribbon: number,
  s: number,
  d: number,
  limit: number,
  time: number,
): number {
  const rb = track.ribbons[ribbon];
  if (!rb) return d;
  let lane = d;
  let gateAhead = Infinity;
  for (const f of track.features) {
    if (f.ribbon !== ribbon || (f.type !== 'pillar' && f.type !== 'gate')) continue;
    let ahead = f.s - s;
    if (rb.closed) ahead = ((ahead % rb.length) + rb.length) % rb.length;
    if (ahead > rb.length / 2 && rb.closed) ahead -= rb.length;
    if (f.type === 'pillar') {
      const reach = f.radius + KART.radius;
      if (ahead < -reach || ahead > LOOK_AHEAD || Math.abs(lane - f.d) >= reach + 0.5) continue;
      const left = f.d - reach - PILLAR_ROOM;
      const right = f.d + reach + PILLAR_ROOM;
      const leftOk = left >= -limit;
      const rightOk = right <= limit;
      if (leftOk && rightOk) lane = Math.abs(left) <= Math.abs(right) ? left : right;
      else if (leftOk) lane = left;
      else if (rightOk) lane = right;
    } else if (ahead > 0 && ahead <= LOOK_AHEAD && ahead < gateAhead) {
      gateAhead = ahead;
      const when = time + Math.sqrt((2 * ahead) / SET_OFF_ACCEL);
      const open = -gateBlockedSide(f, when);
      const half = track.frameAt(ribbon, f.s, frame).halfWidth;
      const want = open * Math.min(limit, half * 0.5);
      // Only move a kart that stands in the half that will be shut (or astride the centre line).
      if (lane * open < KART.radius) lane = want;
    }
  }
  return lane < -limit ? -limit : lane > limit ? limit : lane;
}
