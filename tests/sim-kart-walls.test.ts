import { describe, expect, it } from 'vitest';
import { dot } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { DRIFT, TOP_SPEED } from '@/sim/tuning';
import { makeOvalDef } from '@/tracks/placeholder';
import { circuitDef, input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

// The simple test oval these cases were written on: one gate and one pillar on its straights.
const oval = makeOvalDef('megacity', 'Test oval', 'megacity', { straight: 180, radius: 48, halfWidth: 9 });

const top = TOP_SPEED.race;
const track = buildTrack(oval);
const f = makeFrame();

function count(events: SimEvent[], type: SimEvent['type']): number {
  return events.filter((e) => e.type === type).length;
}

describe('drifting along a wall', () => {
  /** Accelerate + full lock into the wall + Drift, letting go whenever `tier` lights. */
  function scrape(
    steer: number,
    tier: number,
  ): { metres: number; speed: number; boosts: number; tierSeen: number } {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: 5, d: 7 * steer, speed: top });
    const events: SimEvent[] = [];
    let tierSeen = 0;
    for (let i = 0; i < seconds(4); i++) {
      const release = k.driftDir !== 0 && k.driftTier >= tier;
      world.setInput(0, input({ throttle: 1, steer, drift: !release }));
      events.push(...run(world, 1));
      tierSeen = Math.max(tierSeen, k.driftTier);
    }
    return { metres: k.at.s - 5, speed: k.speed, boosts: count(events, 'boost'), tierSeen };
  }

  it('charges nothing while the kart is pinned against the wall on the inside of its drift', () => {
    const plain = skipCountdown(makeWorld(track));
    const p = placeKart(plain, 0, { s: 5, d: -7, speed: top });
    plain.setInput(0, input({ throttle: 1 }));
    run(plain, seconds(4));
    const honest = p.at.s - 5;

    for (const steer of [-1, 1]) {
      const chained = scrape(steer, 1);
      expect(chained.boosts).toBe(0);
      expect(chained.speed).toBeLessThanOrEqual(top + 1e-6);
      expect(chained.metres).toBeLessThanOrEqual(honest + 0.5);
      expect(scrape(steer, 9).tierSeen).toBe(0);
    }
  });

  it('keeps the charge a drift earned before it ran onto the inside wall, and pays it out on release', () => {
    const circuit = buildTrack(circuitDef({ radius: 21 }));
    const world = skipCountdown(makeWorld(circuit));
    const k = placeKart(world, 0, { s: circuit.tags.get('c1in')!.s - 12, d: 0, speed: top });
    const events: SimEvent[] = [];
    let onWall = -1;
    let chargeThen = 0;
    for (let i = 0; i < seconds(1.8); i++) {
      world.setInput(0, input({ throttle: 1, steer: 1, drift: i > 2 }));
      events.push(...run(world, 1));
      circuit.frameAt(0, k.at.s, f);
      if (onWall < 0 && k.at.d > f.halfWidth - 1.11) {
        onWall = i;
        chargeThen = k.driftCharge;
      }
    }
    // it came round the corner drifting and has been scraping the inside wall for most of a second
    expect(onWall).toBeGreaterThan(40);
    expect(onWall).toBeLessThan(seconds(1.2));
    expect(k.driftDir).toBe(1);
    expect(chargeThen).toBeGreaterThan(DRIFT.tiers[0]);
    expect(k.driftCharge).toBeLessThan(chargeThen + 0.2);
    world.setInput(0, input({ throttle: 1 }));
    events.push(...run(world, 2));
    expect(count(events, 'boost')).toBe(1);
  });
});

describe('the nose swing along a wall', () => {
  it('turns a kart that is a little past square back to the racing direction, not round to face backwards', () => {
    for (const deg of [88, 95, 100, 110]) {
      const world = skipCountdown(makeWorld(track));
      // right-hand wall, heading `deg` to the right of the track direction, driver steering back left
      const k = placeKart(world, 0, { s: 60, d: 7, angle: (deg * Math.PI) / 180, speed: 25 });
      world.setInput(0, input({ throttle: 1, steer: -1 }));
      run(world, seconds(0.7));
      track.frameAt(k.at.ribbon, k.at.s, f);
      expect(dot(k.fwd, f.t), `${deg}°`).toBeGreaterThan(0.5);
      expect(k.speed, `${deg}°`).toBeGreaterThan(3);
    }
  });

  it('leaves a kart that really is driving the wrong way pointing the way it drives', () => {
    const world = skipCountdown(makeWorld(track));
    // it has been going back up the middle of the track for a while before it drifts into the wall
    const k = placeKart(world, 0, { s: 160, d: 0, angle: Math.PI, speed: 20 });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(3.2));
    placeKart(world, 0, { s: k.at.s, d: 7, angle: (160 * Math.PI) / 180, speed: 25 });
    run(world, seconds(1));
    track.frameAt(k.at.ribbon, k.at.s, f);
    expect(dot(k.fwd, f.t)).toBeLessThan(-0.9);
  });

  it('turns a kart the racing way that has only just been turned round (a spin, a bounce) and noses into a wall', () => {
    const world = skipCountdown(makeWorld(track));
    const k = placeKart(world, 0, { s: 60, d: 7, angle: (160 * Math.PI) / 180, speed: 25 });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(1.5));
    track.frameAt(k.at.ribbon, k.at.s, f);
    expect(dot(k.fwd, f.t)).toBeGreaterThan(0.9);
    expect(k.speed).toBeGreaterThan(5);
  });

  it('turns a kart round that has been getting nowhere: pedal down, grinding back up the track along a wall', () => {
    const world = skipCountdown(makeWorld(track));
    // facing back up the track at the right-hand wall, the wheel held into it (a child holding one side)
    const k = placeKart(world, 0, { s: 160, d: 0, angle: Math.PI, speed: 20 });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(3.2));
    placeKart(world, 0, { s: k.at.s, d: 7, angle: (160 * Math.PI) / 180, speed: 10 });
    world.setInput(0, input({ throttle: 1, steer: -1 }));
    let lowest = k.progress;
    run(world, seconds(12), () => (lowest = Math.min(lowest, k.progress)));
    track.frameAt(k.at.ribbon, k.at.s, f);
    expect(dot(k.fwd, f.t)).toBeGreaterThan(0.9);
    // it went back up the track for five seconds at most, and has been coming forward since
    expect(k.progress).toBeGreaterThan(lowest + 40);
  });
});
