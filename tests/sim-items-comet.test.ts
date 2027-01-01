import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import { distance } from '@/core/math';
import type { SimEvent } from '@/core/sim';
import { Item, SPEED_CLASSES, type SpeedClass } from '@/core/types';
import { give, makeSetup, place, run, skipCountdown, tap, type Pins } from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { TOP_SPEED } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import { createWorld } from '@/sim/world';
import { plazaDef } from './helpers/bot';

// A flat oval with 300 m straights and no features: room to drive flat out for the whole strike.
const plaza = buildTrack(plazaDef());

type Reaction = 'carry on' | 'brake' | 'turbo';

/**
 * Kart 1 leads down the straight at top speed under the real driving model (its pilot is a light
 * one: the lowest top speed, so the least a boost can add). Kart 0 stands behind it and calls a
 * comet. On the tick the marker locks, kart 1 does `reaction`.
 */
function strike(speed: SpeedClass, reaction: Reaction): { hit: boolean; miss: number } {
  const world = createWorld({ ...makeSetup(2), speed }, plaza);
  for (const k of world.karts) world.setControl(k.id, 'local');
  skipCountdown(world);
  const pins: Pins = { 0: [10, 0] };
  const leader = world.karts[1]!;
  const drive = { ...neutralInput(), throttle: 1 };
  place(world, 1, 30, 0, TOP_SPEED[speed]);
  world.setInput(1, drive);
  run(world, 30, pins);

  give(world, 0, Item.Comet);
  if (reaction === 'turbo') give(world, 1, Item.Turbo);
  tap(world, 0, pins);
  const comet = world.entities[0]!;
  expect(comet).toMatchObject({ kind: 'comet', target: 1 });

  const events: SimEvent[] = [];
  let locked = false;
  let miss = -1;
  while (world.entities.length > 0) {
    if (!locked && comet.phase === 1) {
      locked = true;
      if (reaction === 'brake') world.setInput(1, { ...neutralInput(), brake: 1 });
      if (reaction === 'turbo') world.setInput(1, { ...drive, item: true });
    }
    const tick = run(world, 1, pins);
    if (tick.some((e) => e.type === 'cometImpact')) miss = distance(comet.pos, leader.pos);
    events.push(...tick);
  }
  expect(locked).toBe(true);
  expect(miss).toBeGreaterThanOrEqual(0);
  if (reaction === 'turbo') expect(events).toContainEqual({ type: 'itemUsed', kart: 1, item: Item.Turbo });
  return { hit: events.some((e) => e.type === 'hit' && e.kart === 1 && e.by === 'comet'), miss };
}

describe('dodging a Comet Strike under the real driving model', () => {
  for (const speed of SPEED_CLASSES) {
    describe(`${speed} class`, () => {
      it('hits a kart that carries on at constant speed', () => {
        const { hit, miss } = strike(speed, 'carry on');
        expect(hit).toBe(true);
        expect(miss).toBeLessThan(1);
      });

      it('misses a kart that brakes hard when the marker locks', () => {
        const { hit, miss } = strike(speed, 'brake');
        expect(hit).toBe(false);
        expect(miss).toBeGreaterThan(ITEMS.cometRadius + 2);
      });

      it('misses a kart that fires a Turbo Cell when the marker locks', () => {
        const { hit, miss } = strike(speed, 'turbo');
        expect(hit).toBe(false);
        // Not a knife edge, even for the slowest kart.
        expect(miss).toBeGreaterThan(ITEMS.cometRadius + 0.25);
      });
    });
  }
});
