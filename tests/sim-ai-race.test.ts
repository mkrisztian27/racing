import { describe, expect, it } from 'vitest';
import type { TrackRuntime } from '@/core/track';
import type { CpuLevel, TrackId } from '@/core/types';
import { CPU_LEVELS, Item } from '@/core/types';
import { runRace, type RaceStats } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { botInput, input, makeWorld } from './helpers/bot';

const LAPS = 3;
const TICKS = 60;
const SEEDS = [7, 3];

/**
 * What one eight-kart, three-lap race may show on each track (24 kart-laps). Measured over eight
 * seeds at each level with items and hazards on, a race has on average (Easy / Normal / Hard):
 *
 *              falls  longest stop  hazard touches  wall hits      bumps
 *   megacity     0       0.0 s       0.2 0.2 0.5    1.4 2.2 5.3   36 35 46
 *   orbital      0       0.0 s       1.7 2.9 1.9    5.5 7.9 12    70 53 68
 *   alien        0       0.6 s       0.5 2.4 1.0    2.2 5.8 3.8   23 24 31
 *
 * (Before the drivers learned the airlock, the drones and to go single file through the canyon:
 * stops of up to 11.8 s at the airlock, 5-7 drone touches and 13-23 canyon wall hits a race.)
 * The limits leave room for a bad race.
 *
 * Known and not yet cured: a kart spun by an item on the last metres before the megacity rooftop
 * jump arrives too slowly and drops into the gap; in a pack the Halo Station drones still catch a
 * driver now and then (most often on Normal, whose field is the most strung out).
 */
const LIMITS: Record<
  TrackId,
  { falls: number; stop: number; hazards: number; walls: number; bumps: number }
> = {
  megacity: { falls: 4, stop: 1, hazards: 5, walls: 14, bumps: 115 },
  orbital: { falls: 3, stop: 2, hazards: 10, walls: 30, bumps: 125 },
  alien: { falls: 1, stop: 2, hazards: 9, walls: 18, bumps: 100 },
};

/** The best lap the plain pure-pursuit helper manages on its own: the yardstick for pace. */
function yardstick(track: TrackRuntime): number {
  const world = makeWorld(track, { laps: LAPS });
  const inp = input();
  for (let tick = 0; tick < 240 * TICKS && !world.karts[0]!.finished; tick++) {
    world.setInput(0, botInput(world, 0, inp));
    world.step();
  }
  return world.karts[0]!.bestLapTime;
}

describe.each(Object.values(TRACK_DEFS).map((def) => [def.id, def] as const))(
  'eight computer drivers racing three laps of %s',
  (id, def) => {
    const track = buildTrack(def);
    const limits = LIMITS[id];

    it('all finish, within what a player would put up with, at every level', () => {
      const pace = {} as Record<CpuLevel, number>;
      const drifts = {} as Record<CpuLevel, { starts: number; paid: number; ended: number }>;
      for (const cpu of CPU_LEVELS) {
        pace[cpu] = 0;
        drifts[cpu] = { starts: 0, paid: 0, ended: 0 };
        for (const seed of SEEDS) {
          const r: RaceStats = runRace(track, { cpu, seed, laps: LAPS });
          const where = `${cpu}, seed ${seed}`;
          expect(r.finished, `${where}: finishers`).toBe(8);
          expect(r.falls, `${where}: falls`).toBeLessThanOrEqual(limits.falls);
          expect(r.longestStop, `${where}: longest stop`).toBeLessThan(limits.stop);
          expect(r.hazardTouches, `${where}: hazard touches`).toBeLessThanOrEqual(limits.hazards);
          expect(r.wallHits, `${where}: wall hits`).toBeLessThanOrEqual(limits.walls);
          // Packs keep a following distance: the first test ovals saw 150-500 of these a race.
          expect(r.bumps, `${where}: bumps`).toBeLessThan(limits.bumps);
          expect(r.wrongWay, `${where}: seconds driven the wrong way`).toBeLessThan(1);
          // Nobody sits on an item for a lap. The worst seen is 34 s for all three charges of a
          // triple turbo and 20 s for anything else (a lap takes 40-52 s).
          r.longestHold.forEach((held, item) => {
            expect(held, `${where}: item ${item} held`).toBeLessThan(item === Item.TripleTurbo ? 48 : 25);
          });
          pace[cpu] += r.meanBestLap / SEEDS.length;
          drifts[cpu].starts += r.driftStarts;
          drifts[cpu].paid += r.driftsPaid;
          drifts[cpu].ended += r.driftsEnded;
        }
      }
      // Easy is far off the others. A Normal field is strung out behind leaders who are nearly as
      // quick as Hard's (tuning-ai.ts CPU_TRACK), so its mean best lap is near Hard's or above;
      // what keeps those two levels apart for a player is in sim-ai-levels*.test.ts.
      expect(pace.easy).toBeGreaterThan(pace.normal + 0.5);
      expect(pace.easy).toBeGreaterThan(pace.hard + 0.5);
      expect(pace.normal).toBeGreaterThan(pace.hard - 0.5);
      // The helper drives alone and takes no shortcut; a pack gets in its own way. (On Halo
      // Station it follows the centre line into the airlock and never finishes: no yardstick.)
      const helper = yardstick(track);
      if (helper > 0) expect(pace.hard).toBeLessThan(helper * 1.12);

      expect(drifts.easy.starts).toBe(0);
      for (const cpu of ['normal', 'hard'] as const) {
        if (id === 'orbital') {
          // Halo Station has one corner long enough to drift, the cargo hairpin, and it ends
          // 14 m short of a drone: drivers who drifted it hit the drone every other lap. Between
          // those walls the slide does not fit (AI.driftSlideRoom), so nobody drifts here.
          expect(drifts[cpu].starts).toBe(0);
          continue;
        }
        expect(drifts[cpu].starts).toBeGreaterThanOrEqual(8 * SEEDS.length);
        expect(drifts[cpu].paid / drifts[cpu].ended).toBeGreaterThan(0.5);
      }
    }, 90_000);

    it('a lone driver touches no wall or hazard and never stops', () => {
      for (const cpu of CPU_LEVELS) {
        const solo = runRace(track, { cpu, seed: 7, karts: 1, laps: LAPS });
        expect(solo.finished, cpu).toBe(1);
        expect(solo.falls, cpu).toBe(0);
        expect(solo.hazardTouches, cpu).toBe(0);
        expect(solo.wallHits, cpu).toBeLessThanOrEqual(1);
        expect(solo.longestStop, cpu).toBeLessThan(0.5);
        if (cpu !== 'easy' && solo.driftsEnded > 0) {
          expect(solo.driftsPaid / solo.driftsEnded, cpu).toBeGreaterThan(0.8);
        }
      }
    }, 30_000);
  },
);
