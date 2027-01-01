import { describe, expect, it } from 'vitest';
import { CPU_LEVELS } from '@/core/types';
import { runRace } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';

/**
 * Halo Station in a pack: the airlock (s 135-140), the three patrol drones (s 1020, 1080, 1160)
 * and the maintenance tube with its door. Eight races at each level, items and hazards on.
 *
 * What it was before the drivers were taught these places (Easy / Normal / Hard, eight races):
 *
 *   stops of more than 2 s      8 / 2 / 13, all at the airlock, the longest 4.5 / 3.9 / 11.8 s
 *   hazard touches a kart-lap   0.27 / 0.23 / 0.28
 *
 * A pack used to reach the airlock at walking pace, because the kart ahead counted for more than
 * the gate; a driver who had picked the half that was about to shut stayed with it; and a mine
 * just before the gate pulled the driver back into the shut half. At the drones a driver changed
 * its mind about the side on the last metres, or timed its pass for the speed it had out of the
 * hairpin and not for the speed it would arrive with.
 */
describe('a pack on Halo Station', () => {
  const track = buildTrack(TRACK_DEFS.orbital);
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const kartLaps = seeds.length * 8 * 3;
  // (measured: 0.07 / 0.12 / 0.08 for the whole lap. The aim for Normal is under 0.1 as well; its
  // strung-out field brings more lapping traffic to the drones, and it is not there yet.)
  const touchLimit = { easy: 0.2, normal: 0.15, hard: 0.1 };

  it.each(CPU_LEVELS)(
    '%s: everybody finishes, nobody waits at a gate, the drones are left alone',
    (cpu) => {
      let touches = 0;
      let tube = 0;
      for (const seed of seeds) {
        const r = runRace(track, { cpu, seed });
        const where = `${cpu}, seed ${seed}`;
        expect(r.finished, `${where}: finishers`).toBe(8);
        // No stop of 2 s anywhere, so none at the airlock or at the tube door either.
        expect(r.longStops, `${where}: stops over 2 s at ${JSON.stringify(r.stopPlaces)}`).toBe(0);
        expect(r.longestStop, `${where}: longest stop`).toBeLessThan(2);
        // Nobody touches the tube door or gets stuck in the tube.
        expect(
          r.hazardPlaces.filter((p) => p.ribbon === 1),
          where,
        ).toEqual([]);
        touches += r.hazardTouches;
        tube += r.branchEntries[1]!;
      }
      expect(touches / kartLaps, `${cpu}: hazard touches a kart-lap`).toBeLessThan(touchLimit[cpu]);
      // The tube pays only with a boost in hand and its door open on arrival: a few drivers a
      // meeting on Hard and Normal at most, and never on Easy.
      if (cpu === 'easy') expect(tube).toBe(0);
      else expect(tube).toBeLessThan(seeds.length * 3);
    },
    120_000,
  );
});
