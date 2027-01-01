import { describe, expect, it } from 'vitest';
import type { SimEvent } from '@/core/sim';
import { Item } from '@/core/types';
import { eventOwner } from '@/net/protocol';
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
import { TICK_RATE } from '@/sim/tuning';
import { ITEMS } from '@/sim/tuning-items';
import { makeOvalDef } from '@/tracks/placeholder';

// The host passes on a guest's event only if it speaks for the guest's own kart or reports the
// end of an entity (eventOwner in net/protocol.ts). Whatever an item sends has to fit that rule,
// or the item works for the host's player alone.
const track = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

type Ev<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;
function of<T extends SimEvent['type']>(events: SimEvent[], type: T): Ev<T>[] {
  return events.filter((e): e is Ev<T> => e.type === type);
}
const seconds = (s: number): number => Math.round(s * TICK_RATE);

/** Device A owns kart 0 (behind), device B owns kart 1 (ahead, leading). */
function duel(sA: number, sB: number, latency = 0): { pair: Pair; pins: Pins } {
  const pair = makePair(track, 2, [0], latency);
  const pins: Pins = { 0: [sA, 0], 1: [sB, 0] };
  placeBoth(pair, 0, sA, 0);
  placeBoth(pair, 1, sB, 0);
  runPair(pair, 3, pins);
  pair.eventsA.length = 0;
  pair.eventsB.length = 0;
  return { pair, pins };
}

describe('what an item sends, against the rule the host relays by', () => {
  it('every item that makes an entity announces it in the name of the kart that used it', () => {
    for (const item of [Item.Pulse, Item.Comet, Item.Bolt, Item.Seeker, Item.Mine]) {
      const { pair } = duel(60, 100);
      pair.a.drainNetEvents();
      give(pair.a, 0, item);
      press(pair.a, 0);
      place(pair.a, 0, 60);
      pair.a.step();
      const sent = pair.a.drainNetEvents();
      expect(sent.map((ev) => eventOwner(ev))).toEqual([0, 0]);
      expect(sent.map((ev) => ev.e)).toEqual(['use', 'spawn']);
    }
  });

  it('a Shock Pulse and a Comet Strike work when only events a guest may send get through', () => {
    const relay = (pair: Pair): void => {
      pair.toB = pair.toB.filter(([, ev]) => eventOwner(ev) === 0 || eventOwner(ev) === 'any');
      pair.toA = pair.toA.filter(([, ev]) => eventOwner(ev) === 1 || eventOwner(ev) === 'any');
    };
    const steps = (pair: Pair, ticks: number, pins: Pins): void => {
      for (let i = 0; i < ticks; i++) {
        stepPair(pair, pins);
        relay(pair);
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
});
