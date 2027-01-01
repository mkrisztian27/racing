import { describe, expect, it } from 'vitest';
import type { KartSetup, RaceSetup, SimEvent } from '@/core/sim';
import { PILOT_IDS } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import { createWorld } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

function makeSetup(karts = 8, laps = 1): RaceSetup {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++) {
    list.push({ id: i, seat: i, name: `K${i}`, pilot: PILOT_IDS[i % PILOT_IDS.length]!, human: i === 0, entrant: i === 0 ? 'p0' : `cpu:${i}`, upgrades: [] });
  }
  return { raceId: 1, trackId: 'megacity', laps, speed: 'race', cpu: 'normal', seed: 7, karts: list };
}

describe('World', () => {
  it('counts down 3-2-1-GO and holds the karts until GO', () => {
    const world = createWorld(makeSetup(), track);
    const start = world.karts.map((k) => ({ ...k.pos }));
    const seen: number[] = [];
    for (let i = 0; i < COUNTDOWN * TICK_RATE; i++) {
      world.step();
      for (const ev of world.drainEvents()) if (ev.type === 'countdown') seen.push(ev.n);
    }
    expect(seen).toEqual([3, 2, 1]);
    expect(world.time).toBeCloseTo(0, 6);
    world.karts.forEach((k, i) => {
      expect(Math.hypot(k.pos.x - start[i]!.x, k.pos.y - start[i]!.y, k.pos.z - start[i]!.z)).toBeLessThan(0.5);
    });
    world.step();
    expect(world.drainEvents().some((ev) => ev.type === 'countdown' && ev.n === 0)).toBe(true);
    expect(world.phase).toBe('racing');
  });

  it('runs a whole race with computer drivers and produces results', () => {
    const world = createWorld(makeSetup(8, 1), track);
    const events: SimEvent[] = [];
    let guard = 0;
    while (!world.isOver() && guard++ < TICK_RATE * 240) {
      world.step();
      events.push(...world.drainEvents());
    }
    expect(world.isOver()).toBe(true);
    const results = world.results();
    expect(results).toHaveLength(8);
    expect(results.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(results[0]!.finished).toBe(true);
    expect(results[0]!.time).toBeGreaterThan(5);
    expect(events.some((e) => e.type === 'finish')).toBe(true);
    expect(events.filter((e) => e.type === 'raceOver')).toHaveLength(1);
    for (const k of world.karts) {
      expect(Number.isFinite(k.pos.x + k.pos.y + k.pos.z)).toBe(true);
    }
  });

  it('is deterministic for a given seed', () => {
    const run = (): number[] => {
      const world = createWorld(makeSetup(6, 1), track);
      for (let i = 0; i < TICK_RATE * 20; i++) world.step();
      return world.karts.flatMap((k) => [k.pos.x, k.pos.y, k.pos.z, k.progress]);
    };
    expect(run()).toEqual(run());
  });

  it('drives a local kart from its input and leaves remote karts alone', () => {
    const world = createWorld(makeSetup(3, 1), track);
    world.setControl(0, 'local');
    world.setControl(1, 'remote');
    const remoteStart = { ...world.karts[1]!.pos };
    world.setInput(0, { steer: 0, throttle: 1, brake: 0, drift: false, item: false, lookBack: false });
    for (let i = 0; i < (COUNTDOWN + 3) * TICK_RATE; i++) world.step();
    expect(world.karts[0]!.progress).toBeGreaterThan(world.karts[1]!.progress);
    expect(world.karts[0]!.speed).toBeGreaterThan(5);
    expect(world.karts[1]!.pos).toEqual(remoteStart);
  });

  it('round-trips a kart through its network state', () => {
    const a = createWorld(makeSetup(2, 1), track);
    const b = createWorld(makeSetup(2, 1), track);
    b.setControl(0, 'remote');
    for (let i = 0; i < (COUNTDOWN + 4) * TICK_RATE; i++) a.step();
    const state = a.getNetState(0, {
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      fwd: { x: 0, y: 0, z: 1 },
      steer: 0,
      yawRate: 0,
      progress: 0,
      flags: 0,
      driftTier: 0,
      item: 0,
      lap: 1,
      ribbon: 0,
    });
    b.applyRemoteKart(0, state);
    expect(b.karts[0]!.pos.x).toBeCloseTo(a.karts[0]!.pos.x, 4);
    expect(b.karts[0]!.at.s).toBeCloseTo(a.karts[0]!.at.s, 0);
    expect(b.karts[0]!.progress).toBeCloseTo(a.karts[0]!.progress, 4);
  });
});
