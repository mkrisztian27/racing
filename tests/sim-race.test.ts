import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@/core/sim';
import { EDGE_OPEN, makeFrame } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { KART, RACE, TOP_SPEED } from '@/sim/tuning';
import {
  botInput,
  input,
  makeWorld,
  placeKart,
  placeholderDefs,
  run,
  seconds,
  skipCountdown,
} from './helpers/bot';

const oval = buildTrack(placeholderDefs()[0]!);
const top = TOP_SPEED.race;
const f = makeFrame();

function ofType<T extends SimEvent['type']>(events: SimEvent[], type: T): Extract<SimEvent, { type: T }>[] {
  return events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
}

describe('laps, ranking and results', () => {
  it('counts laps by distance driven, ranks by progress and orders the results by finish time', () => {
    const world = makeWorld(oval, { karts: 3, laps: 2 });
    const inputs = world.karts.map(() => input());
    const events: SimEvent[] = [];
    let guard = 0;
    while (!world.isOver() && guard++ < seconds(200)) {
      for (const k of world.karts) {
        // kart 2 is the quick one, kart 0 lifts now and then
        botInput(world, k.id, inputs[k.id]!, { lane: (k.id - 1) * 3 });
        if (k.id === 0 && world.tick % 4 === 0) inputs[0]!.throttle = 0;
        if (k.id === 1 && world.tick % 9 === 0) inputs[1]!.throttle = 0;
        world.setInput(k.id, inputs[k.id]!);
      }
      world.step();
      events.push(...world.drainEvents());
    }
    expect(world.isOver()).toBe(true);
    const results = world.results();
    expect(results.map((r) => r.kart)).toEqual([2, 1, 0]);
    expect(results.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(results.every((r) => r.finished)).toBe(true);
    expect(results[0]!.time).toBeLessThan(results[1]!.time);
    expect(results[1]!.time).toBeLessThan(results[2]!.time);
    for (const k of world.karts) {
      const laps = ofType(events, 'lap').filter((e) => e.kart === k.id);
      expect(laps.map((e) => e.lap)).toEqual([1, 2]);
      expect(laps[0]!.lapTime + laps[1]!.lapTime).toBeCloseTo(k.finishTime, 3);
      expect(k.bestLapTime).toBe(Math.min(laps[0]!.lapTime, laps[1]!.lapTime));
      expect(k.lap).toBe(3);
    }
    expect(ofType(events, 'finalLap')).toHaveLength(3);
    expect(ofType(events, 'finish').map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(ofType(events, 'raceOver')).toHaveLength(1);
  });

  it('does not count a lap for crossing the line backwards and forwards again', () => {
    const world = skipCountdown(makeWorld(oval, { laps: 3 }));
    const k = placeKart(world, 0, { s: oval.startS + 6, speed: 0 });
    run(world, 2);
    const events: SimEvent[] = [];
    world.setInput(0, input({ brake: 1 }));
    events.push(...run(world, seconds(4)));
    expect(k.progress).toBeLessThan(0);
    world.setInput(0, input({ throttle: 1 }));
    events.push(...run(world, seconds(3)));
    expect(k.progress).toBeGreaterThan(5);
    expect(ofType(events, 'lap')).toHaveLength(0);
    expect(k.lap).toBe(1);
  });
});

describe('wrong way', () => {
  it('flags a kart that drives against the track for RACE.wrongWayTime, and clears when it turns round', () => {
    const world = skipCountdown(makeWorld(oval));
    const k = placeKart(world, 0, { s: 120, angle: Math.PI, speed: 15 });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(RACE.wrongWayTime) - 3);
    expect(k.wrongWay).toBe(false);
    run(world, 6);
    expect(k.wrongWay).toBe(true);
    const progress = k.progress;
    run(world, seconds(0.5));
    expect(k.progress).toBeLessThan(progress);

    // turn round
    const inp = input();
    run(world, seconds(6), () => world.setInput(0, botInput(world, 0, inp)));
    expect(k.wrongWay).toBe(false);
    expect(k.progress).toBeGreaterThan(progress);
  });

  it('does not flag reversing, sliding sideways or standing still', () => {
    const world = skipCountdown(makeWorld(oval, { karts: 2 }));
    const reversing = placeKart(world, 0, { s: 120, d: -4, speed: 0 });
    const parked = placeKart(world, 1, { s: 100, d: 4, angle: Math.PI, speed: 0 });
    world.setInput(0, input({ brake: 1 }));
    world.setInput(1, input());
    run(world, seconds(3));
    expect(reversing.speed).toBeLessThan(-5);
    expect(reversing.wrongWay).toBe(false);
    expect(parked.wrongWay).toBe(false);
  });
});

describe('last safe place', () => {
  it('follows a kart that drives on the road, a little behind it', () => {
    const world = makeWorld(oval);
    const k = world.karts[0]!;
    const inp = input();
    run(world, seconds(3 + 6), () => world.setInput(0, botInput(world, 0, inp)));
    const behind = k.at.s - k.lastSafe.s;
    expect(k.lastSafe.ribbon).toBe(0);
    expect(behind).toBeGreaterThanOrEqual(0);
    expect(behind).toBeLessThan(top * RACE.safeInterval + 2);
    expect(Math.abs(k.lastSafe.d - k.at.d)).toBeLessThan(2);
    expect(k.lastSafe.h).toBe(0);
  });

  it('is not updated while spinning or in the air', () => {
    const world = skipCountdown(makeWorld(oval));
    const k = placeKart(world, 0, { s: 60, speed: 20 });
    world.setInput(0, input({ throttle: 1 }));
    run(world, seconds(1));
    const safe = { ...k.lastSafe };
    expect(safe.s).toBeGreaterThan(60);

    k.spinT = 1;
    run(world, seconds(0.9));
    expect(k.lastSafe).toEqual(safe);

    k.spinT = 0;
    k.grounded = false;
    k.pos.y += 6;
    run(world, seconds(0.4));
    expect(k.grounded).toBe(false);
    expect(k.lastSafe).toEqual(safe);
  });

  it('keeps clear of an open edge', () => {
    const main = oval.main;
    const open = main.edgeL.findIndex((e) => e === EDGE_OPEN) * main.step + 6;
    const world = skipCountdown(makeWorld(oval));
    const here = oval.frameAt(0, open, f);
    const k = placeKart(world, 0, { s: open, d: -(here.halfWidth - 0.5), speed: 0 });
    world.setInput(0, input());
    run(world, seconds(1));
    expect(k.grounded).toBe(true);
    expect(k.lastSafe.s).toBeCloseTo(open, 0);
    expect(k.lastSafe.d).toBeCloseTo(-(here.halfWidth - RACE.safeInset), 1);
    // beside a wall the kart's own radius is enough
    const walled = placeKart(world, 0, {
      s: 60,
      d: oval.frameAt(0, 60, f).halfWidth - KART.radius,
      speed: 0,
    });
    run(world, seconds(1));
    expect(walled.lastSafe.d).toBeCloseTo(oval.frameAt(0, 60, f).halfWidth - KART.radius, 1);
  });
});
