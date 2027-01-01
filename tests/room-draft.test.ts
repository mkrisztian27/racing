/** The upgrade draft between cup races: the board, the order, timers, and picks that are refused. */
import { describe, expect, it } from 'vitest';
import type { DraftState, RoomAuthority } from '@/core/net';
import type { RaceResult, RaceSetup } from '@/core/sim';
import { PILOT_IDS } from '@/core/types';
import { createRoomAuthority, type RoomOptions } from '@/game/room';
import { DRAFT } from '@/game/tuning';

const PICK_MS = DRAFT.pickSeconds * 1000;

/** A cup room with the given people (the first is the host) and computer drivers filling the grid. */
function cupRoom(humans: string[], options: RoomOptions = {}, fillCpu = true): RoomAuthority {
  const room = createRoomAuthority('ABCDE', { mode: 'cup', fillCpu }, { seed: 3, ...options });
  humans.forEach((id, i) =>
    room.addPlayer({ id, name: id.toUpperCase(), pilot: PILOT_IDS[i]!, host: i === 0 }),
  );
  return room;
}

/** Results with the entrants finishing in the given order. */
function finish(setup: RaceSetup, order: string[]): RaceResult[] {
  return order.map((entrant, i) => {
    const k = setup.karts.find((kart) => kart.entrant === entrant)!;
    return {
      kart: k.id,
      entrant,
      name: k.name,
      pilot: k.pilot,
      seat: k.seat,
      human: k.human,
      rank: i + 1,
      time: 60 + i,
      bestLap: 20,
      finished: true,
    };
  });
}

function race(room: RoomAuthority, seed: number, order: string[]): RaceSetup {
  const setup = room.beginRace(seed);
  room.raceStarted();
  room.endRace(finish(setup, order));
  return setup;
}

function draftOf(room: RoomAuthority): DraftState {
  return room.state.cup!.draft!;
}

function picker(room: RoomAuthority): string | undefined {
  const draft = draftOf(room);
  return draft.order[draft.turn];
}

function firstFree(room: RoomAuthority): number {
  return draftOf(room).cards.findIndex((c) => c.takenBy === null);
}

/** Every person still to pick takes the first free card. */
function everyonePicks(room: RoomAuthority): void {
  for (let id = picker(room); id !== undefined; id = picker(room))
    expect(room.pick(id, firstFree(room))).toBe(true);
}

const HUMANS = ['a', 'b', 'c', 'd'];
const RACE_1 = ['a', 'cpu:0', 'b', 'cpu:1', 'c', 'cpu:2', 'd', 'cpu:3'];

describe('room: upgrade draft', () => {
  /** Four people and four computer drivers, just after the first race, the draft not yet open. */
  function afterRaceOne(options: RoomOptions = {}, seed = 11): RoomAuthority {
    const room = cupRoom(HUMANS, options);
    race(room, seed, RACE_1);
    return room;
  }

  it('times each person out after the pick time and takes a random free card for them', () => {
    const room = afterRaceOne();
    room.advance(1000);
    let changes = 0;
    room.onChange = () => changes++;
    expect(picker(room)).toBe('d');
    room.update(1000 + PICK_MS - 1);
    expect(changes).toBe(0);
    expect(picker(room)).toBe('d');

    // d runs out of time; cpu:2 follows at once; c gets a full timer of their own.
    room.update(1000 + PICK_MS);
    expect(changes).toBe(1);
    expect(picker(room)).toBe('c');
    expect(draftOf(room).deadline).toBe(1000 + 2 * PICK_MS);
    expect(draftOf(room).cards.filter((c) => c.takenBy === 'd')).toHaveLength(1);
    expect(room.state.cup!.entrants.find((e) => e.id === 'd')!.upgrades).toHaveLength(1);

    // Even a very late tick costs only the person whose timer ran out.
    room.update(10_000_000);
    expect(picker(room)).toBe('b');
    room.update(10_000_000);
    expect(picker(room)).toBe('b');
    room.update(10_000_000 + PICK_MS);
    room.update(10_000_000 + 2 * PICK_MS);
    expect(picker(room)).toBeUndefined();
    expect(draftOf(room).cards.filter((c) => c.takenBy === null)).toHaveLength(1);
    room.update(10_000_000 + 3 * PICK_MS);
    expect(changes).toBe(4);
    expect(room.advance(0)).toBe('loading');
  });

  it('starts the next timer from the host clock when one is supplied', () => {
    let clock = 0;
    const room = afterRaceOne({ now: () => clock });
    room.advance(1000);
    clock = 4000;
    expect(room.pick('d', firstFree(room))).toBe(true);
    expect(picker(room)).toBe('c');
    expect(draftOf(room).deadline).toBe(4000 + PICK_MS);
  });

  it('refuses picks out of turn, taken cards, cards that do not exist and picks outside a draft', () => {
    const room = afterRaceOne();
    expect(room.pick('d', 0)).toBe(false);
    room.advance(1000);
    let changes = 0;
    room.onChange = () => changes++;
    const taken = draftOf(room).cards.findIndex((c) => c.takenBy !== null);
    const free = firstFree(room);
    expect(room.pick('c', free)).toBe(false);
    expect(room.pick('a', free)).toBe(false);
    expect(room.pick('cpu:2', free)).toBe(false);
    expect(room.pick('nobody', free)).toBe(false);
    expect(room.pick('d', taken)).toBe(false);
    for (const card of [-1, 9, 1.5, Number.NaN]) expect(room.pick('d', card)).toBe(false);
    expect(changes).toBe(0);
    expect(room.pick('d', free)).toBe(true);
    expect(room.pick('d', firstFree(room))).toBe(false);
    expect(changes).toBe(1);
    everyonePicks(room);
    expect(room.pick('a', firstFree(room))).toBe(false);
    room.advance(2000);
    expect(room.pick('a', 0)).toBe(false);
  });

  it('picks at once for someone who is away, and for someone who leaves on their turn', () => {
    const room = afterRaceOne();
    room.dropPlayer('d');
    room.advance(1000);
    // cpu:3, d (away) and cpu:2 have all picked; c is on the clock.
    expect(picker(room)).toBe('c');
    expect(draftOf(room).turn).toBe(3);
    room.dropPlayer('c');
    expect(picker(room)).toBe('b');
    room.removePlayer('b');
    expect(picker(room)).toBe('a');
    room.restorePlayer('c');
    expect(room.pick('a', firstFree(room))).toBe(true);
    expect(picker(room)).toBeUndefined();
    for (const e of room.state.cup!.entrants) expect(e.upgrades).toHaveLength(1);
  });

  it('draws the same board for the same seeds and different boards for different races', () => {
    const board = (roomSeed: number, raceSeed: number): string => {
      const room = afterRaceOne({ seed: roomSeed }, raceSeed);
      room.advance(0);
      room.update(PICK_MS);
      return JSON.stringify(room.state.cup!.draft);
    };
    expect(board(3, 11)).toBe(board(3, 11));
    const boards = new Set<string>();
    for (let s = 1; s <= 10; s++) boards.add(board(3, s)).add(board(s + 100, 11));
    expect(boards.size).toBeGreaterThan(15);
  });

  it('prefers a card the entrant does not already own when picking for them', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const room = cupRoom(['a'], { seed });
      const order = ['a', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5', 'cpu:6'];
      race(room, seed, order);
      room.advance(0);
      room.update(PICK_MS);
      room.advance(0);
      race(room, seed + 50, order);
      room.advance(0);
      room.update(PICK_MS);
      for (const e of room.state.cup!.entrants) expect(new Set(e.upgrades).size, `${seed} ${e.id}`).toBe(2);
    }
  });
});
