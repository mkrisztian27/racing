import { describe, expect, it } from 'vitest';
import type { CpuLevel } from '@/core/types';
import { CPU_LEVELS } from '@/core/types';
import { runRace } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';

/**
 * Glowmoss Canyon in a pack. The canyon, the bridge and the hairpins are too narrow for two karts
 * side by side with room to spare, and drivers who pulled out to pass there put one of the two in
 * the wall: 0.53 / 0.70 / 0.94 wall hits a kart-lap (Easy / Normal / Hard, eight races), most of
 * them at s 320, 420, 520 and 1140-1160. They go single file there now (AI.singleFile), passing
 * only a kart that is well off their own pace: 0.09 / 0.24 / 0.16.
 */
describe('a pack on Glowmoss Canyon', () => {
  const track = buildTrack(TRACK_DEFS.alien);
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const kartLaps = seeds.length * 8 * 3;
  const walls = {} as Record<CpuLevel, number>;
  // Half of what it was, each.
  const wallLimit = { easy: 0.26, normal: 0.35, hard: 0.47 };

  it.each(CPU_LEVELS)(
    '%s: everybody finishes and the walls are left alone',
    (cpu) => {
      let hits = 0;
      for (const seed of seeds) {
        const r = runRace(track, { cpu, seed });
        const where = `${cpu}, seed ${seed}`;
        expect(r.finished, `${where}: finishers`).toBe(8);
        expect(r.falls, `${where}: falls`).toBeLessThanOrEqual(1);
        expect(r.longestStop, `${where}: longest stop`).toBeLessThan(2.5);
        hits += r.wallHits;
      }
      walls[cpu] = hits / kartLaps;
      expect(walls[cpu], `${cpu}: wall hits a kart-lap`).toBeLessThan(wallLimit[cpu]);
    },
    120_000,
  );

  it('Hard is tidier than Normal', () => {
    expect(walls.hard).toBeLessThan(walls.normal);
  });
});
