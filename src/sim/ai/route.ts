/**
 * The way ahead as one number. A driver is on the main ribbon or on a shortcut, and may intend to
 * take a shortcut at the next junction; these helpers answer "where am I `ahead` metres from
 * now?" and "how far ahead is that thing?" across those joins.
 */
import { wrap } from '@/core/math';
import { signedDistance, forwardDistance, type BakedTrack } from './line';

export interface PathPoint {
  ribbon: number;
  s: number;
}

/** A driver heading for a shortcut counts as "at the junction" until this far past its first point. */
const ENTRY_ZONE = 45;

/**
 * The place `ahead` metres further along the route from (ribbon, s).
 * `branch` is the ribbon index of the shortcut the driver means to take from the main road, or 0.
 */
export function pathPoint(
  baked: BakedTrack,
  ribbon: number,
  s: number,
  ahead: number,
  branch: number,
  out: PathPoint,
): PathPoint {
  const main = baked.ribbons[0]!;
  if (ribbon === 0) {
    const b = branch > 0 ? baked.ribbons[branch] : undefined;
    if (b) {
      const toEntry = signedDistance(s, b.entryS, main.length);
      if (toEntry >= -ENTRY_ZONE && ahead >= toEntry) {
        const sb = ahead - toEntry;
        if (sb <= b.length) {
          out.ribbon = b.index;
          out.s = Math.max(0, sb);
        } else {
          out.ribbon = 0;
          out.s = wrap(b.exitS + sb - b.length, main.length);
        }
        return out;
      }
    }
    out.ribbon = 0;
    out.s = wrap(s + ahead, main.length);
    return out;
  }
  const b = baked.ribbons[ribbon]!;
  const sb = s + ahead;
  if (sb <= b.length) {
    out.ribbon = ribbon;
    out.s = Math.max(0, sb);
  } else {
    out.ribbon = 0;
    out.s = wrap(b.exitS + sb - b.length, main.length);
  }
  return out;
}

/**
 * Distance along the route from (ribbon, s) to a place (toRibbon, toS): negative just after
 * passing it, Infinity when the route does not go there.
 */
export function distanceAhead(
  baked: BakedTrack,
  ribbon: number,
  s: number,
  branch: number,
  toRibbon: number,
  toS: number,
): number {
  const main = baked.ribbons[0]!;
  const L = main.length;
  if (ribbon === 0) {
    const b = branch > 0 ? baked.ribbons[branch] : undefined;
    const toEntry = b ? signedDistance(s, b.entryS, L) : 0;
    const taking = b !== undefined && toEntry >= -ENTRY_ZONE;
    if (toRibbon === 0) {
      const delta = signedDistance(s, toS, L);
      // Things on the stretch of main road that the shortcut skips are not on this driver's route.
      if (
        taking &&
        b &&
        delta > toEntry + 15 &&
        forwardDistance(b.entryS, toS, L) < forwardDistance(b.entryS, b.exitS, L)
      )
        return Infinity;
      return delta;
    }
    if (taking && b && toRibbon === b.index) return toEntry + toS;
    return Infinity;
  }
  const b = baked.ribbons[ribbon]!;
  if (toRibbon === ribbon) return toS - s;
  if (toRibbon === 0) {
    const after = forwardDistance(b.exitS, toS, L);
    return after < L / 2 ? b.length - s + after : Infinity;
  }
  return Infinity;
}
