import { describe, expect, it } from 'vitest';
import type { NetEvent, SimEvent } from '@/core/sim';
import { Item } from '@/core/types';
import {
  give,
  makePair,
  place,
  placeBoth,
  press,
  release,
  runPair,
  stepPair,
  type Pair,
  type Pins,
} from '@/sim/items/testkit';
import { buildTrack } from '@/sim/track/build';
import { TICK_RATE, TOP_SPEED } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import { makeOvalDef } from '@/tracks/placeholder';

// Events that spend time on the wire: the receiving device has to make up for the delay, and it
// is the only one that may decide what the entity did to its karts in the meantime.
const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
function of<T extends SimEvent['type']>(events: SimEvent[], type: T): Ev<T>[] {
  return events.filter((e): e is Ev<T> => e.type === type);
}
const seconds = (s: number): number => Math.round(s * TICK_RATE);

/** Device A owns kart 0, device B owns kart 1; both stand where they are put. */
function standing(sA: number, sB: number, latency: number, dB = 0): { pair: Pair; pins: Pins } {
  const pair = makePair(track, 2, [0], latency);
  const pins: Pins = { 0: [sA, 0], 1: [sB, dB] };
  placeBoth(pair, 0, sA, 0);
  placeBoth(pair, 1, sB, dB);
  runPair(pair, 3, pins);
  pair.eventsA.length = 0;
  pair.eventsB.length = 0;
  return { pair, pins };
}

function fire(pair: Pair, pins: Pins, lookBack = false): void {
  press(pair.a, 0, lookBack);
  stepPair(pair, pins);
  release(pair.a, 0);
  stepPair(pair, pins);
}

const HIT_BY_BOLT = [{ type: 'hit', kart: 1, by: 'bolt', attacker: 0 }];

describe('a bolt whose spawn arrives late', () => {
  it('hits a kart standing close ahead, whatever the delay', () => {
    for (const latency of [0, 3, 6, 9]) {
      for (const gap of [2.5, 4, 6, 9, 14]) {
        const { pair, pins } = standing(60, 60 + gap, latency);
        give(pair.a, 0, Item.Bolt);
        fire(pair, pins);
        runPair(pair, latency + seconds(0.5), pins);
        expect(of(pair.eventsB, 'hit'), `${gap} m, ${latency} ticks`).toEqual(HIT_BY_BOLT);
        // The shooter hears of it and its own copy of the bolt goes away.
        expect(of(pair.eventsA, 'hit')).toEqual(HIT_BY_BOLT);
        expect(pair.a.entities).toHaveLength(0);
        expect(pair.b.entities).toHaveLength(0);
      }
    }
  });

  /** Both karts drive down the straight at top speed, B `gap` metres from A (negative: behind). */
  function convoy(gap: number, latency: number, lookBack: boolean): Pair {
    const pair = makePair(track, 2, [0], latency);
    const v = TOP_SPEED.race;
    let t = 0;
    const tick = (): void => {
      // Each device moves the kart it owns; the other one hears about it through the snapshots.
      place(pair.a, 0, 40 + v * t, 0, v);
      place(pair.b, 1, 40 + gap + v * t, 0, v);
      stepPair(pair);
      t += 1 / TICK_RATE;
    };
    for (let i = 0; i < 3; i++) tick();
    give(pair.a, 0, Item.Bolt);
    press(pair.a, 0, lookBack);
    tick();
    release(pair.a, 0);
    for (let i = 0; i < latency + seconds(0.4); i++) tick();
    return pair;
  }

  it('fired backwards hits the kart following close behind', () => {
    for (const latency of [0, 3, 6, 9]) {
      for (const gap of [-3, -5, -8, -12]) {
        const pair = convoy(gap, latency, true);
        expect(of(pair.eventsB, 'hit'), `${gap} m, ${latency} ticks`).toEqual(HIT_BY_BOLT);
        expect(pair.a.entities).toHaveLength(0);
      }
    }
  });

  it('fired forwards hits the kart driving just ahead', () => {
    for (const latency of [0, 3, 6, 9]) {
      for (const gap of [2.5, 3.5, 5]) {
        const pair = convoy(gap, latency, false);
        expect(of(pair.eventsB, 'hit'), `${gap} m, ${latency} ticks`).toEqual(HIT_BY_BOLT);
        expect(pair.a.entities).toHaveLength(0);
      }
    }
  });

  it('does not hit a kart it only passed beside, and ends up where its owner has it', () => {
    const { pair, pins } = standing(60, 66, 9, 5);
    give(pair.a, 0, Item.Bolt);
    fire(pair, pins);
    runPair(pair, 12, pins);
    expect(of(pair.eventsB, 'hit')).toHaveLength(0);
    const onA = pair.a.entities[0]!;
    const onB = pair.b.entities[0]!;
    expect(onB.id).toBe(onA.id);
    expect(onB.age).toBeCloseTo(onA.age, 6);
    expect(onB.at.s).toBeCloseTo(onA.at.s, 4);
  });

  it('respects a shield during the catch-up: the bolt is used up and the shield pops once', () => {
    const { pair, pins } = standing(60, 64, 6);
    pair.b.karts[1]!.shieldT = 5;
    give(pair.a, 0, Item.Bolt);
    fire(pair, pins);
    runPair(pair, 6 + seconds(0.5), pins);
    expect(of(pair.eventsB, 'hit')).toHaveLength(0);
    expect(of(pair.eventsB, 'shieldPop')).toEqual([{ type: 'shieldPop', kart: 1 }]);
    expect(of(pair.eventsA, 'entityGone')).toMatchObject([{ kind: 'bolt', why: 'blocked' }]);
    expect(pair.b.entities).toHaveLength(0);
  });
});

describe('a Shock Pulse whose event arrives late', () => {
  it('still sweeps once on the other device, however much of its life is already over', () => {
    for (const latency of [0, 12, 24, 26, 30, 45]) {
      const { pair, pins } = standing(80, 86, latency);
      give(pair.b, 1, Item.Turbo);
      give(pair.a, 0, Item.Pulse);
      fire(pair, pins);
      runPair(pair, latency + seconds(ITEMS.pulseTime) + 4, pins);
      expect(of(pair.eventsB, 'pulse'), `${latency} ticks`).toMatchObject([{ kart: 0 }]);
      expect(of(pair.eventsB, 'hit'), `${latency} ticks`).toEqual([
        { type: 'hit', kart: 1, by: 'pulse', attacker: 0 },
      ]);
      expect(pair.b.karts[1]!.item).toBe(Item.None);
      expect(pair.a.entities).toHaveLength(0);
      expect(pair.b.entities).toHaveLength(0);
    }
  });

  it('is dropped once it is too old to mean anything', () => {
    const { pair } = standing(80, 86, 0);
    const b = pair.b;
    const stale: NetEvent = {
      e: 'spawn',
      id: 77,
      kind: 'pulse',
      owner: 0,
      at: { ribbon: 0, s: 80, d: 0, h: 0 },
      vs: 0,
      vd: 0,
      target: -1,
      time: b.time - ITEMS.pulseLateMax - 0.1,
    };
    b.applyRemoteEvent(stale);
    expect(b.entities).toHaveLength(0);
    b.applyRemoteEvent({ ...stale, id: 78, time: b.time - ITEMS.pulseLateMax + 0.1 });
    expect(b.entities).toMatchObject([{ kind: 'pulse', owner: 0 }]);
  });
});
