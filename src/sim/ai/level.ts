/**
 * The level a race is driven at: the profile of its computer-driver level (tuning-ai.ts CPU) as
 * the track changes it (CPU_TRACK). Worked out once per race.
 */
import type { RaceSetup } from '@/core/sim';
import { CPU, CPU_TRACK, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';

export interface RaceLevel extends CpuProfile {
  /** How far the quickest driver of a field sits above the level's pace and the slowest below it. */
  spread: number;
  tail: number;
}

const cache = new WeakMap<RaceSetup, RaceLevel>();

export function raceLevel(world: World): RaceLevel {
  const setup = world.setup;
  let level = cache.get(setup);
  if (!level) {
    const base = CPU[setup.cpu];
    const pace = CPU_TRACK[setup.trackId]?.[setup.cpu];
    level = {
      ...base,
      speed: base.speed * (pace?.speed ?? 1),
      corner: base.corner * (pace?.corner ?? 1),
      mistakes: base.mistakes * (pace?.mistakes ?? 1),
      spread: pace?.spread ?? 0,
      tail: pace?.tail ?? 0,
    };
    cache.set(setup, level);
  }
  return level;
}

/**
 * A driver's own pace within its field, as a factor on the level's speed and corner shares. Its
 * place in the range is fixed by its grid slot, evenly spread over a full grid, so a field is the
 * same mix of quicker and slower drivers in every race. The upper half climbs evenly to the
 * quickest; the lower half falls away faster toward the back, so the last one or two are clearly
 * off the pace (company for a beginner) without slowing the middle of the field.
 */
export function ownPace(level: RaceLevel, kartId: number): number {
  const rank = ((((kartId % 8) * 5 + 3) % 8) / 7) * 2 - 1;
  return rank > 0 ? 1 + rank * level.spread : 1 - rank * rank * level.tail;
}
