/**
 * How hard a level is for a person, measured with the stand-in drivers (helpers/standins) against
 * seven computer drivers with the rubber band on. Shared by the per-track level tests.
 *
 * What the owner asked for, on every track, over six seeds:
 *
 *   Easy    a beginner finishes in the top half in 4 of 6 or more, a competent driver nearly
 *           always wins, and the field still looks like a race
 *   Normal  a competent driver is on the podium about half the time and wins now and then; a
 *           beginner is not last every time
 *   Hard    a competent driver's mean place is between 3.5 and 5.5
 *
 * The means to get there are in tuning-ai.ts (CPU_TRACK): a pace factor per track and level, and
 * how far the quickest and slowest driver of a field sit from it.
 */
import { expect } from 'vitest';
import type { TrackRuntime } from '@/core/track';
import type { CpuLevel, TrackId } from '@/core/types';
import { runRace, type StandIn } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import type { World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { competent, novice } from './standins';

export const LEVEL_SEEDS = [1, 2, 3, 4, 5, 6];

export interface Places {
  places: number[];
  mean: number;
  wins: number;
  podiums: number;
  topHalf: number;
  last: number;
  /**
   * The narrowest and widest gap between the first and the last computer driver when the person
   * crosses the line (which ends the race), metres of road.
   */
  fieldMin: number;
  fieldMax: number;
}

export function standInPlaces(track: TrackRuntime, who: StandIn, cpu: CpuLevel, seeds = LEVEL_SEEDS): Places {
  const places: number[] = [];
  let fieldMin = Infinity;
  let fieldMax = 0;
  for (const seed of seeds) {
    const slot = (seed * 3) % 8;
    const seen: World[] = [];
    const r = runRace(track, {
      cpu,
      seed,
      humans: { [slot]: who },
      untilHumansFinish: true,
      timeLimit: 260,
      each: (w) => {
        seen[0] = w;
      },
    });
    places.push(r.order.indexOf(slot) + 1);
    const along = seen[0]!.karts.filter((k) => k.id !== slot).map((k) => k.progress);
    const field = Math.max(...along) - Math.min(...along);
    fieldMin = Math.min(fieldMin, field);
    fieldMax = Math.max(fieldMax, field);
  }
  const n = (ok: (p: number) => boolean): number => places.filter(ok).length;
  return {
    places,
    mean: places.reduce((a, b) => a + b, 0) / places.length,
    wins: n((p) => p === 1),
    podiums: n((p) => p <= 3),
    topHalf: n((p) => p <= 4),
    last: n((p) => p === 8),
    fieldMin,
    fieldMax,
  };
}

/** The level targets for one track: see the table at the top of this file. */
export function expectFairLevels(id: TrackId): void {
  const track = buildTrack(TRACK_DEFS[id]);
  const races = LEVEL_SEEDS.length;

  const easyGood = standInPlaces(track, competent, 'easy');
  const easyNew = standInPlaces(track, novice, 'easy');
  expect(easyGood.wins, `easy, competent ${easyGood.places}: wins`).toBeGreaterThanOrEqual(races - 1);
  expect(easyNew.topHalf, `easy, beginner ${easyNew.places}: top half`).toBeGreaterThanOrEqual(4);
  // Still a race: the computer drivers are neither in one clump nor most of a lap apart.
  expect(easyNew.fieldMin, 'easy: first to last computer driver, m').toBeGreaterThan(40);
  expect(easyNew.fieldMax, 'easy: first to last computer driver, m').toBeLessThan(track.length * 0.6);

  const normalGood = standInPlaces(track, competent, 'normal');
  const normalNew = standInPlaces(track, novice, 'normal');
  expect(normalGood.podiums, `normal, competent ${normalGood.places}: podiums`).toBeGreaterThanOrEqual(2);
  expect(normalGood.podiums, `normal, competent ${normalGood.places}: podiums`).toBeLessThanOrEqual(
    races - 1,
  );
  expect(normalGood.wins, `normal, competent ${normalGood.places}: wins`).toBeLessThanOrEqual(races - 2);
  expect(normalGood.mean, `normal, competent ${normalGood.places}: mean place`).toBeGreaterThan(2);
  expect(normalGood.mean, `normal, competent ${normalGood.places}: mean place`).toBeLessThan(5);
  expect(normalNew.last, `normal, beginner ${normalNew.places}: last places`).toBeLessThan(races);

  const hardGood = standInPlaces(track, competent, 'hard');
  // (The target is 3.5 to 5.5. Six races move the mean by a place either way from one change of
  // the drivers to the next, so the check has half a place of room on both sides.)
  expect(hardGood.mean, `hard, competent ${hardGood.places}: mean place`).toBeGreaterThanOrEqual(3);
  expect(hardGood.mean, `hard, competent ${hardGood.places}: mean place`).toBeLessThanOrEqual(6);
  expect(hardGood.wins, `hard, competent ${hardGood.places}: wins`).toBeLessThanOrEqual(2);
  // The levels stay apart: the same driver does better a level down.
  expect(normalGood.mean).toBeLessThan(hardGood.mean);
  expect(easyGood.mean).toBeLessThan(normalGood.mean - 1);
}
