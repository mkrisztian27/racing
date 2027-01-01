import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@/core/sim';
import { Item, ROLLABLE_ITEMS, type ItemId } from '@/core/types';
import { createEntity } from '@/sim/items/entities';
import { oddsRow, rollItem } from '@/sim/items/roll';
import { give, run, soloWorld, tap, type Pins } from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { TICK_RATE } from '@/sim/tuning';
import { ITEMS, ITEM_ODDS } from '@/sim/tuning-items';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

// The oval's west straight is flat and straight between s = 50 and s = 115; the first turn (to
// the right) runs from about s = 160 to s = 300. Item boxes stand at s = 106.8 and s = 407.3.
const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
function of<T extends SimEvent['type']>(events: SimEvent[], type: T): Ev<T>[] {
  return events.filter((e): e is Ev<T> => e.type === type);
}
const seconds = (s: number): number => Math.round(s * TICK_RATE);

/** A world with karts standing on the straight at the given [s, d] places, ranks settled. */
function lineUp(places: [number, number][], upgrades = {}): { world: World; pins: Pins } {
  const world = soloWorld(track, places.length, upgrades);
  const pins: Pins = {};
  places.forEach((p, i) => (pins[i] = p));
  run(world, 1, pins);
  return { world, pins };
}

describe('item boxes and the roulette', () => {
  it('a kart with an empty slot takes a box, spins the roulette and gets an item', () => {
    const box = track.itemBoxes[1]!;
    const { world, pins } = lineUp([[60, 0]]);
    pins[0] = [box.s, box.d];
    const taken = run(world, 1, pins);
    expect(of(taken, 'boxTaken')).toEqual([{ type: 'boxTaken', kart: 0, box: 1 }]);
    expect(world.boxTimers[1]).toBeGreaterThan(ITEMS.boxRespawn - 0.1);
    expect(world.karts[0]!.rouletteT).toBeGreaterThan(ITEMS.rouletteTime - 0.1);
    expect(world.drainNetEvents()).toContainEqual({ e: 'box', kart: 0, box: 1 });

    const rolling = run(world, seconds(ITEMS.rouletteTime) - 3, pins);
    expect(of(rolling, 'itemGot')).toHaveLength(0);
    const got = of(run(world, 6, pins), 'itemGot');
    expect(got).toHaveLength(1);
    expect(world.karts[0]!.item).toBe(got[0]!.item);
    expect(world.karts[0]!.item).not.toBe(Item.None);
    expect(world.karts[0]!.rouletteT).toBe(0);

    // The box comes back after its respawn time, and a kart that holds something leaves it alone.
    const later = run(world, seconds(ITEMS.boxRespawn), pins);
    expect(world.boxTimers[1]).toBe(0);
    expect(of(later, 'boxTaken')).toHaveLength(0);
    give(world, 0, Item.None, 0);
    expect(of(run(world, 1, pins), 'boxTaken')).toHaveLength(1);
  });

  it('the item button stops the roulette early, but not before the minimum spin', () => {
    const box = track.itemBoxes[2]!;
    const { world, pins } = lineUp([[box.s, box.d]]);
    run(world, seconds(ITEMS.rouletteMinTime) - 6, pins);
    expect(of(tap(world, 0, pins), 'itemGot')).toHaveLength(0);
    run(world, 8, pins);
    const events = tap(world, 0, pins);
    expect(of(events, 'itemGot')).toHaveLength(1);
    // The press that stops the roulette does not also fire the item.
    expect(of(events, 'itemUsed')).toHaveLength(0);
    expect(world.karts[0]!.item).not.toBe(Item.None);
  });

  it('the Magnet upgrade doubles the pickup reach', () => {
    const box = track.itemBoxes[0]!;
    const { world, pins } = lineUp(
      [
        [60, 0],
        [70, 0],
      ],
      { 1: ['magnet'] },
    );
    pins[0] = [box.s - 3, box.d];
    expect(of(run(world, 2, pins), 'boxTaken')).toHaveLength(0);
    pins[0] = [60, 0];
    pins[1] = [box.s - 3, box.d];
    expect(of(run(world, 2, pins), 'boxTaken')).toEqual([{ type: 'boxTaken', kart: 1, box: 0 }]);
  });

  it('the Spare Shield upgrade puts a shield in the slot at GO', () => {
    const world = soloWorld(track, 2, { 1: ['spareShield'] });
    const events = run(world, 1);
    expect(of(events, 'itemGot')).toEqual([{ type: 'itemGot', kart: 1, item: Item.Shield }]);
    expect(world.karts[0]!.item).toBe(Item.None);
    expect(world.karts[1]!.shieldT).toBe(0);
  });
});

describe('item odds', () => {
  it('stretches the position over the eight rows and shifts it back for Lucky Dip', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((r) => oddsRow(r, 8, 0))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect([1, 2].map((r) => oddsRow(r, 2, 0))).toEqual([0, 7]);
    expect([1, 2, 3, 4].map((r) => oddsRow(r, 4, 0))).toEqual([0, 2, 5, 7]);
    expect(oddsRow(1, 1, 0)).toBe(0);
    expect(oddsRow(1, 8, 2)).toBe(2);
    expect(oddsRow(7, 8, 2)).toBe(7);
  });

  it('rolls each position close to its row of the table', () => {
    const world = soloWorld(track, 8);
    world.time = 100;
    const n = 6000;
    for (let rank = 1; rank <= 8; rank++) {
      const k = world.karts[0]!;
      k.rank = rank;
      const counts = new Map<ItemId, number>();
      for (let i = 0; i < n; i++) {
        const item = rollItem(world, k);
        counts.set(item, (counts.get(item) ?? 0) + 1);
      }
      ITEM_ODDS[rank - 1]!.forEach((percent, column) => {
        const share = ((counts.get(ROLLABLE_ITEMS[column]!) ?? 0) / n) * 100;
        if (percent === 0) expect(share).toBe(0);
        else expect(Math.abs(share - percent)).toBeLessThan(2.5);
      });
    }
  });

  it('never rolls a comet early in the race or while one is in the sky', () => {
    const world = soloWorld(track, 8);
    const last = world.karts[7]!;
    last.rank = 8;
    world.time = ITEMS.cometEarliest - 1;
    const early = Array.from({ length: 2000 }, () => rollItem(world, last));
    expect(early).not.toContain(Item.Comet);
    // What would have been a comet comes out as a Turbo Cell.
    expect(early.filter((i) => i === Item.Turbo).length / 2000).toBeGreaterThan(0.15);

    world.time = 100;
    expect(Array.from({ length: 500 }, () => rollItem(world, last))).toContain(Item.Comet);
    createEntity(world, 'comet', 9, 0, { ribbon: 0, s: 80, d: 0, h: 0 }, 0, 0, 1);
    expect(Array.from({ length: 2000 }, () => rollItem(world, last))).not.toContain(Item.Comet);
  });
});
