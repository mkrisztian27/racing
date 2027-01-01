/**
 * What the road shader is told about the road beyond its own paint: where the walls and the open
 * edges are, how wide the shoulders are, whether a corner is coming and whether there is a roof.
 *
 * The values travel as two extra vertex attributes written by the road builder
 * (track/ribbonGeometry.ts, addRoad) for every cross-section it makes, the inserted ones too:
 *
 *   aCtx  = (left shoulder width, right shoulder width, wall on the left 0/1, wall on the right 0/1)
 *   aCtx2 = (corner ahead -1..1, positive = right; roof 0 / 0.5 glass / 1 tunnel; open edge left 0/1; right 0/1)
 *
 * This file holds the one part that is not a plain copy of the ribbon's codes: the corner warning.
 * Pure data, runs in Node.
 */
import type { RibbonRuntime } from '@/core/track';

/** The corner warning looks this far ahead, in metres. */
export const CORNER_LOOK_FROM = 6;
export const CORNER_LOOK_TO = 46;
/** Curvature (1/m) at which the warning is at full strength: a 25 m radius. */
export const CORNER_FULL = 0.04;

/** Mean signed curvature over the look-ahead window, scaled to -1..1. */
export function cornerAhead(rb: RibbonRuntime, sample: number): number {
  const i0 = Math.round(CORNER_LOOK_FROM / rb.step);
  const i1 = Math.max(i0, Math.round(CORNER_LOOK_TO / rb.step));
  let sum = 0;
  let count = 0;
  for (let k = i0; k <= i1; k++) {
    let j = sample + k;
    if (rb.closed) j %= rb.n;
    else if (j > rb.n - 1) break;
    sum += rb.curvature[j] ?? 0;
    count++;
  }
  if (count === 0) return 0;
  return Math.min(1, Math.max(-1, sum / count / CORNER_FULL));
}
