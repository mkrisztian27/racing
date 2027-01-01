import { describe, expect, it } from 'vitest';
import { isFiniteVec } from '@/core/math';
import { Rng } from '@/core/rng';
import type { NetEvent, SimEvent } from '@/core/sim';
import { Item, ROLLABLE_ITEMS } from '@/core/types';
import {
  give,
  makePair,
  place,
  placeBoth,
  press,
  recover,
  release,
  run,
  runPair,
  soloWorld,
  stepPair,
  type Pair,
  type Pins,
} from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { BOOST, TICK_RATE } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import type { World } from '@/sim/world';
import { eventOwner } from '@/net/protocol';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
function of<T extends SimEvent['type']>(events: SimEvent[], type: T): Ev<T>[] {
  return events.filter((e): e is Ev<T> => e.type === type);
}
const seconds = (s: number): number => Math.round(s * TICK_RATE);

/**
 * Device A owns kart 0 (behind), device B owns kart 1 (ahead, leading). A few ticks run first so
 * both devices have each other's karts and agree on the order.
 */
function duel(sA: number, sB: number, latency = 0, dB = 0): { pair: Pair; pins: Pins } {
  const pair = makePair(track, 2, [0], latency);
  const pins: Pins = { 0: [sA, 0], 1: [sB, dB] };
  placeBoth(pair, 0, sA, 0);
  placeBoth(pair, 1, sB, dB);
  runPair(pair, 3, pins);
  expect(pair.a.karts.map((k) => k.rank)).toEqual(pair.b.karts.map((k) => k.rank));
  return { pair, pins };
}

/** Presses the item button of a kart on the device that owns it, for one tick. */
function tapOn(pair: Pair, world: World, kart: number, pins: Pins): void {
  press(world, kart);
  stepPair(pair, pins);
  release(world, kart);
  stepPair(pair, pins);
}

/** Holds the pinned karts on both devices, as stepPair does, for a test that steps one device by hand. */
function hold(pair: Pair, pins: Pins): void {
  for (const world of [pair.a, pair.b]) {
    for (const k of world.karts) {
      const pin = pins[k.id];
      if (pin && world.owns(k)) place(world, k.id, pin[0], pin[1]);
    }
  }
}

function clearEvents(pair: Pair): void {
  pair.eventsA.length = 0;
  pair.eventsB.length = 0;
}

describe('items across two devices', () => {
  it('a bolt fired on A hits on B: B decides, A sees the bolt vanish and the hit', () => {
    const { pair, pins } = duel(60, 100, 4);
    give(pair.a, 0, Item.Bolt);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(1.2), pins);

    expect(of(pair.eventsB, 'entitySpawn')).toMatchObject([{ kind: 'bolt', owner: 0 }]);
    expect(of(pair.eventsB, 'itemUsed')).toEqual([{ type: 'itemUsed', kart: 0, item: Item.Bolt }]);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }]);
    expect(pair.b.karts[1]!.spinT).toBeGreaterThan(0);
    // A showed the hit exactly once — from B's event, not from its own guess.
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }]);
    expect(of(pair.eventsA, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'hit' }]);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
  });

  it('an entity made from a delayed event is caught up to where its owner has it', () => {
    const { pair, pins } = duel(60, 300, 9);
    give(pair.a, 0, Item.Bolt);
    tapOn(pair, pair.a, 0, pins);
    expect(pair.b.entities).toHaveLength(0);
    runPair(pair, 12, pins);
    const onA = pair.a.entities[0]!;
    const onB = pair.b.entities[0]!;
    expect(onB.id).toBe(onA.id);
    expect(onB.age).toBeCloseTo(onA.age, 6);
    expect(onB.at.s).toBeCloseTo(onA.at.s, 4);
    expect(onB.at.d).toBeCloseTo(onA.at.d, 4);
    // With nobody in the way it expires on both devices by itself.
    runPair(pair, seconds(ITEMS.boltTtl), pins);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
    expect(of(pair.eventsA, 'hit')).toHaveLength(0);
  });

  it('a mine dropped on A catches the kart of B', () => {
    const { pair, pins } = duel(80, 110, 2);
    give(pair.a, 0, Item.Mine);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(0.6), pins);
    expect(pair.b.entities).toMatchObject([{ kind: 'mine', owner: 0 }]);
    pins[1] = [80 - ITEMS.mineDropBehind, 0];
    runPair(pair, 10, pins);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'mine', attacker: 0 }]);
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'mine', attacker: 0 }]);
    expect(of(pair.eventsA, 'entityGone')).toMatchObject([{ kind: 'mine', why: 'hit' }]);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
  });

  it('a seeker fired on A warns and hits the kart of B', () => {
    const { pair, pins } = duel(60, 115, 3, 4);
    give(pair.a, 0, Item.Seeker);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(2), pins);
    expect(of(pair.eventsB, 'targeted')).toEqual([{ type: 'targeted', kart: 1, by: 'seeker' }]);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'seeker', attacker: 0 }]);
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'seeker', attacker: 0 }]);
    expect(of(pair.eventsA, 'entityGone')).toMatchObject([{ kind: 'seeker', why: 'hit' }]);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
  });

  it('a pulse fired on A spins out the kart of B and clears the mine B dropped', () => {
    const { pair, pins } = duel(80, 95, 3);
    give(pair.b, 1, Item.Mine);
    tapOn(pair, pair.b, 1, pins);
    runPair(pair, 6, pins);
    expect(pair.a.entities).toMatchObject([{ kind: 'mine', owner: 1 }]);
    give(pair.b, 1, Item.Turbo);
    clearEvents(pair);

    give(pair.a, 0, Item.Pulse);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(1), pins);
    expect(of(pair.eventsB, 'pulse')).toMatchObject([{ kart: 0 }]);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'pulse', attacker: 0 }]);
    expect(pair.b.karts[1]!.item).toBe(Item.None);
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'pulse', attacker: 0 }]);
    expect(pair.a.karts[0]!.spinT).toBe(0);
    // The device that fired the pulse decides which entities it destroys.
    expect(of(pair.eventsB, 'entityGone').map((e) => [e.kind, e.why])).toContainEqual(['mine', 'blocked']);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
  });

  it('a comet called on A lands on the leader on B', () => {
    const { pair, pins } = duel(60, 100, 3);
    give(pair.a, 0, Item.Comet);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(1), pins);
    expect(of(pair.eventsB, 'targeted')).toEqual([{ type: 'targeted', kart: 1, by: 'comet' }]);
    expect(pair.b.entities).toMatchObject([{ kind: 'comet', target: 1, owner: 0 }]);
    expect(pair.b.entities[0]!.id).toBe(pair.a.entities[0]!.id);
    runPair(pair, seconds(ITEMS.cometTrack + ITEMS.cometLock), pins);
    expect(of(pair.eventsB, 'cometImpact')).toHaveLength(1);
    expect(of(pair.eventsA, 'cometImpact')).toHaveLength(1);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'comet', attacker: 0 }]);
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'comet', attacker: 0 }]);
    expect(pair.a.entities).toHaveLength(0);
    expect(pair.b.entities).toHaveLength(0);
  });

  it('a guest may send everything its kart does: the host relays a Shock Pulse and a Comet Strike', () => {
    // The host passes on a guest's event only if it speaks for the guest's own kart (or ends an
    // entity): anything else is dropped, and with it the pulse or comet on every other device.
    for (const item of [Item.Pulse, Item.Comet, Item.Bolt, Item.Seeker, Item.Mine]) {
      const { pair, pins } = duel(60, 100);
      pair.a.drainNetEvents();
      give(pair.a, 0, item);
      press(pair.a, 0);
      hold(pair, pins);
      pair.a.step();
      const sent = pair.a.drainNetEvents();
      expect(sent.map((ev) => eventOwner(ev))).toEqual([0, 0]);
      expect(sent.map((ev) => ev.e)).toEqual(['use', 'spawn']);
    }
  });

  it('a pulse and a comet of a guest still work when only relayed events get through', () => {
    const relayed = (pair: Pair): void => {
      pair.toB = pair.toB.filter(([, ev]) => eventOwner(ev) === 0 || eventOwner(ev) === 'any');
      pair.toA = pair.toA.filter(([, ev]) => eventOwner(ev) === 1 || eventOwner(ev) === 'any');
    };
    const steps = (pair: Pair, ticks: number, pins: Pins): void => {
      for (let i = 0; i < ticks; i++) {
        stepPair(pair, pins);
        relayed(pair);
      }
    };
    for (const item of [Item.Pulse, Item.Comet]) {
      const { pair, pins } = duel(80, 95, 3);
      give(pair.a, 0, item);
      press(pair.a, 0);
      steps(pair, 1, pins);
      release(pair.a, 0);
      steps(pair, seconds(ITEMS.cometTrack + ITEMS.cometLock + 1), pins);
      const by = item === Item.Pulse ? 'pulse' : 'comet';
      expect(of(pair.eventsB, 'entitySpawn')).toMatchObject([{ kind: by, owner: 0 }]);
      expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by, attacker: 0 }]);
      expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by, attacker: 0 }]);
      expect(pair.a.entities).toHaveLength(0);
      expect(pair.b.entities).toHaveLength(0);
    }
  });

  it('a kart warping on A knocks over the kart of B', () => {
    const { pair, pins } = duel(80, 82);
    give(pair.a, 0, Item.Warp);
    tapOn(pair, pair.a, 0, pins);
    pair.a.karts[0]!.warpT = BOOST.warpTime;
    runPair(pair, 20, pins);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'warp', attacker: 0 }]);
    expect(of(pair.eventsA, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'warp', attacker: 0 }]);
    expect(of(pair.eventsB, 'itemUsed')).toEqual([{ type: 'itemUsed', kart: 0, item: Item.Warp }]);
  });

  it('a shield on B blocks exactly one hit from A, and A hears the pop', () => {
    const { pair, pins } = duel(60, 90, 2);
    give(pair.b, 1, Item.Shield);
    tapOn(pair, pair.b, 1, pins);
    give(pair.a, 0, Item.Bolt);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(1), pins);
    expect(of(pair.eventsB, 'shieldPop')).toEqual([{ type: 'shieldPop', kart: 1 }]);
    expect(of(pair.eventsA, 'shieldPop')).toEqual([{ type: 'shieldPop', kart: 1 }]);
    expect(of(pair.eventsA, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'blocked' }]);
    expect(of(pair.eventsB, 'hit')).toHaveLength(0);
    expect(pair.b.karts[1]!.spinT).toBe(0);

    recover(pair.b, 1);
    give(pair.a, 0, Item.Bolt);
    tapOn(pair, pair.a, 0, pins);
    runPair(pair, seconds(1), pins);
    expect(of(pair.eventsB, 'hit')).toEqual([{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }]);
    expect(of(pair.eventsA, 'hit')).toHaveLength(1);
    expect(of(pair.eventsB, 'shieldPop')).toHaveLength(1);
  });

  it('a box taken on A disappears on B until it comes back', () => {
    const box = track.itemBoxes[2]!;
    const { pair, pins } = duel(60, 100, 2);
    pins[0] = [box.s, box.d];
    runPair(pair, 4, pins);
    expect(of(pair.eventsA, 'boxTaken')).toEqual([{ type: 'boxTaken', kart: 0, box: 2 }]);
    expect(of(pair.eventsB, 'boxTaken')).toEqual([{ type: 'boxTaken', kart: 0, box: 2 }]);
    expect(pair.b.boxTimers[2]).toBeGreaterThan(ITEMS.boxRespawn - 0.2);

    // B drives over the same spot: nothing to take.
    pins[0] = [60, 0];
    pins[1] = [box.s, box.d];
    runPair(pair, 20, pins);
    expect(of(pair.eventsB, 'boxTaken')).toHaveLength(1);
    expect(pair.b.karts[1]!.rouletteT).toBe(0);
    runPair(pair, seconds(ITEMS.boxRespawn), pins);
    expect(of(pair.eventsB, 'boxTaken')).toContainEqual({ type: 'boxTaken', kart: 1, box: 2 });
    expect(pair.a.boxTimers[2]).toBeGreaterThan(0);
  });

  it('a removal that overtakes its own spawn keeps the entity from appearing', () => {
    const { pair } = duel(60, 100);
    const b = pair.b;
    const spawn: NetEvent = {
      e: 'spawn',
      id: 5,
      kind: 'mine',
      owner: 0,
      at: { ribbon: 0, s: 90, d: 0, h: 0 },
      vs: 0,
      vd: 0,
      target: -1,
      time: b.time - 0.1,
    };
    b.applyRemoteEvent({ e: 'gone', id: 5, why: 'hit' });
    b.applyRemoteEvent(spawn);
    expect(b.entities).toHaveLength(0);
    // The same id much later is a new entity.
    b.applyRemoteEvent({ ...spawn, time: b.time + 1 });
    expect(b.entities).toHaveLength(1);
    // A repeated spawn does not duplicate it, and one that is already too old is not created.
    b.applyRemoteEvent({ ...spawn, time: b.time + 1 });
    b.applyRemoteEvent({ ...spawn, id: 6, time: b.time - ITEMS.mineTtl - 1 });
    expect(b.entities).toHaveLength(1);
  });

  it('ignores malformed events instead of breaking', () => {
    const { pair } = duel(60, 100);
    const b = pair.b;
    const bad = [
      {
        e: 'spawn',
        id: 7,
        kind: 'bolt',
        owner: 0,
        at: { ribbon: 9, s: 10, d: 0, h: 0 },
        vs: 55,
        vd: 0,
        target: -1,
        time: 0,
      },
      {
        e: 'spawn',
        id: 8,
        kind: 'bolt',
        owner: 0,
        at: { ribbon: 0, s: NaN, d: 0, h: 0 },
        vs: 55,
        vd: 0,
        target: -1,
        time: 0,
      },
      {
        e: 'spawn',
        id: 9,
        kind: 'bolt',
        owner: 42,
        at: { ribbon: 0, s: 10, d: 0, h: 0 },
        vs: 55,
        vd: 0,
        target: -1,
        time: 0,
      },
      { e: 'spawn', id: 10, kind: 'bolt', owner: 0, vs: 55, vd: 0, target: -1, time: 0 },
      {
        e: 'spawn',
        id: 11,
        kind: 'teapot',
        owner: 0,
        at: { ribbon: 0, s: 10, d: 0, h: 0 },
        vs: 55,
        vd: 0,
        target: -1,
        time: 0,
      },
      {
        e: 'spawn',
        id: 13,
        kind: 'comet',
        owner: 0,
        at: { ribbon: 0, s: 10, d: 0, h: 0 },
        vs: 0,
        vd: 0,
        target: 42,
        time: 0,
      },
      {
        e: 'spawn',
        id: 14,
        kind: 'pulse',
        owner: 42,
        at: { ribbon: 0, s: 10, d: 0, h: 0 },
        vs: 0,
        vd: 0,
        target: -1,
        time: 0,
      },
      { e: 'pulse', kart: 42, at: { ribbon: 0, s: 10, d: 0, h: 0 }, time: 0 },
      { e: 'comet', id: 12, owner: 0, target: 42, time: 0 },
      { e: 'box', kart: 0, box: 999 },
      { e: 'hit', kart: 42, by: 'bolt', attacker: 0, entity: 0 },
      { e: 'gone', id: 424242, why: 'hit' },
    ];
    for (const ev of bad) expect(() => b.applyRemoteEvent(ev as unknown as NetEvent)).not.toThrow();
    expect(b.entities).toHaveLength(0);
    b.step();
    expect(of(b.drainEvents(), 'hit')).toHaveLength(0);
  });
});

describe('a long messy race', () => {
  /** Eight karts standing around the track fire random items for 25 seconds. */
  function chaos(seed: number): { log: string; world: World } {
    const world = soloWorld(track, 8, {}, seed);
    const dice = new Rng(seed * 31 + 1);
    world.karts.forEach((k, i) => place(world, k.id, 40 + i * 14, (i % 3) * 3 - 3));
    run(world, 1);
    // Later in the race, when comets are allowed.
    world.tick += 40 * TICK_RATE;
    const log: SimEvent[] = [];
    for (let tick = 0; tick < seconds(25); tick++) {
      for (const k of world.karts) {
        const go = dice.chance(0.04);
        if (go && k.item === Item.None) give(world, k.id, dice.pick(ROLLABLE_ITEMS), 3);
        // Spins and invulnerability are cleared now and then so that karts keep getting hit.
        if (dice.chance(0.01)) recover(world, k.id);
        world.setInput(k.id, {
          steer: 0,
          throttle: 0,
          brake: 0,
          drift: false,
          item: go,
          lookBack: dice.chance(0.2),
        });
      }
      log.push(...run(world, 1));
      for (const e of world.entities) {
        expect(e.age).toBeLessThan(e.ttl);
        expect(isFiniteVec(e.pos) && isFiniteVec(e.prevPos)).toBe(true);
        expect(Number.isFinite(e.at.s + e.at.d + e.at.h + e.vs + e.vd + e.phase)).toBe(true);
      }
    }
    for (const k of world.karts) {
      expect(isFiniteVec(k.pos) && isFiniteVec(k.vel)).toBe(true);
      expect(Number.isFinite(k.shieldT + k.rouletteT + k.boostT + k.spinT + k.itemCount)).toBe(true);
    }
    return { log: JSON.stringify(log), world };
  }

  it('never produces NaN, never keeps an entity past its ttl, and uses every kind of item', () => {
    const { log, world } = chaos(3);
    const events = JSON.parse(log) as SimEvent[];
    const used = new Set(of(events, 'itemUsed').map((e) => e.item));
    for (const item of ROLLABLE_ITEMS) expect(used).toContain(item);
    expect(new Set(of(events, 'hit').map((e) => e.by)).size).toBeGreaterThanOrEqual(4);
    const spawned = of(events, 'entitySpawn').map((e) => e.id);
    expect(new Set(spawned).size).toBe(spawned.length);
    // Everything left in the world goes away by itself once the karts stop firing.
    for (const k of world.karts)
      world.setInput(k.id, { steer: 0, throttle: 0, brake: 0, drift: false, item: false, lookBack: false });
    run(world, seconds(ITEMS.mineTtl) + 5);
    expect(world.entities).toHaveLength(0);
  });

  it('is deterministic for a given seed', () => {
    expect(chaos(5).log).toBe(chaos(5).log);
    expect(chaos(5).log).not.toBe(chaos(6).log);
  });
});
