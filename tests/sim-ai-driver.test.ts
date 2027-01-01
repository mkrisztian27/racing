import { describe, expect, it } from 'vitest';
import { copy, scale } from '@/core/math';
import type { KartSetup, KartState, RaceSetup } from '@/core/sim';
import { makeFrame, type TrackDef, type TrackRuntime } from '@/core/track';
import { CPU_LEVELS, PILOT_IDS, type CpuLevel } from '@/core/types';
import { aiInput } from '@/sim/ai';
import { bakedTrack } from '@/sim/ai/line';
import { aiMemory } from '@/sim/ai/memory';
import { speedProfiles } from '@/sim/ai/profile';
import { distanceAhead, pathPoint } from '@/sim/ai/route';
import { shortcuts } from '@/sim/ai/shortcut';
import { buildTrack } from '@/sim/track/build';
import { BOOST, COUNTDOWN, DT, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import { AI } from '@/sim/tuning-ai';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const frame = makeFrame();
const oval = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

/** A flat oval with a chord that cuts the first turn, as a shortcut fixture. */
function ovalWithShortcut(): TrackDef {
  const def = makeOvalDef('megacity', 'Cut', 'megacity', { straight: 200, radius: 45, bank: 0, rise: 0 });
  return {
    ...def,
    main: { points: def.main.points },
    features: [{ type: 'itemRow', at: 0.5 }],
    branches: [
      {
        id: 'cut',
        from: { tag: 'turn1in', m: -45 },
        to: { tag: 'turn1out', m: 45 },
        points: [
          { p: [0, 0, -55], w: 5 },
          { p: [0, 0, -70] },
          { p: [12, 0, -100] },
          { p: [45, 0, -118] },
          { p: [78, 0, -100] },
          { p: [90, 0, -70] },
          { p: [90, 0, -55] },
        ],
      },
    ],
  };
}

function makeWorld(track: TrackRuntime, cpu: CpuLevel, seed = 7, karts = 8, laps = 3): World {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++)
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i % 8]!,
      human: false,
      entrant: `cpu:${i}`,
      upgrades: [],
    });
  const setup: RaceSetup = { raceId: 1, trackId: 'megacity', laps, speed: 'race', cpu, seed, karts: list };
  return createWorld(setup, track);
}

function place(world: World, k: KartState, ribbon: number, s: number, d: number, speed: number): void {
  const f = world.track.frameAt(ribbon, s, frame);
  world.track.toWorld(ribbon, s, d, 0, k.pos);
  copy(k.prevPos, k.pos);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  scale(k.vel, f.t, speed);
  k.at.ribbon = ribbon;
  k.at.s = s;
  k.at.d = d;
  k.at.h = 0;
  k.speed = speed;
  k.grounded = true;
}

/** Runs the driver alone (no physics): the kart stays where the test put it. */
function think(world: World, k: KartState, seconds: number, each?: () => void): void {
  for (let i = 0; i < seconds * TICK_RATE; i++) {
    aiInput(world, k, k.input);
    world.tick++;
    world.time += DT;
    each?.();
  }
}

function inputTrace(cpu: CpuLevel, seed: number, ticks: number): number[] {
  const world = makeWorld(oval, cpu, seed);
  const trace: number[] = [];
  for (let i = 0; i < ticks; i++) {
    world.step();
    for (const k of world.karts)
      trace.push(k.input.steer, k.input.throttle, k.input.brake, k.input.drift ? 1 : 0, k.pos.x, k.pos.z);
  }
  return trace;
}

describe('computer drivers', () => {
  it('are deterministic for a seed and differ between seeds', () => {
    const a = inputTrace('normal', 42, 1500);
    const b = inputTrace('normal', 42, 1500);
    const c = inputTrace('normal', 43, 1500);
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
    expect(a.every(Number.isFinite)).toBe(true);
  });

  it('keep their memory under the ai key of the kart scratch space', () => {
    const world = makeWorld(oval, 'normal');
    for (let i = 0; i < 10; i++) world.step();
    for (const k of world.karts) {
      expect(world.scratch[k.id]!.ai).toBe(aiMemory(world, k));
      expect(world.scratch[k.id]!.ai).toBeDefined();
    }
  });

  it('only ever produce legal inputs', () => {
    for (const cpu of CPU_LEVELS) {
      const world = makeWorld(oval, cpu, 3);
      for (let i = 0; i < 40 * TICK_RATE; i++) {
        world.step();
        for (const k of world.karts) {
          expect(Math.abs(k.input.steer)).toBeLessThanOrEqual(1);
          expect(k.input.throttle).toBeGreaterThanOrEqual(0);
          expect(k.input.throttle).toBeLessThanOrEqual(1);
          expect(k.input.brake).toBeGreaterThanOrEqual(0);
          expect(k.input.brake).toBeLessThanOrEqual(1);
          if (cpu === 'easy') expect(k.input.drift).toBe(false);
        }
      }
    }
  });

  it('wait on the grid, then press the accelerator inside the start-boost window on Hard and never too early', () => {
    for (const cpu of CPU_LEVELS) {
      for (const seed of [1, 2, 3]) {
        const world = makeWorld(oval, cpu, seed);
        const first: number[] = world.karts.map(() => NaN);
        for (let i = 0; i < (COUNTDOWN + 1) * TICK_RATE; i++) {
          world.step();
          for (const k of world.karts) {
            if (Number.isNaN(first[k.id]!) && k.input.throttle > 0) first[k.id] = world.time - DT;
          }
        }
        for (const t of first) {
          expect(t).toBeGreaterThan(-BOOST.startWindow);
          expect(t).toBeLessThan(0.8);
          if (cpu === 'hard') expect(t).toBeLessThan(0);
        }
      }
    }
    // Slower levels are later off the line on average.
    const mean = (cpu: CpuLevel): number => {
      const world = makeWorld(oval, cpu, 9);
      return (
        world.karts.map((k) => aiMemory(world, k).launchAt).reduce((a, b) => a + b, 0) / world.karts.length
      );
    };
    expect(mean('easy')).toBeGreaterThan(mean('normal'));
    expect(mean('normal')).toBeGreaterThan(mean('hard'));
  });

  it('are ordered by difficulty: easy is slowest, hard is fastest', () => {
    const raceTime = (cpu: CpuLevel): number => {
      const world = makeWorld(oval, cpu, 21, 8, 2);
      let guard = 0;
      while (!world.karts.every((k) => k.finished) && guard++ < 200 * TICK_RATE) world.step();
      expect(world.karts.every((k) => k.finished)).toBe(true);
      return world.karts.reduce((sum, k) => sum + k.finishTime, 0) / world.karts.length;
    };
    const easy = raceTime('easy');
    const normal = raceTime('normal');
    const hard = raceTime('hard');
    expect(easy).toBeGreaterThan(normal * 1.02);
    expect(normal).toBeGreaterThan(hard * 1.01);
  });

  it('steer toward the racing line from either side of it', () => {
    const world = makeWorld(oval, 'hard', 7, 1);
    world.phase = 'racing';
    world.time = 5;
    const k = world.karts[0]!;
    const rb = bakedTrack(oval).ribbons[0]!;
    const s = 100;
    const line = rb.d[Math.round((s + 14) / rb.step)]!;
    place(world, k, 0, s, line + 3, 25);
    aiInput(world, k, k.input);
    expect(k.input.steer).toBeLessThan(-0.05);
    place(world, k, 0, s, line - 3, 25);
    aiInput(world, k, k.input);
    expect(k.input.steer).toBeGreaterThan(0.05);
  });

  it('brake when arriving at a corner faster than the profile allows', () => {
    const def = makeOvalDef('megacity', 'Tight', 'megacity', {
      straight: 200,
      radius: 20,
      halfWidth: 8,
      bank: 0,
      rise: 0,
    });
    const tight = buildTrack({
      ...def,
      main: { points: def.main.points },
      features: [{ type: 'itemRow', at: 0.5 }],
    });
    const world = makeWorld(tight, 'easy', 7, 1);
    world.phase = 'racing';
    world.time = 5;
    const k = world.karts[0]!;
    // 25 m before the first turn at full speed: too fast for a 20 m corner without drifting.
    place(world, k, 0, 175, 0, 29);
    aiInput(world, k, k.input);
    expect(k.input.brake).toBeGreaterThan(0.3);
    expect(k.input.throttle).toBe(0);
    // The same spot at a crawl: accelerate.
    place(world, k, 0, 175, 0, 8);
    aiInput(world, k, k.input);
    expect(k.input.brake).toBe(0);
    expect(k.input.throttle).toBeGreaterThan(0.5);
  });

  it('hold Drift into a tight corner on Normal and Hard and never on Easy', () => {
    const def = makeOvalDef('megacity', 'Tight', 'megacity', {
      straight: 200,
      radius: 24,
      halfWidth: 8,
      bank: 0,
      rise: 0,
    });
    const tight = buildTrack({
      ...def,
      main: { points: def.main.points },
      features: [{ type: 'itemRow', at: 0.5 }],
    });
    const rb = bakedTrack(tight).ribbons[0]!;
    const zones = speedProfiles(tight, TOP_SPEED.race)[0]!.zones;
    let zone = 0;
    while (zones[zone] === 0) zone++;
    for (const cpu of CPU_LEVELS) {
      const world = makeWorld(tight, cpu, 7, 1);
      world.phase = 'racing';
      world.time = 5;
      const k = world.karts[0]!;
      // Just inside the zone, on the line, nose turned into the corner as it would be by then.
      const s = (zone + 2) * rb.step;
      place(world, k, 0, s, rb.d[zone + 2]!, 24);
      aiInput(world, k, k.input);
      if (cpu === 'easy') {
        expect(k.input.drift).toBe(false);
      } else {
        expect(k.input.drift).toBe(true);
        expect(k.input.steer).toBeGreaterThanOrEqual(0.7);
      }
      // On the straight nobody drifts.
      const fresh = makeWorld(tight, cpu, 7, 1);
      fresh.phase = 'racing';
      fresh.time = 5;
      place(fresh, fresh.karts[0]!, 0, 60, rb.d[30]!, 27);
      aiInput(fresh, fresh.karts[0]!, fresh.karts[0]!.input);
      expect(fresh.karts[0]!.input.drift).toBe(false);
    }
  });

  it('back out when pinned, then call the rescue drone if that keeps failing', () => {
    const world = makeWorld(oval, 'normal', 7, 1);
    world.phase = 'racing';
    world.time = 20;
    const k = world.karts[0]!;
    place(world, k, 0, 100, 7, 0);
    let reversing = 0;
    let forward = 0;
    think(world, k, AI.stuckTime + AI.reverseTime + 0.5, () => {
      if (k.input.brake === 1 && k.input.throttle === 0) reversing++;
      else if (k.input.throttle > 0) forward++;
    });
    expect(reversing).toBeGreaterThan(AI.reverseTime * TICK_RATE * 0.8);
    expect(forward).toBeGreaterThan(AI.stuckTime * TICK_RATE * 0.8);
    expect(k.respawnT).toBe(0);
    think(world, k, (AI.stuckTime + AI.reverseTime + 1.2) * (AI.stuckRescueAfter + 1));
    expect(k.respawnT).toBeGreaterThan(0);
  });

  it('do not mistake a spin-out or a stalled start for being stuck', () => {
    const world = makeWorld(oval, 'normal', 7, 1);
    world.phase = 'racing';
    world.time = 20;
    const k = world.karts[0]!;
    place(world, k, 0, 100, 0, 0);
    k.spinT = 10;
    think(world, k, 4, () => expect(k.input.brake).toBe(0));
  });
});

describe('shortcuts', () => {
  const track = buildTrack(ovalWithShortcut());
  const baked = bakedTrack(track);
  const cut = baked.ribbons[1]!;
  const L = track.length;

  it('knows where the shortcut leaves and rejoins the main road', () => {
    expect(track.ribbons).toHaveLength(2);
    expect(cut.entryS).toBeGreaterThan(100);
    expect(cut.entryS).toBeLessThan(200);
    expect(cut.exitS).toBeGreaterThan(cut.entryS + cut.length);
  });

  it('measures the way ahead across the junctions', () => {
    const p = { ribbon: 0, s: 0 };
    const s = cut.entryS - 20;
    expect(pathPoint(baked, 0, s, 10, 1, p)).toEqual({ ribbon: 0, s: s + 10 });
    expect(pathPoint(baked, 0, s, 50, 0, p)).toEqual({ ribbon: 0, s: s + 50 });
    expect(pathPoint(baked, 0, s, 50, 1, p)).toEqual({ ribbon: 1, s: 30 });
    pathPoint(baked, 0, s, 20 + cut.length + 15, 1, p);
    expect(p.ribbon).toBe(0);
    expect(p.s).toBeCloseTo(cut.exitS + 15, 6);
    pathPoint(baked, 1, cut.length - 5, 25, 0, p);
    expect(p.ribbon).toBe(0);
    expect(p.s).toBeCloseTo(cut.exitS + 20, 6);
    expect(distanceAhead(baked, 0, s, 1, 1, 40)).toBeCloseTo(60, 6);
    expect(distanceAhead(baked, 0, s, 0, 1, 40)).toBe(Infinity);
    // Something on the skipped stretch of main road is not on the route of a driver taking the cut.
    expect(distanceAhead(baked, 0, s, 1, 0, cut.entryS + 60)).toBe(Infinity);
    expect(distanceAhead(baked, 0, s, 0, 0, cut.entryS + 60)).toBeCloseTo(80, 6);
    expect(distanceAhead(baked, 1, 10, 0, 0, (cut.exitS + 30) % L)).toBeCloseTo(cut.length - 10 + 30, 6);
  });

  function choice(cpu: CpuLevel, seed: number): number {
    const world = makeWorld(track, cpu, seed, 1);
    world.phase = 'racing';
    world.time = 20;
    const k = world.karts[0]!;
    place(world, k, 0, cut.entryS - 30, 0, 26);
    aiInput(world, k, k.input);
    return aiMemory(world, k).branch;
  }

  it('are never taken on Easy, sometimes on Normal, and on Hard whenever they pay', () => {
    // The cut has no rough ground and no doors: it simply saves time.
    expect(shortcuts(track, TOP_SPEED.race)[0]!.gain).toBeGreaterThan(AI.shortcutMinGain);
    const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
    const taken = (cpu: CpuLevel): number => seeds.filter((seed) => choice(cpu, seed) === 1).length;
    expect(taken('easy')).toBe(0);
    expect(taken('hard')).toBe(seeds.length);
    expect(taken('normal')).toBeGreaterThan(6);
    expect(taken('normal')).toBeLessThan(24);
  });

  it('are steered into when chosen and driven past when not', () => {
    // The cut leaves to the right of the main road here (it runs inside the turn).
    const steerAt = (branch: number): number => {
      const world = makeWorld(track, 'hard', 1, 1);
      world.phase = 'racing';
      world.time = 20;
      const k = world.karts[0]!;
      place(world, k, 0, cut.entryS + 12, 0, 26);
      const mem = aiMemory(world, k);
      mem.decidedFor = 1;
      mem.branch = branch;
      aiInput(world, k, k.input);
      return k.input.steer;
    };
    expect(steerAt(1)).not.toBeCloseTo(steerAt(0), 2);
  });
});
