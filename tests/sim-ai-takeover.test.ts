import { describe, expect, it } from 'vitest';
import { copy, scale } from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame, type TrackRuntime } from '@/core/track';
import { aiInput } from '@/sim/ai';
import { planAround, type Plan } from '@/sim/ai/awareness';
import { bakedTrack } from '@/sim/ai/line';
import { aiMemory } from '@/sim/ai/memory';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { input, makeWorld, placeKart, run, seconds, skipCountdown } from './helpers/bot';

const megacity = buildTrack(TRACK_DEFS.megacity);
const orbital = buildTrack(TRACK_DEFS.orbital);
const alien = buildTrack(TRACK_DEFS.alien);
const frame = makeFrame();

/** A race one person has been driving for a moment: the kart is 'local' until handed over. */
function racing(track: TrackRuntime): { world: World; k: KartState } {
  const world = skipCountdown(makeWorld(track, { karts: 1 }));
  run(world, 30);
  return { world, k: world.karts[0]! };
}

/**
 * Hands the kart to a computer driver and lets it drive for `time` seconds. It must get going
 * the right way and cover ground; returns what happened on the way.
 */
function handOver(world: World, k: KartState, time = 25): { falls: number; covered: number } {
  const from = k.progress;
  world.setControl(k.id, 'ai');
  const events = run(world, seconds(time));
  expect(Number.isFinite(k.pos.x + k.pos.y + k.pos.z)).toBe(true);
  expect(k.wrongWay).toBe(false);
  expect(k.speed).toBeGreaterThan(8);
  return { falls: events.filter((e) => e.type === 'fall').length, covered: k.progress - from };
}

describe('taking over a kart mid-race', () => {
  it('stopped against a wall, facing it', () => {
    const { world, k } = racing(megacity);
    const half = megacity.frameAt(0, 200, frame).halfWidth;
    placeKart(world, 0, { s: 200, d: half - 1.15, angle: Math.PI / 2, speed: 0 });
    const result = handOver(world, k);
    expect(result.falls).toBe(0);
    expect(result.covered).toBeGreaterThan(350);
  });

  it('facing the wrong way, standing and rolling', () => {
    for (const speed of [0, 14]) {
      const { world, k } = racing(megacity);
      placeKart(world, 0, { s: 180, d: 2, angle: Math.PI, speed });
      const result = handOver(world, k);
      expect(result.falls).toBe(0);
      expect(result.covered).toBeGreaterThan(300);
    }
  });

  it('in the air over the rooftop jump', () => {
    const { world, k } = racing(megacity);
    const lip = megacity.tags.get('lip')!.s;
    placeKart(world, 0, { s: lip - 1, d: 1, speed: 33 });
    megacity.toWorld(0, lip - 1, 1, 1.5, k.pos);
    copy(k.prevPos, k.pos);
    k.grounded = false;
    k.airTime = 0.1;
    const result = handOver(world, k);
    expect(result.falls).toBe(0);
    expect(result.covered).toBeGreaterThan(450);
  });

  it('in the middle of a drift', () => {
    const { world, k } = racing(megacity);
    const s = megacity.tags.get('hairpin')!.s - 40;
    const rb = bakedTrack(megacity).ribbons[0]!;
    placeKart(world, 0, { s, d: rb.d[Math.round(s / rb.step)]!, speed: 24 });
    // The person is holding a right-hand drift.
    world.setInput(0, input({ throttle: 1, steer: 1, drift: true }));
    run(world, seconds(0.7));
    expect(k.driftDir).toBe(1);
    const result = handOver(world, k);
    expect(result.falls).toBe(0);
    expect(result.covered).toBeGreaterThan(450);
  });

  it.each([
    ['the arcade alley', megacity, 60],
    ['the maintenance tube, short of its doors', orbital, 30],
    ['the cave, on the rough ground', alien, 20],
  ] as const)('on a shortcut: %s', (_name, track, s) => {
    const { world, k } = racing(track);
    const f = track.frameAt(1, s, frame);
    track.toWorld(1, s, 0.5, 0, k.pos);
    k.at.ribbon = 1;
    k.at.s = s;
    k.at.d = 0.5;
    k.at.h = 0;
    copy(k.fwd, f.t);
    copy(k.up, f.n);
    scale(k.vel, f.t, 20);
    k.speed = 20;
    k.grounded = true;
    copy(k.prevPos, k.pos);
    k.progress = track.mainS(1, s) - track.startS;
    const result = handOver(world, k);
    expect(result.falls).toBe(0);
    expect(result.covered).toBeGreaterThan(400);
  });

  it('off the line at full speed into a corner', () => {
    for (const [track, tag, back] of [
      [megacity, 'hairpin', 70],
      [alien, 'canyonDrop', 45],
    ] as const) {
      const { world, k } = racing(track);
      const s = track.tags.get(tag)!.s - back;
      const half = track.frameAt(0, s, frame).halfWidth;
      // On the outside, nose pointing a little further out still.
      const f = track.frameAt(0, s + back, frame);
      const outside = f.curvature > 0 ? -1 : 1;
      placeKart(world, 0, { s, d: outside * (half - 1.6), angle: outside * 0.15, speed: 29 });
      const result = handOver(world, k);
      expect(result.falls).toBe(0);
      expect(result.covered).toBeGreaterThan(450);
    }
  });

  it('standing behind a parked kart: it goes round and gets away at once', () => {
    const world = skipCountdown(makeWorld(megacity, { karts: 2 }));
    run(world, 30);
    const k = world.karts[0]!;
    placeKart(world, 0, { s: 200, d: 0.4, speed: 0 });
    placeKart(world, 1, { s: 207, d: 0, speed: 0 });
    const from = k.progress;
    world.setControl(0, 'ai');
    run(world, seconds(2));
    expect(k.progress - from).toBeGreaterThan(22);
  });

  it('during the countdown', () => {
    const world = makeWorld(megacity, { karts: 1 });
    const k = world.karts[0]!;
    run(world, (COUNTDOWN - 1.4) * TICK_RATE);
    world.setControl(0, 'ai');
    const events = run(world, seconds(1.4 + 20));
    expect(events.some((e) => e.type === 'stall')).toBe(false);
    expect(events.filter((e) => e.type === 'fall')).toEqual([]);
    expect(k.progress).toBeGreaterThan(400);
  });

  it('spinning, with an item in hand and the roulette running', () => {
    const { world, k } = racing(megacity);
    placeKart(world, 0, { s: 150, d: -3, angle: 0.8, speed: 20 });
    k.spinT = 0.9;
    k.rouletteT = 1.2;
    const result = handOver(world, k);
    expect(result.falls).toBe(0);
    expect(result.covered).toBeGreaterThan(400);
  });

  it('never asks for more than the controls allow, whatever state it wakes up in', () => {
    const { world, k } = racing(megacity);
    placeKart(world, 0, { s: 500, d: 0, angle: 2, speed: -5 });
    world.setControl(0, 'ai');
    for (let i = 0; i < seconds(5); i++) {
      aiInput(world, k, k.input);
      expect(Math.abs(k.input.steer)).toBeLessThanOrEqual(1);
      expect(k.input.throttle).toBeGreaterThanOrEqual(0);
      expect(k.input.throttle).toBeLessThanOrEqual(1);
      expect(k.input.brake).toBeGreaterThanOrEqual(0);
      expect(k.input.brake).toBeLessThanOrEqual(1);
      world.step();
    }
  });
});

describe('the run-up to a jump', () => {
  it('is not where a driver lifts for the kart in front: too slow and it falls short', () => {
    const lip = megacity.tags.get('lip')!.s;
    const capBehindSlowKart = (s: number): number => {
      const world = skipCountdown(makeWorld(megacity, { karts: 2 }));
      const k = world.karts[0]!;
      placeKart(world, 0, { s, d: 0, speed: 27 });
      placeKart(world, 1, { s: s + 6, d: 0.3, speed: 17 });
      const plan: Plan = {
        shift: 0,
        rate: 0,
        speedCap: 0,
        busy: false,
        squeeze: 0,
        waiting: false,
        aimDist: Infinity,
        aimLine: 0,
      };
      planAround(world, k, aiMemory(world, k), bakedTrack(megacity), 27, 0, plan);
      return plan.speedCap;
    };
    // Anywhere else it keeps its distance...
    expect(capBehindSlowKart(200)).toBeLessThan(24);
    // ...here it keeps its speed.
    expect(capBehindSlowKart(lip - 25)).toBeGreaterThanOrEqual(27);
    expect(capBehindSlowKart(lip - 4)).toBeGreaterThanOrEqual(27);
  });
});
