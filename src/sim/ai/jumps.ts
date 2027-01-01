import { SURF_GAP, type TrackRuntime } from '@/core/track';
import { AI } from '../tuning-ai';

const cache = new WeakMap<TrackRuntime, Uint8Array[]>();

/** Per ribbon sample: 1 where a hole in the road starts within AI.jumpRunUp metres ahead. */
function bake(track: TrackRuntime): Uint8Array[] {
  return track.ribbons.map((rt) => {
    const out = new Uint8Array(rt.n);
    const reach = Math.ceil(AI.jumpRunUp / rt.step);
    for (let i = 0; i < rt.n; i++) {
      if ((rt.surface[i]! & SURF_GAP) === 0) continue;
      for (let back = 1; back <= reach; back++) {
        const j = rt.closed ? (((i - back) % rt.n) + rt.n) % rt.n : i - back;
        if (j < 0) break;
        if ((rt.surface[j]! & SURF_GAP) === 0) out[j] = 1;
      }
    }
    return out;
  });
}

/**
 * True on the run-up to a jump. Speed is what carries a kart across the hole, so here a driver
 * does not lift for the kart in front or to tidy up its spacing.
 */
export function onRunUp(track: TrackRuntime, ribbon: number, s: number): boolean {
  let baked = cache.get(track);
  if (!baked) {
    baked = bake(track);
    cache.set(track, baked);
  }
  const rt = track.ribbons[ribbon]!;
  const i = Math.min(rt.n - 1, Math.max(0, Math.round(s / rt.step) % rt.n));
  return baked[ribbon]![i] === 1;
}
