import { describe, expect, it } from 'vitest';
import { clamp, dot, length } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { BOOST, DRIFT, TOP_SPEED } from '@/sim/tuning';
import {
  circuitDef,
  input,
  makeWorld,
  placeKart,
  plazaDef,
  run,
  seconds,
  skipCountdown,
} from './helpers/bot';

const plaza = buildTrack(plazaDef());
const circuit = buildTrack(circuitDef({ radius: 21 }));
const top = TOP_SPEED.race;

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

describe('drift', () => {
  it('starts with a hop when Drift is pressed while steering at speed, and locks the side', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 40, speed: top });
    world.setInput(0, input({ throttle: 1, steer: 1, drift: true }));
    const events = run(world, 3);
    expect(ofType(events, 'driftStart')).toEqual([{ type: 'driftStart', kart: 0, dir: 1 }]);
    expect(k.driftDir).toBe(1);
    expect(k.hopT).toBeGreaterThan(0);
    expect(k.grounded).toBe(true);
    // steering the other way only widens the arc: the kart keeps turning right
    world.setInput(0, input({ throttle: 1, steer: -1, drift: true }));
    run(world, seconds(0.5));
    expect(k.driftDir).toBe(1);
    expect(k.yawRate).toBeGreaterThan(0.2);
    expect(k.yawRate).toBeLessThan(0.6);
    world.setInput(0, input({ throttle: 1, steer: 1, drift: true }));
    run(world, seconds(0.5));
    expect(k.yawRate).toBeGreaterThan(1.6);
  });

  it('needs speed and steering: no drift below DRIFT.minSpeed or with the wheel straight', () => {
    const world = skipCountdown(makeWorld(plaza, { karts: 2 }));
    const slow = placeKart(world, 0, { s: 40, d: -10, speed: DRIFT.minSpeed - 4 });
    const straight = placeKart(world, 1, { s: 40, d: 10, speed: top });
    world.setInput(0, input({ steer: 1, drift: true }));
    world.setInput(1, input({ throttle: 1, drift: true }));
    run(world, 10);
    expect(slow.driftDir).toBe(0);
    expect(straight.driftDir).toBe(0);
    // holding the button and then steering does start it
    world.setInput(1, input({ throttle: 1, drift: true, steer: -1 }));
    run(world, 2);
    expect(straight.driftDir).toBe(-1);
  });

  it('charges through three tiers at the specified charge and fires the matching boost on release', () => {
    for (const tier of [1, 2, 3] as const) {
      const world = skipCountdown(makeWorld(plaza));
      const k = placeKart(world, 0, { s: 40, d: -25, speed: top });
      world.setInput(0, input({ throttle: 1, steer: 1, drift: true }));
      const events: SimEvent[] = [];
      let guard = 0;
      while (k.driftTier < tier && guard++ < seconds(4)) events.push(...run(world, 1));
      // steering fully into the drift charges at 1 per second (after the steering has ramped up)
      expect(world.time).toBeGreaterThan(DRIFT.tiers[tier - 1]);
      expect(world.time).toBeLessThan(DRIFT.tiers[tier - 1] + 0.15);
      expect(k.driftCharge).toBeGreaterThanOrEqual(DRIFT.tiers[tier - 1]);
      expect(k.driftCharge).toBeLessThan(DRIFT.tiers[tier - 1] + 0.03);
      expect(ofType(events, 'driftTier').map((e) => e.tier)).toEqual([1, 2, 3].slice(0, tier));

      world.setInput(0, input({ throttle: 1, steer: 1 }));
      const after = run(world, 1);
      expect(ofType(after, 'driftEnd')).toEqual([{ type: 'driftEnd', kart: 0, tier }]);
      expect(ofType(after, 'boost')).toEqual([{ type: 'boost', kart: 0, kind: 'drift', tier }]);
      expect(k.driftDir).toBe(0);
      expect(k.driftCharge).toBe(0);
      expect(k.boostMul).toBe(BOOST.drift);
      expect(k.boostT).toBeCloseTo(DRIFT.boost[tier - 1], 5);

      // the boost lifts the kart over its normal top speed, and the excess bleeds away afterwards
      run(world, seconds(Math.min(0.6, DRIFT.boost[tier - 1] - 0.05)));
      expect(k.speed).toBeGreaterThan(top * 1.1);
      run(world, seconds(DRIFT.boost[tier - 1] + 4));
      expect(k.boostT).toBe(0);
      expect(k.speed).toBeLessThan(top * 1.01);
    }
  });

  it('charges more slowly when not steering into the drift, and faster with Quick Charge', () => {
    const world = skipCountdown(makeWorld(plaza, { karts: 3, upgrades: [[], [], ['quickCharge']] }));
    world.karts.forEach((k) => placeKart(world, k.id, { s: 30 + k.id * 60, d: -25, speed: top }));
    for (const k of world.karts) world.setInput(k.id, input({ throttle: 1, steer: 1, drift: true }));
    run(world, seconds(0.3));
    world.setInput(1, input({ throttle: 1, steer: 0, drift: true }));
    const from = world.karts.map((k) => k.driftCharge);
    run(world, seconds(1));
    const gained = world.karts.map((k, i) => k.driftCharge - from[i]!);
    expect(gained[0]).toBeCloseTo(DRIFT.chargeMax, 1);
    expect(gained[1]).toBeGreaterThan(DRIFT.chargeBase - 0.02);
    expect(gained[1]).toBeLessThan(DRIFT.chargeBase + 0.1);
    expect(gained[2]).toBeCloseTo(DRIFT.chargeMax * 1.3, 1);
  });

  it('releasing before tier 1 gives nothing', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 40, d: -25, speed: top });
    world.setInput(0, input({ throttle: 1, steer: 1, drift: true }));
    run(world, seconds(0.4));
    world.setInput(0, input({ throttle: 1, steer: 1 }));
    const events = run(world, 2);
    expect(ofType(events, 'driftEnd')).toEqual([{ type: 'driftEnd', kart: 0, tier: 0 }]);
    expect(ofType(events, 'boost')).toHaveLength(0);
    expect(k.boostT).toBe(0);
  });

  it('carries a 90° corner with less than 10% of the entry speed lost, and comes out with a boost', () => {
    const world = skipCountdown(makeWorld(circuit));
    const f = makeFrame();
    // the corner: the first stretch of real curvature after the start line
    let cornerS = circuit.startS;
    while (circuit.frameAt(0, cornerS, f).curvature < 0.02) cornerS += 1;

    const k = placeKart(world, 0, { s: cornerS - 30, d: -3, speed: top });
    const entryHeading = { ...k.fwd };
    const events: SimEvent[] = [];
    let minSpeed = Infinity;
    let turned = 0;
    let guard = 0;
    // drive up to the corner, then drift it: steer in, and ease off when the nose gets ahead of the road
    while (turned < Math.PI / 2 - 0.12 && guard++ < seconds(6)) {
      const inCorner = k.at.s > cornerS - 8;
      const ahead = circuit.frameAt(0, k.at.s + 10, f);
      const nose = Math.asin(clamp(dot(k.fwd, ahead.r), -1, 1));
      const steer = !inCorner ? 0 : nose > 0.5 ? -1 : nose > 0.3 ? 0 : 1;
      world.setInput(0, input({ throttle: 1, steer, drift: inCorner }));
      events.push(...run(world, 1));
      minSpeed = Math.min(minSpeed, length(k.vel));
      turned = Math.acos(clamp(dot(k.fwd, entryHeading), -1, 1));
    }
    expect(turned).toBeGreaterThan(Math.PI / 2 - 0.15);
    expect(ofType(events, 'driftStart')).toHaveLength(1);
    expect(ofType(events, 'wallHit')).toHaveLength(0);
    expect(minSpeed).toBeGreaterThan(top * 0.9);
    expect(k.driftTier).toBeGreaterThanOrEqual(1);
    world.setInput(0, input({ throttle: 1 }));
    expect(ofType(run(world, 2), 'boost').map((e) => e.kind)).toEqual(['drift']);
  });
});
