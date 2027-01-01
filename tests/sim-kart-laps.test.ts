import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@/core/sim';
import { SPEED_CLASSES } from '@/core/types';
import { CLASS_STATS, TICK_RATE, TOP_SPEED } from '@/sim/tuning';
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

describe('a simple bot on the placeholder tracks', () => {
  for (const def of placeholderDefs()) {
    it(`laps ${def.name} three times without a rescue, in a sane time`, () => {
      const world = makeWorld(def, { laps: 3 });
      const k = world.karts[0]!;
      const events: SimEvent[] = [];
      const inp = input();
      let guard = 0;
      while (!k.finished && guard++ < TICK_RATE * 200) {
        world.setInput(0, botInput(world, 0, inp));
        world.step();
        events.push(...world.drainEvents());
      }
      expect(k.finished).toBe(true);
      expect(events.filter((e) => e.type === 'fall')).toHaveLength(0);
      expect(events.filter((e) => e.type === 'lap')).toHaveLength(3);
      // no wall-riding: the bot keeps to the road
      expect(events.filter((e) => e.type === 'wallHit').length).toBeLessThanOrEqual(2);
      const flatOut = (3 * world.track.length) / TOP_SPEED.race;
      expect(k.finishTime).toBeGreaterThan(flatOut);
      expect(k.finishTime).toBeLessThan(flatOut * 1.2 + 4);
      expect(k.bestLapTime).toBeGreaterThan(world.track.length / (TOP_SPEED.race * 1.01));
    });
  }
});

describe('top speed', () => {
  const plaza = plazaDef();
  for (const speed of SPEED_CLASSES) {
    it(`reaches ${TOP_SPEED[speed]} m/s in the ${speed} class, scaled by the pilot's class`, () => {
      const world = skipCountdown(makeWorld(plaza, { karts: 3, speed, pilots: ['pix', 'nova', 'boulder'] }));
      placeKart(world, 0, { s: 20, d: -10 });
      placeKart(world, 1, { s: 20, d: 0 });
      placeKart(world, 2, { s: 20, d: 10 });
      for (const k of world.karts) world.setInput(k.id, input({ throttle: 1 }));
      run(world, seconds(8));
      const want = [CLASS_STATS.light, CLASS_STATS.medium, CLASS_STATS.heavy].map(
        (c) => TOP_SPEED[speed] * c.topSpeed,
      );
      world.karts.forEach((k, i) => {
        expect(k.speed).toBeGreaterThan(want[i]! * 0.995);
        expect(k.speed).toBeLessThanOrEqual(want[i]! * 1.0001);
      });
    });
  }

  it('gets to 90% of top speed in about three seconds, brakes hard, reverses slowly and coasts down', () => {
    const world = skipCountdown(makeWorld(plaza));
    const k = placeKart(world, 0, { s: 20 });
    world.setInput(0, input({ throttle: 1 }));
    let t90 = 0;
    run(world, seconds(6), () => {
      if (k.speed < 0.9 * TOP_SPEED.race) t90 = world.time;
    });
    expect(t90).toBeGreaterThan(2);
    expect(t90).toBeLessThan(3.5);

    world.setInput(0, input());
    run(world, seconds(1));
    expect(k.speed).toBeGreaterThan(TOP_SPEED.race - 8);
    expect(k.speed).toBeLessThan(TOP_SPEED.race - 4);

    world.setInput(0, input({ brake: 1 }));
    run(world, seconds(1));
    expect(k.speed).toBeLessThanOrEqual(0);
    run(world, seconds(3));
    expect(k.speed).toBeCloseTo(-8, 1);
    const before = k.progress;
    run(world, seconds(1));
    expect(k.progress).toBeLessThan(before - 6);
  });
});
