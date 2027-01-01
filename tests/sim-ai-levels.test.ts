import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import type { KartState } from '@/core/sim';
import type { CpuLevel, TrackId } from '@/core/types';
import { rubberBand } from '@/sim/ai/awareness';
import { ownPace, raceLevel } from '@/sim/ai/level';
import { raceSetup, runRace } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN } from '@/sim/tuning';
import { CPU, CPU_RUBBER_BAND, CPU_TRACK, RUBBER_BAND } from '@/sim/tuning-ai';
import { createWorld } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { expectFairLevels } from './helpers/levels';
import { competent } from './helpers/standins';

const tracks = Object.values(TRACK_DEFS).map((def) => buildTrack(def));

// The same targets for Halo Station and Glowmoss Canyon are in sim-ai-levels-orbital.test.ts and
// sim-ai-levels-alien.test.ts (a file each, so the three run side by side).
describe('how hard each level is for a person on Neon Heights (stand-in drivers, rubber band on)', () => {
  it('Easy, Normal and Hard meet their targets', () => {
    expectFairLevels('megacity');
  }, 300_000);
});

describe('the pace of a field', () => {
  it('is set per track and level, and spread over the grid the same way in every race', () => {
    for (const id of Object.keys(TRACK_DEFS) as TrackId[]) {
      const speeds = {} as Record<CpuLevel, number[]>;
      for (const cpu of ['easy', 'normal', 'hard'] as const) {
        const track = tracks.find((t) => t.def.id === id)!;
        const world = createWorld(raceSetup(track, { cpu, seed: 1 }), track);
        const level = raceLevel(world);
        expect(level.speed).toBeCloseTo(CPU[cpu].speed * CPU_TRACK[id][cpu].speed, 9);
        expect(level.corner).toBeCloseTo(CPU[cpu].corner * CPU_TRACK[id][cpu].corner, 9);
        const own = world.karts.map((k) => ownPace(level, k.id));
        // One driver on the level's pace or just under, the quickest `spread` above it, the slowest
        // `tail` below; no two alike.
        expect(Math.max(...own)).toBeCloseTo(1 + level.spread, 9);
        expect(Math.min(...own)).toBeCloseTo(1 - level.tail, 9);
        expect(new Set(own.map((p) => p.toFixed(6))).size).toBe(8);
        speeds[cpu] = own.map((p) => p * level.speed).sort((a, b) => a - b);
      }
      // The levels stay apart where a player sees it. Easy's quickest driver is slower than the
      // middle of a Normal field and than anybody on Hard. A Normal field is strung out, with its
      // leaders near Hard's pace on the straights; a Hard field is tight, all of it is quicker
      // than the back half of a Normal one, and it takes its corners harder.
      expect(speeds.easy[7]!, id).toBeLessThan(speeds.normal[4]!);
      expect(speeds.easy[7]!, id).toBeLessThan(speeds.hard[0]!);
      expect(speeds.hard[0]!, id).toBeGreaterThan(speeds.normal[1]! * 1.01);
      expect(speeds.hard[7]! - speeds.hard[0]!, id).toBeLessThan(speeds.normal[7]! - speeds.normal[0]!);
      const corner = (cpu: CpuLevel): number => CPU[cpu].corner * CPU_TRACK[id][cpu].corner;
      expect(corner('hard'), id).toBeGreaterThan(corner('normal') * 1.01);
      expect(corner('normal'), id).toBeGreaterThan(corner('easy') * 1.05);
      // Nobody is asked for much more than its kart has (it cannot go faster than that anyway).
      expect(speeds.hard[7]!, id).toBeLessThanOrEqual(1.04);
      expect(speeds.normal[7]!, id).toBeLessThanOrEqual(1.04);
    }
  });
});

describe('rubber band', () => {
  it('helps a driver far behind the player, but never past the top speed of its kart', () => {
    for (const track of tracks) {
      // The driver is held on the grid for 12 s, so it chases from far enough back for the
      // whole band; on its own there is no bump or tow to push it past its top speed.
      let band = 0;
      const r = runRace(track, {
        cpu: 'hard',
        seed: 4,
        karts: 2,
        laps: 2,
        humans: { 0: competent },
        untilHumansFinish: true,
        each: (world) => {
          const k = world.karts[1]!;
          if (world.time < COUNTDOWN + 12) {
            world.setControl(1, 'local');
            world.setInput(1, neutralInput());
          } else if (k.control !== 'ai') {
            world.setControl(1, 'ai');
          }
          band = Math.max(band, rubberBand(world, k));
        },
      });
      expect(band).toBeCloseTo(CPU_RUBBER_BAND, 5);
      expect(r.topSpeedShare).toBeGreaterThan(0.9);
      expect(r.topSpeedShare).toBeLessThanOrEqual(1.005);
    }
  }, 60_000);

  it('slows the drivers ahead of everybody and helps those behind everybody, and leaves the rest alone', () => {
    // It used to be measured from the average of the people in the race: with a quick and a slow
    // friend, the drivers between the two were slowed for the one and pushed past the other.
    const track = tracks[0]!;
    const setup = raceSetup(track, { cpu: 'normal', seed: 1, humans: { 0: competent, 1: competent } });
    const world = createWorld(setup, track);
    world.time = RUBBER_BAND.delay + 1;
    const [quick, slow, driver] = world.karts as [KartState, KartState, KartState];
    quick.progress = 1000;
    slow.progress = 600;
    const at = (progress: number): number => {
      driver.progress = progress;
      return rubberBand(world, driver);
    };
    expect(at(1000 + RUBBER_BAND.far + 10)).toBeCloseTo(-CPU_RUBBER_BAND, 9);
    expect(at(1000 + RUBBER_BAND.near / 2)).toBe(0);
    expect(at(800)).toBe(0);
    expect(at(600 - RUBBER_BAND.near / 2)).toBe(0);
    expect(at(600 - RUBBER_BAND.far - 10)).toBeCloseTo(CPU_RUBBER_BAND, 9);
    // Half way out it is half strength.
    expect(at(1000 + (RUBBER_BAND.near + RUBBER_BAND.far) / 2)).toBeCloseTo(-CPU_RUBBER_BAND / 2, 9);
    // A person who has finished no longer counts.
    slow.finished = true;
    expect(at(600 - RUBBER_BAND.far - 10)).toBeCloseTo(CPU_RUBBER_BAND, 9);
    expect(at(800)).toBeCloseTo(CPU_RUBBER_BAND, 9);
    // Off for the first seconds of a race, while the grid sorts itself out.
    world.time = RUBBER_BAND.delay - 1;
    expect(at(0)).toBe(0);
  });
});
