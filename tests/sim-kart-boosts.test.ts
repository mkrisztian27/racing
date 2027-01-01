import { describe, expect, it } from 'vitest';
import { distance, dot, length } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { applyBoost, hitKart } from '@/sim/actions';
import { buildTrack } from '@/sim/track/build';
import { HIT } from '@/sim/tuning-items';
import { BOOST, COUNTDOWN, KART, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import {
  botInput,
  input,
  makeWorld,
  placeKart,
  placeholderDefs,
  plazaDef,
  run,
  seconds,
  skipCountdown,
} from './helpers/bot';

const top = TOP_SPEED.race;
const plaza = buildTrack(plazaDef());
const oval = buildTrack(placeholderDefs()[0]!);
const f = makeFrame();

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

/** Runs the countdown pressing the throttle `pressAt` seconds before GO (null = never before GO), then one second of racing. */
function start(
  pressAt: number | null,
  options: { drift?: boolean; launchControl?: boolean; heldFromTheStart?: boolean } = {},
): { world: World; events: SimEvent[] } {
  const world = makeWorld(oval, { upgrades: [options.launchControl ? ['launchControl'] : []] });
  const events: SimEvent[] = [];
  const goTick = COUNTDOWN * TICK_RATE;
  const pressTick = pressAt === null ? goTick : goTick - Math.round(pressAt * TICK_RATE);
  for (let tick = 0; tick < goTick + TICK_RATE; tick++) {
    const down = options.heldFromTheStart || tick >= pressTick;
    const racing = tick >= goTick;
    world.setInput(
      0,
      options.drift && !racing ? input({ drift: down }) : input({ throttle: down || racing ? 1 : 0 }),
    );
    world.step();
    events.push(...world.drainEvents());
  }
  return { world, events };
}

describe('the start', () => {
  it('holds every kart still until GO', () => {
    const world = makeWorld(oval, { karts: 4 });
    const from = world.karts.map((k) => ({ ...k.pos }));
    for (const k of world.karts) world.setInput(k.id, input({ throttle: 1, steer: 1 }));
    run(world, COUNTDOWN * TICK_RATE);
    world.karts.forEach((k, i) => {
      expect(distance(k.pos, from[i]!)).toBeLessThan(1e-6);
      expect(k.speed).toBe(0);
    });
    run(world, seconds(1));
    world.karts.forEach((k, i) => expect(distance(k.pos, from[i]!)).toBeGreaterThan(2));
  });

  it('boosts a press inside the window before GO', () => {
    const plain = start(null);
    expect(ofType(plain.events, 'boost')).toHaveLength(0);
    expect(ofType(plain.events, 'stall')).toHaveLength(0);

    for (const pressAt of [BOOST.startWindow - 0.02, 0.2, 0.05]) {
      const { world, events } = start(pressAt);
      expect(ofType(events, 'boost').map((e) => e.kind)).toEqual(['start']);
      expect(world.karts[0]!.progress).toBeGreaterThan(plain.world.karts[0]!.progress + 4);
    }
  });

  it('stalls a press that jumps the start, and the stalled kart loses ground', () => {
    const plain = start(null);
    for (const pressAt of [BOOST.startWindow + 0.05, 0.7, BOOST.startEarly - 0.02]) {
      const { world, events } = start(pressAt);
      expect(ofType(events, 'stall')).toHaveLength(1);
      expect(ofType(events, 'boost')).toHaveLength(0);
      expect(world.karts[0]!.progress).toBeLessThan(plain.world.karts[0]!.progress - 2);
      expect(world.karts[0]!.stallT).toBe(0);
      expect(world.karts[0]!.speed).toBeGreaterThan(1);
    }
    // the stall lasts BOOST.stallTime: nothing moves during it
    const world = makeWorld(oval);
    const goTick = COUNTDOWN * TICK_RATE;
    run(world, goTick - seconds(0.6), () => world.setInput(0, input()));
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(0.6) + seconds(BOOST.stallTime) - 2);
    expect(world.karts[0]!.stallT).toBeGreaterThan(0);
    expect(world.karts[0]!.speed).toBe(0);
  });

  it('treats a pedal held since long before GO (auto-accelerate) as a plain start', () => {
    for (const result of [start(null, { heldFromTheStart: true }), start(2.5)]) {
      expect(ofType(result.events, 'stall')).toHaveLength(0);
      expect(ofType(result.events, 'boost')).toHaveLength(0);
    }
  });

  it('accepts a tap on Drift instead, for players who do not hold a pedal', () => {
    expect(ofType(start(0.2, { drift: true }).events, 'boost').map((e) => e.kind)).toEqual(['start']);
    expect(ofType(start(0.8, { drift: true }).events, 'stall')).toHaveLength(1);
  });

  it('gives Launch Control the boost for free', () => {
    expect(ofType(start(null, { launchControl: true }).events, 'boost').map((e) => e.kind)).toEqual([
      'start',
    ]);
    expect(ofType(start(0.8, { launchControl: true }).events, 'stall')).toHaveLength(0);
  });
});

describe('boosts', () => {
  it('raise the cap, accelerate hard toward it, and let the excess bleed off afterwards', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 110, speed: top });
    world.setInput(0, input({ throttle: 1 }));
    applyBoost(world, k, 'pad', 1.3, 1);
    run(world, seconds(0.5));
    expect(k.speed).toBeGreaterThan(top * 1.26);
    expect(k.speed).toBeLessThanOrEqual(top * 1.3 + 1e-6);
    run(world, seconds(0.5) + 1);
    expect(k.boostT).toBe(0);
    expect(k.boostMul).toBe(1);
    run(world, seconds(0.5));
    // 1.2 per second: about half of the excess is left after half a second
    expect(k.speed).toBeGreaterThan(top * 1.1);
    expect(k.speed).toBeLessThan(top * 1.22);
    run(world, seconds(4));
    expect(k.speed).toBeLessThan(top * 1.01);
  });

  it('do not stack: the stronger multiplier wins for its own time, then the longer, weaker one carries on', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 110, speed: top });
    applyBoost(world, k, 'slip', 1.15, 2);
    applyBoost(world, k, 'turbo', 1.3, 1);
    expect(k.boostMul).toBe(1.3);
    expect(k.boostT).toBe(1);
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(1));
    expect(k.speed).toBeLessThanOrEqual(top * 1.3 + 1e-6);
    run(world, seconds(0.1));
    expect(k.boostMul).toBe(1.15);
    expect(k.boostT).toBeGreaterThan(0.8);
  });
});

describe('slipstream', () => {
  function follow(gap: number, lateral: number, upgrade = false): { events: SimEvent[]; world: World } {
    const world = skipCountdown(
      makeWorld(plaza, { karts: 2, upgrades: [[], upgrade ? ['slipstreamer'] : []] }),
    );
    const lead = placeKart(world, 0, { s: 60, d: 0, speed: top });
    const chaser = placeKart(world, 1, { s: 60 - gap, d: lateral, speed: top });
    const events: SimEvent[] = [];
    for (let i = 0; i < seconds(2.5); i++) {
      // both hold station: same speed, so the gap stays what the test set up
      world.setInput(0, input({ throttle: 1 }));
      world.setInput(
        1,
        input({ throttle: chaser.boostT > 0 || distance(lead.pos, chaser.pos) > gap ? 1 : 0.9 }),
      );
      const tick = run(world, 1);
      events.push(...tick);
      if (ofType(tick, 'boost').length > 0) break;
    }
    return { events, world };
  }

  it('builds up behind another kart and pays out a boost', () => {
    const { events, world } = follow(7, 0.5);
    const boosts = ofType(events, 'boost');
    expect(boosts).toEqual([{ type: 'boost', kart: 1, kind: 'slip', tier: 0 }]);
    expect(world.time).toBeGreaterThan(BOOST.slipCharge - 0.05);
    expect(world.time).toBeLessThan(BOOST.slipCharge + 0.2);
    expect(world.karts[1]!.boostMul).toBe(BOOST.slip);
    expect(world.karts[0]!.boostT).toBe(0);
  });

  it('needs the chaser in line and in range', () => {
    expect(ofType(follow(7, BOOST.slipWidth + 2).events, 'boost')).toHaveLength(0);
    expect(ofType(follow(BOOST.slipRange + 6, 0).events, 'boost')).toHaveLength(0);
  });

  it('charges twice as fast with the Slipstreamer upgrade', () => {
    const { events, world } = follow(7, 0.5, true);
    expect(ofType(events, 'boost')).toHaveLength(1);
    expect(world.time).toBeLessThan(BOOST.slipCharge / 2 + 0.2);
  });
});

describe('bumps', () => {
  type Pilot = 'pix' | 'nova' | 'boulder';
  /** Sideways speed each kart brings into the bump (kart 0 moves right, kart 1 left). */
  const closing = top * Math.sin(0.25);

  /** Two karts side by side, angled into each other. `kick` is their sideways speed right after the bump. */
  function sideSwipe(pilots: [Pilot, Pilot]) {
    const world = skipCountdown(makeWorld(plaza, { karts: 2, pilots }));
    const a = placeKart(world, 0, { s: 110, d: -1.5, angle: 0.25, speed: top });
    const b = placeKart(world, 1, { s: 110, d: 1.5, angle: -0.25, speed: top });
    const lateral = (k: typeof a): number => dot(k.vel, plaza.frameAt(0, k.at.s, f).r);
    world.setInput(0, input({ throttle: 1 }));
    world.setInput(1, input({ throttle: 1 }));
    const events: SimEvent[] = [];
    let guard = 0;
    while (ofType(events, 'bump').length === 0 && guard++ < 30) events.push(...run(world, 1));
    const kick = [lateral(a), lateral(b)];
    events.push(...run(world, seconds(0.4)));
    return { a, b, events, kick };
  }

  it('push overlapping karts apart and report the bump', () => {
    const { a, b, events, kick } = sideSwipe(['nova', 'nova']);
    const bumps = ofType(events, 'bump');
    expect(bumps.map((e) => [e.kart, e.other]).sort()).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(bumps[0]!.strength).toBeGreaterThan(0);
    expect(bumps[0]!.strength).toBeLessThanOrEqual(1);
    expect(distance(a.pos, b.pos)).toBeGreaterThanOrEqual(KART.radius * 2 - 0.05);
    // equal weights: thrown apart equally
    expect(kick[0]!).toBeLessThan(0);
    expect(kick[0]! + kick[1]!).toBeCloseTo(0, 5);
  });

  it('move a light kart more than a heavy one', () => {
    const { kick } = sideSwipe(['pix', 'boulder']);
    // both came in at the same sideways speed; the light kart's changes by more
    const lightSwing = Math.abs(kick[0]! - closing);
    const heavySwing = Math.abs(kick[1]! + closing);
    expect(lightSwing).toBeGreaterThan(heavySwing * 1.4);
  });

  it('never move a remote kart: only the kart this device owns gives way', () => {
    const world = skipCountdown(makeWorld(plaza, { karts: 2 }));
    world.setControl(1, 'remote');
    const a = placeKart(world, 0, { s: 110, d: -0.6, speed: 10 });
    const b = placeKart(world, 1, { s: 110, d: 0.6, speed: 10 });
    const remotePos = { ...b.pos };
    const remoteVel = { ...b.vel };
    world.setInput(0, input({ throttle: 1 }));
    run(world, 5);
    expect(b.pos).toEqual(remotePos);
    expect(b.vel).toEqual(remoteVel);
    expect(a.at.d).toBeLessThan(-0.7);
  });
});

describe('states set by other modules', () => {
  it('a spin-out takes control away and drags the speed down to the spin speed', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 110, speed: top });
    world.setInput(0, input({ throttle: 1, steer: 1 }));
    run(world, 1);
    expect(hitKart(world, k, 'bolt', 1)).toBe(true);
    const heading = { ...k.fwd };
    run(world, seconds(0.9));
    expect(k.spinT).toBeGreaterThan(0);
    expect(k.speed).toBeCloseTo(top * HIT.spinSpeed, 0);
    expect(dot(k.fwd, heading)).toBeGreaterThan(0.98);
    run(world, seconds(3));
    expect(k.spinT).toBe(0);
    expect(k.invulnT).toBe(0);
    expect(k.speed).toBeGreaterThan(top * 0.8);
  });

  it('a warp flies the kart down the centre line at warp speed, through walls of input and other karts', () => {
    const world = skipCountdown(makeWorld(oval, { karts: 2 }));
    const k = placeKart(world, 0, { s: 20, d: 5, speed: 10 });
    const blocker = placeKart(world, 1, { s: 45, d: 0, speed: 0 });
    const blockerPos = { ...blocker.pos };
    k.warpT = BOOST.warpTime;
    world.setInput(0, input({ steer: 1, brake: 1 }));
    world.setInput(1, input());
    const events = run(world, seconds(BOOST.warpTime) - 1);
    expect(k.warpT).toBeGreaterThan(0);
    expect(k.speed).toBeCloseTo(top * BOOST.warp, 3);
    expect(Math.abs(k.at.d)).toBeLessThan(0.1);
    expect(k.progress).toBeGreaterThan(top * BOOST.warp * BOOST.warpTime * 0.97 - 40);
    expect(ofType(events, 'fall')).toHaveLength(0);
    expect(ofType(events, 'bump')).toHaveLength(0);
    expect(distance(blocker.pos, blockerPos)).toBeLessThan(1e-6);
    // afterwards it is an ordinary kart again, still on the road
    const inp = input();
    run(world, seconds(1), () => world.setInput(0, botInput(world, 0, inp)));
    expect(k.warpT).toBe(0);
    expect(k.grounded).toBe(true);
    expect(length(k.vel)).toBeGreaterThan(top * 0.9);
  });

  it('rescues a kart that is stuck with the throttle held', () => {
    const world = skipCountdown(makeWorld(oval));
    const k = placeKart(world, 0, { s: 60, speed: 0 });
    k.stallT = 0;
    // pin it: something keeps taking its speed away
    const events: SimEvent[] = [];
    world.setInput(0, input({ throttle: 1 }));
    for (let i = 0; i < seconds(KART.stuckTime) + 5 && ofType(events, 'fall').length === 0; i++) {
      k.vel.x = k.vel.y = k.vel.z = 0;
      events.push(...run(world, 1));
    }
    expect(ofType(events, 'fall')).toHaveLength(1);
    expect(k.respawnT).toBeGreaterThan(0);
    // not while it is simply parked
    const parked = skipCountdown(makeWorld(oval));
    parked.setInput(0, input());
    expect(ofType(run(parked, seconds(KART.stuckTime + 1)), 'fall')).toHaveLength(0);
  });
});
