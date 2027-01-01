import { describe, expect, it } from 'vitest';
import type { KartSetup, RaceSetup } from '@/core/sim';
import { PILOT_IDS } from '@/core/types';
import {
  FAR_BEHIND_SECONDS,
  interpolationAlpha,
  MAX_CATCH_UP_STEPS,
  MAX_STEPS_PER_FRAME,
  planSteps,
  raceTimeAt,
} from '@/game/stepper';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, DT } from '@/sim/tuning';
import { createWorld } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

describe('race clock', () => {
  it('is negative before GO and counts seconds after it', () => {
    expect(raceTimeAt(1000, 4000)).toBe(-3);
    expect(raceTimeAt(4000, 4000)).toBe(0);
    expect(raceTimeAt(5500, 4000)).toBe(1.5);
  });
});

describe('planSteps', () => {
  it('runs nothing while the world is ahead of or level with the clock', () => {
    expect(planSteps(-5, -3, false)).toEqual({ steps: 0, draw: true });
    expect(planSteps(-3, -3, false)).toEqual({ steps: 0, draw: true });
    expect(planSteps(-Infinity, -3, false)).toEqual({ steps: 0, draw: true });
  });

  it('runs one tick per sixtieth of a second', () => {
    expect(planSteps(DT, 0, false)).toEqual({ steps: 1, draw: true });
    expect(planSteps(DT * 0.9, 0, false)).toEqual({ steps: 0, draw: true });
    expect(planSteps(DT * 2.5, 0, false)).toEqual({ steps: 2, draw: true });
  });

  it('caps an ordinary slow frame', () => {
    expect(planSteps(DT * 12, 0, false)).toEqual({ steps: MAX_STEPS_PER_FRAME, draw: true });
  });

  it('catches up without drawing when far behind', () => {
    const plan = planSteps(FAR_BEHIND_SECONDS + 1, 0, false);
    expect(plan.draw).toBe(false);
    expect(plan.steps).toBe(Math.floor((FAR_BEHIND_SECONDS + 1) / DT + 1e-6));
    expect(planSteps(3600, 0, false)).toEqual({ steps: MAX_CATCH_UP_STEPS, draw: false });
  });

  it('lifts the cap and never draws while the page is hidden', () => {
    expect(planSteps(DT * 12, 0, true)).toEqual({ steps: 12, draw: false });
    expect(planSteps(0, 0, true)).toEqual({ steps: 0, draw: false });
  });
});

describe('interpolationAlpha', () => {
  it('is the fraction of a tick the clock is ahead of the world', () => {
    expect(interpolationAlpha(0, 0)).toBe(0);
    expect(interpolationAlpha(DT / 2, 0)).toBeCloseTo(0.5, 6);
    expect(interpolationAlpha(-1, 0)).toBe(0);
    expect(interpolationAlpha(1, 0)).toBeLessThan(1);
    expect(interpolationAlpha(-Infinity, 0)).toBe(0);
  });
});

describe('keeping a world on the clock', () => {
  const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));
  const karts: KartSetup[] = [0, 1].map((i) => ({ id: i, seat: i, name: `K${i}`, pilot: PILOT_IDS[i]!, human: i === 0, entrant: `e${i}`, upgrades: [] }));
  const setup: RaceSetup = { raceId: 1, trackId: 'megacity', laps: 1, speed: 'race', cpu: 'normal', seed: 1, karts };

  function follow(world: ReturnType<typeof createWorld>, clock: number, hidden: boolean): number {
    const plan = planSteps(clock, world.time, hidden);
    for (let i = 0; i < plan.steps; i++) world.step();
    return plan.steps;
  }

  it('stays within one tick of the clock at any frame rate the cap allows', () => {
    for (const fps of [144, 60, 30, 13]) {
      const world = createWorld(setup, track);
      for (let clock = -COUNTDOWN - 1; clock < 4; clock += 1 / fps) {
        follow(world, clock, false);
        if (clock > -COUNTDOWN) {
          expect(clock - world.time).toBeGreaterThanOrEqual(-1e-6);
          expect(clock - world.time).toBeLessThan(DT + 1e-6);
        }
      }
    }
  });

  it('does not start the countdown before the clock reaches it', () => {
    const world = createWorld(setup, track);
    expect(follow(world, -COUNTDOWN - 0.5, false)).toBe(0);
    expect(world.tick).toBe(0);
  });

  it('works off a long gap in bursts and ends up level again', () => {
    const world = createWorld(setup, track);
    const clock = 25; // the page was hidden for most of a minute
    let frames = 0;
    while (clock - world.time >= DT && frames < 20) {
      expect(planSteps(clock, world.time, false).draw).toBe(clock - world.time <= FAR_BEHIND_SECONDS);
      follow(world, clock, false);
      frames++;
    }
    expect(clock - world.time).toBeLessThan(DT);
    expect(frames).toBeGreaterThan(1);
    expect(frames).toBeLessThan(20);
  });
});
