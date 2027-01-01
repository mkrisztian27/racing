import { describe, expect, it } from 'vitest';
import type { KartState, SimEvent } from '@/core/sim';
import { applyBoost, hitKart, rescueKart } from '@/sim/actions';
import { buildTrack } from '@/sim/track/build';
import { BOOST, TOP_SPEED } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { input, makeWorld, placeKart, plazaDef, run, seconds, skipCountdown } from './helpers/bot';

const top = TOP_SPEED.race;
const plaza = buildTrack(plazaDef());

function setUp(speed = top): { world: World; k: KartState } {
  const world = skipCountdown(makeWorld(plaza));
  const k = placeKart(world, 0, { s: 110, speed });
  world.setInput(0, input({ throttle: 1 }));
  return { world, k };
}

describe('boosts that overlap', () => {
  it('fall back to the weaker, longer boost when a stronger, shorter one ends', () => {
    for (const strongFirst of [false, true]) {
      const { world, k } = setUp();
      if (strongFirst) applyBoost(world, k, 'turbo', 1.3, 1);
      applyBoost(world, k, 'slip', 1.15, 2);
      if (!strongFirst) applyBoost(world, k, 'turbo', 1.3, 1);
      expect(k.boostMul).toBe(1.3);
      expect(k.boostT).toBe(1);
      run(world, seconds(0.9));
      expect(k.boostMul).toBe(1.3);
      expect(k.speed).toBeGreaterThan(top * 1.25);
      run(world, seconds(0.2));
      expect(k.boostMul).toBe(1.15);
      expect(k.boostT).toBeGreaterThan(0.85);
      expect(k.boostT).toBeLessThan(0.95);
      run(world, seconds(0.8));
      // the strong second is over: what is left of its speed has bled most of the way down to the weak cap
      expect(k.boostMul).toBe(1.15);
      expect(k.speed).toBeLessThan(top * 1.22);
      expect(k.speed).toBeGreaterThanOrEqual(top * 1.15 - 1e-6);
      run(world, seconds(0.2));
      expect(k.boostT).toBe(0);
      expect(k.boostMul).toBe(1);
    }
  });

  it('never shorten or weaken what is already running', () => {
    const { world, k } = setUp();
    applyBoost(world, k, 'turbo', 1.3, 2);
    applyBoost(world, k, 'slip', 1.15, 1);
    expect(k.boostMul).toBe(1.3);
    expect(k.boostT).toBe(2);
    run(world, seconds(1.5));
    expect(k.boostMul).toBe(1.3);
    run(world, seconds(0.6));
    expect(k.boostT).toBe(0);
    expect(k.boostMul).toBe(1);
    // the same strength again simply runs for the longer of the two times
    applyBoost(world, k, 'pad', 1.28, 0.5);
    applyBoost(world, k, 'pad', 1.28, 1.2);
    applyBoost(world, k, 'pad', 1.28, 0.3);
    expect(k.boostT).toBe(1.2);
    run(world, seconds(1.3));
    expect(k.boostT).toBe(0);
  });

  it('are all lost in a hit or a rescue, the one underneath included', () => {
    for (const end of ['hit', 'rescue'] as const) {
      const { world, k } = setUp();
      applyBoost(world, k, 'slip', 1.15, 3);
      applyBoost(world, k, 'turbo', 1.3, 1);
      if (end === 'hit') hitKart(world, k, 'hazard', -1);
      else rescueKart(world, k);
      run(world, seconds(2.5));
      expect(k.boostT).toBe(0);
      expect(k.boostMul).toBe(1);
    }
  });
});

describe('speed above the cap', () => {
  it('bleeds off toward the boosted cap while a weaker boost runs, instead of being held', () => {
    const warp = top * BOOST.warp;
    const { world, k } = setUp(warp);
    applyBoost(world, k, 'drift', BOOST.drift, 2.3, 3);
    run(world, seconds(1));
    const cap = top * BOOST.drift;
    // 1.2 per second: about 30% of the excess is left after a second
    expect(k.speed).toBeLessThan(cap + (warp - cap) * 0.35);
    expect(k.speed).toBeGreaterThan(cap + (warp - cap) * 0.25);
    run(world, seconds(1.2));
    expect(k.speed).toBeGreaterThanOrEqual(cap - 1e-6);
  });
});

describe('reversing', () => {
  it('engages on a light pull of the brake as well as a full one', () => {
    for (const brake of [0.1, 0.2, 0.29, 1]) {
      const world = skipCountdown(makeWorld(plaza));
      const k = placeKart(world, 0, { s: 110, speed: 0 });
      world.setInput(0, input({ brake }));
      const events: SimEvent[] = run(world, seconds(4));
      expect(k.speed, `brake ${brake}`).toBeLessThan(-3);
      expect(events.filter((e) => e.type === 'fall')).toHaveLength(0);
    }
  });
});

describe('karts that bump each other', () => {
  /** Two karts side by side, each steering into the other, pedal down. Returns the highest speed / top seen. */
  function leanOnEachOther(pilots: ['nova' | 'pix' | 'rook', 'nova' | 'pix' | 'rook']): number {
    const world = skipCountdown(makeWorld(plaza, { karts: 2, pilots }));
    const a = placeKart(world, 0, { s: 110, d: -1.2, speed: top * 0.98 });
    const b = placeKart(world, 1, { s: 110, d: 1.2, speed: top * 0.98 });
    let share = 0;
    let bumps = 0;
    for (let i = 0; i < seconds(4); i++) {
      // each steers toward the other whenever they have drifted apart, as karts fighting for a line do
      const gap = b.at.d - a.at.d;
      world.setInput(0, input({ throttle: 1, steer: gap > 1.6 ? 0.5 : 0.15 }));
      world.setInput(1, input({ throttle: 1, steer: gap > 1.6 ? -0.5 : -0.15 }));
      bumps += run(world, 1).filter((e) => e.type === 'bump').length;
      if (i > seconds(1)) {
        share = Math.max(share, a.speed / (top * a.mods.topSpeed), b.speed / (top * b.mods.topSpeed));
      }
    }
    expect(bumps).toBeGreaterThan(2);
    return share;
  }

  it('do not make speed: two karts leaning on each other stay at their own top speed', () => {
    expect(leanOnEachOther(['nova', 'nova'])).toBeLessThan(1.01);
    expect(leanOnEachOther(['pix', 'rook'])).toBeLessThan(1.01);
  });

  it('pass speed on, but no more than the faster kart had, and what is above the cap is gone in half a second', () => {
    const world = skipCountdown(makeWorld(plaza, { karts: 2 }));
    const front = placeKart(world, 0, { s: 120, speed: top });
    const back = placeKart(world, 1, { s: 112, speed: top });
    applyBoost(world, back, 'turbo', BOOST.turbo, 1.2);
    world.setInput(0, input({ throttle: 1 }));
    world.setInput(1, input({ throttle: 1 }));
    let peak = 0;
    let peakAt = -1;
    let rammer = 0;
    let after = Infinity;
    for (let i = 0; i < seconds(4); i++) {
      const before = Math.max(back.speed, front.speed);
      run(world, 1);
      if (front.speed > peak + 0.05) {
        peak = front.speed;
        peakAt = i;
        rammer = before;
      }
      // the kart behind keeps pushing for a moment; measure half a second after the last push
      if (peakAt >= 0 && i === peakAt + seconds(0.6)) after = front.speed;
    }
    expect(peak).toBeGreaterThan(top * 1.03); // it was pushed
    expect(peak).toBeLessThanOrEqual(rammer + 1e-6); // and never faster than the kart that pushed it
    expect(after).toBeLessThan(top * 1.02);
  });
});
