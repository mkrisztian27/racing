/** The Nebula Cup: points, standings, tie-breaks, and people joining or leaving mid-cup. */
import { describe, expect, it } from 'vitest';
import { CUP_POINTS } from '@/core/catalog';
import type { DraftState, RoomAuthority } from '@/core/net';
import type { RaceResult, RaceSetup } from '@/core/sim';
import { PILOT_IDS, UPGRADE_IDS } from '@/core/types';
import { createRoomAuthority, handoverState, type RoomOptions } from '@/game/room';
import { seatNewcomers } from '@/game/room/cup';
import { DRAFT } from '@/game/tuning';
import { CUP_TRACKS } from '@/tracks';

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

function table(room: RoomAuthority): Array<[string, number]> {
  return room.state.cup!.entrants.map((e) => [e.id, e.points]);
}

const HUMANS = ['a', 'b', 'c', 'd'];
const RACE_1 = ['a', 'cpu:0', 'b', 'cpu:1', 'c', 'cpu:2', 'd', 'cpu:3'];
const RACE_2 = ['d', 'c', 'b', 'a', 'cpu:3', 'cpu:2', 'cpu:1', 'cpu:0'];
const RACE_3 = ['cpu:3', 'cpu:2', 'cpu:1', 'cpu:0', 'd', 'c', 'b', 'a'];

describe('room: Nebula Cup', () => {
  it('opens a cup over the three tracks with people and computer drivers as entrants', () => {
    const room = cupRoom(HUMANS);
    const setup = room.beginRace(1);
    const cup = room.state.cup!;
    expect(cup.tracks).toEqual([...CUP_TRACKS]);
    expect(cup).toMatchObject({ raceIndex: 0, draft: null, finished: false });
    expect(setup.trackId).toBe(CUP_TRACKS[0]);
    expect(cup.entrants.map((e) => e.id)).toEqual(['a', 'b', 'c', 'd', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3']);
    expect(cup.entrants.map((e) => e.seat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(cup.entrants.map((e) => e.human)).toEqual([true, true, true, true, false, false, false, false]);
    for (const e of cup.entrants) expect(e).toMatchObject({ points: 0, bestRank: 0, upgrades: [] });
    for (const k of setup.karts)
      expect(cup.entrants.find((e) => e.id === k.entrant)).toMatchObject({
        seat: k.seat,
        name: k.name,
        pilot: k.pilot,
      });
  });

  it('runs a whole cup: three races, two drafts, points, tie-breaks and the podium', () => {
    const room = cupRoom(HUMANS);
    const reverseTable = (): string[] => room.state.cup!.entrants.map((e) => e.id).reverse();

    // ---- race 1 ----
    const first = race(room, 11, RACE_1);
    expect(first.karts.slice(0, 4).every((k) => k.human)).toBe(true);
    expect(room.state.phase).toBe('results');
    expect(table(room)).toEqual([
      ['a', 15],
      ['cpu:0', 12],
      ['b', 10],
      ['cpu:1', 8],
      ['c', 6],
      ['cpu:2', 4],
      ['d', 2],
      ['cpu:3', 1],
    ]);
    expect(room.state.cup!.raceIndex).toBe(0);

    // ---- draft 1: last place first; the computer driver in last place has already picked ----
    expect(room.advance(1000)).toBe('draft');
    expect(room.state.cup!.raceIndex).toBe(1);
    let draft = draftOf(room);
    expect(draft.order).toEqual(['cpu:3', 'd', 'cpu:2', 'c', 'cpu:1', 'b', 'cpu:0', 'a']);
    expect(draft.cards).toHaveLength(9);
    expect(new Set(draft.cards.map((c) => c.upgrade)).size).toBe(9);
    for (const c of draft.cards) expect(UPGRADE_IDS).toContain(c.upgrade);
    expect(draft.turn).toBe(1);
    expect(draft.cards.filter((c) => c.takenBy === 'cpu:3')).toHaveLength(1);
    expect(draft.deadline).toBe(1000 + PICK_MS);
    expect(room.advance(1500)).toBe('draft');
    everyonePicks(room);
    draft = draftOf(room);
    expect(draft.turn).toBe(8);
    expect(draft.cards.filter((c) => c.takenBy === null)).toHaveLength(1);
    expect(new Set(draft.cards.map((c) => c.takenBy)).size).toBe(9);
    for (const e of room.state.cup!.entrants) {
      expect(e.upgrades).toEqual(draft.cards.filter((c) => c.takenBy === e.id).map((c) => c.upgrade));
      expect(e.upgrades).toHaveLength(1);
    }
    expect(room.advance(2000)).toBe('loading');
    expect(room.state.cup!.draft).toBeNull();

    // ---- race 2: the leader starts last, and everyone carries their upgrade ----
    const gridTwo = reverseTable();
    const second = race(room, 12, RACE_2);
    expect(second.trackId).toBe(CUP_TRACKS[1]);
    expect(second.karts.map((k) => k.entrant)).toEqual(gridTwo);
    expect(gridTwo).toEqual(['cpu:3', 'd', 'cpu:2', 'c', 'cpu:1', 'b', 'cpu:0', 'a']);
    expect(second.karts.map((k) => k.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (const k of second.karts) expect(k.upgrades).toHaveLength(1);
    expect(table(room)).toEqual([
      ['a', 23],
      ['b', 20],
      ['c', 18],
      ['d', 17],
      ['cpu:0', 13],
      ['cpu:1', 10],
      ['cpu:2', 8],
      ['cpu:3', 7],
    ]);

    // ---- draft 2 ----
    expect(room.advance(50_000)).toBe('draft');
    expect(draftOf(room).order).toEqual(['cpu:3', 'cpu:2', 'cpu:1', 'cpu:0', 'd', 'c', 'b', 'a']);
    expect(draftOf(room).turn).toBe(4);
    expect(draftOf(room).deadline).toBe(50_000 + PICK_MS);
    everyonePicks(room);
    expect(room.advance(51_000)).toBe('loading');

    // ---- race 3 ----
    const third = race(room, 13, RACE_3);
    expect(third.trackId).toBe(CUP_TRACKS[2]);
    expect(third.karts.map((k) => k.entrant)).toEqual([
      'cpu:3',
      'cpu:2',
      'cpu:1',
      'cpu:0',
      'd',
      'c',
      'b',
      'a',
    ]);
    for (const k of third.karts) {
      expect(k.upgrades).toHaveLength(2);
      expect(k.upgrades).toEqual(room.state.cup!.entrants.find((e) => e.id === k.entrant)!.upgrades);
    }
    // 22 points three ways and 20 points two ways: the better single finish goes first.
    expect(table(room)).toEqual([
      ['a', 24],
      ['d', 23],
      ['cpu:3', 22],
      ['c', 22],
      ['b', 22],
      ['cpu:0', 21],
      ['cpu:2', 20],
      ['cpu:1', 20],
    ]);
    expect(room.state.cup!.entrants.map((e) => e.bestRank)).toEqual([1, 1, 1, 2, 3, 2, 2, 3]);
    expect(table(room).reduce((sum, [, points]) => sum + points, 0)).toBe(
      3 * CUP_POINTS.reduce((a, b) => a + b, 0),
    );

    // ---- podium, then back to the lobby ----
    expect(room.state.cup!.finished).toBe(false);
    expect(room.advance(99_000)).toBe('podium');
    expect(room.state.cup).toMatchObject({ finished: true, raceIndex: 2, draft: null });
    expect(room.state.cup!.entrants.slice(0, 3).map((e) => e.id)).toEqual(['a', 'd', 'cpu:3']);
    expect(room.advance(99_500)).toBe('lobby');
    expect(room.state.cup).toBeNull();
    expect(room.state.players.map((p) => p.id)).toEqual(HUMANS);

    // A new cup starts clean.
    const fresh = room.beginRace(14);
    expect(fresh.trackId).toBe(CUP_TRACKS[0]);
    expect(fresh.karts.every((k) => k.upgrades.length === 0)).toBe(true);
    expect(room.state.cup!.entrants.every((e) => e.points === 0)).toBe(true);
  });

  it('breaks a tie on points and best finish by seat', () => {
    const room = cupRoom(['a', 'b'], {}, false);
    expect(race(room, 1, ['b', 'a']).karts).toHaveLength(2);
    expect(table(room)).toEqual([
      ['b', 15],
      ['a', 12],
    ]);
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    race(room, 2, ['a', 'b']);
    expect(table(room)).toEqual([
      ['a', 27],
      ['b', 27],
    ]);
  });

  it('scores only what the results say: unknown entrants and bad places earn nothing', () => {
    const room = cupRoom(['a', 'b'], {}, false);
    const setup = room.beginRace(1);
    room.raceStarted();
    const [first] = finish(setup, ['a', 'b']);
    room.endRace([
      first!,
      { ...first!, entrant: 'ghost', rank: 1 },
      { ...first!, entrant: 'b', rank: 2.5 },
      { ...first!, entrant: 'a', rank: 2 },
    ]);
    expect(table(room)).toEqual([
      ['a', 15],
      ['b', 0],
    ]);
    expect(room.state.cup!.entrants.map((e) => e.bestRank)).toEqual([1, 0]);
  });
});

describe('room: people joining and leaving mid-cup', () => {
  it('gives a late joiner the seat of the lowest-placed computer driver from the next race on', () => {
    const room = cupRoom(['a', 'b']);
    const first = room.beginRace(1);
    room.raceStarted();
    // Arrives while race 1 is running: no kart in it.
    expect(room.addPlayer({ id: 'late', name: 'Late', pilot: 'rook', host: false })).toBe('ok');
    expect(first.karts.map((k) => k.entrant)).not.toContain('late');
    expect(room.state.cup!.entrants.map((e) => e.id)).not.toContain('late');
    room.endRace(finish(first, ['a', 'cpu:0', 'b', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5']));
    // cpu:5 was last with 1 point; cpu:4 has 2.
    const last = room.state.cup!.entrants.find((e) => e.id === 'cpu:5')!;
    expect(last.points).toBe(CUP_POINTS[7]);

    expect(room.advance(0)).toBe('draft');
    const entrants = room.state.cup!.entrants;
    expect(entrants).toHaveLength(8);
    expect(entrants.map((e) => e.id)).toContain('late');
    expect(entrants.map((e) => e.id)).not.toContain('cpu:5');
    expect(new Set(entrants.map((e) => e.id)).size).toBe(8);
    expect(new Set(entrants.map((e) => e.seat)).size).toBe(8);
    const late = entrants.find((e) => e.id === 'late')!;
    expect(late).toMatchObject({
      name: 'Late',
      pilot: 'rook',
      human: true,
      points: last.points,
      bestRank: 8,
    });
    expect(late.seat).toBe(room.state.players.find((p) => p.id === 'late')!.seat);
    // Standings stay sorted, and the draft is theirs to pick in: last place picks first.
    expect(entrants.map((e) => e.points)).toEqual([...entrants.map((e) => e.points)].sort((x, y) => y - x));
    expect(draftOf(room).order).toHaveLength(8);
    expect(draftOf(room).order).not.toContain('cpu:5');
    expect(picker(room)).toBe('late');
    everyonePicks(room);
    expect(room.state.cup!.entrants.find((e) => e.id === 'late')!.upgrades).toHaveLength(1);
    expect(room.advance(0)).toBe('loading');

    const second = room.beginRace(2);
    expect(second.karts).toHaveLength(8);
    expect(
      second.karts
        .filter((k) => k.human)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['a', 'b', 'late']);
    expect(second.karts.map((k) => k.entrant)).not.toContain('cpu:5');
    expect(second.karts.find((k) => k.entrant === 'late')!.upgrades).toHaveLength(1);
    room.raceStarted();
    room.endRace(finish(second, ['late', 'a', 'b', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4']));
    expect(room.state.cup!.entrants.find((e) => e.id === 'late')!.points).toBe(last.points + CUP_POINTS[0]!);
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    const third = room.beginRace(3);
    expect(third.karts.map((k) => k.entrant).sort()).toEqual(second.karts.map((k) => k.entrant).sort());
    room.raceStarted();
    room.endRace(finish(third, []));
    expect(room.advance(0)).toBe('podium');
    expect(room.state.cup!.entrants).toHaveLength(8);
    expect(new Set(room.state.cup!.entrants.map((e) => e.id)).size).toBe(8);
  });

  it('seats someone who arrives during the draft in the race after it', () => {
    const room = cupRoom(['a', 'b']);
    race(room, 1, ['a', 'b', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5']);
    expect(room.advance(0)).toBe('draft');
    room.addPlayer({ id: 'late', name: 'Late', pilot: 'rook', host: false });
    // The draft that is under way is not disturbed.
    expect(draftOf(room).order).not.toContain('late');
    everyonePicks(room);
    expect(room.advance(0)).toBe('loading');
    const second = room.beginRace(2);
    expect(second.karts).toHaveLength(8);
    const kart = second.karts.find((k) => k.entrant === 'late')!;
    expect(kart.human).toBe(true);
    expect(kart.upgrades).toHaveLength(1);
    expect(second.karts.map((k) => k.entrant)).not.toContain('cpu:5');
    expect(new Set(second.karts.map((k) => k.seat)).size).toBe(8);
    expect(room.state.cup!.entrants.map((e) => e.id)).toContain('late');
  });

  it('gives a late joiner a kart of their own in a cup of friends only, as long as the grid has places', () => {
    const room = cupRoom(['a', 'b'], {}, false);
    race(room, 1, ['a', 'b']);
    room.addPlayer({ id: 'late', name: 'Late', pilot: 'rook', host: false });
    room.advance(0);
    const entrants = room.state.cup!.entrants;
    expect(entrants.map((e) => e.id)).toEqual(['a', 'b', 'late']);
    expect(entrants[2]).toMatchObject({
      seat: 2,
      name: 'Late',
      pilot: 'rook',
      human: true,
      points: 0,
      bestRank: 0,
    });
    // Last in the standings, so the first to pick an upgrade.
    expect(draftOf(room).order).toEqual(['late', 'b', 'a']);
    everyonePicks(room);
    room.advance(0);
    const second = room.beginRace(2);
    expect(second.karts.map((k) => k.entrant).sort()).toEqual(['a', 'b', 'late']);
    expect(second.karts.find((k) => k.entrant === 'late')).toMatchObject({ human: true, id: 0 });
    expect(second.karts.find((k) => k.entrant === 'late')!.upgrades).toHaveLength(1);
  });

  it('keeps a late joiner waiting only when eight people race for the cup', () => {
    const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const room = cupRoom(eight, {}, false);
    race(room, 1, eight);
    const full = room.state.cup!;
    const late = { id: 'late', name: 'Late', pilot: PILOT_IDS[0]!, seat: 0, host: false, connected: true };
    expect(seatNewcomers(full, [...room.state.players, late])).toBe(full);
  });

  it('never gives two racers of a cup the same colour', () => {
    const room = cupRoom(['a', 'b'], {}, false);
    race(room, 1, ['a', 'b']);
    const late = { id: 'late', name: 'Late', pilot: PILOT_IDS[0]!, seat: 1, host: false, connected: true };
    const seats = seatNewcomers(room.state.cup!, [...room.state.players, late]).entrants.map((e) => e.seat);
    expect(new Set(seats).size).toBe(3);
  });

  it('gives a late joiner the seat of someone who left the cup for good when no computer driver is left', () => {
    const room = cupRoom(['a', 'b', 'c'], {}, false);
    race(room, 1, ['a', 'b', 'c']);
    room.removePlayer('c');
    room.addPlayer({ id: 'late', name: 'Late', pilot: 'rook', host: false });
    room.advance(0);
    const entrants = room.state.cup!.entrants;
    expect(entrants.map((e) => e.id).sort()).toEqual(['a', 'b', 'late']);
    expect(entrants.find((e) => e.id === 'late')!.points).toBe(CUP_POINTS[2]);
    expect(new Set(entrants.map((e) => e.seat)).size).toBe(3);
  });

  it('seats a late joiner when a cup on hold after a host handover is started again', () => {
    const room = cupRoom(['a', 'b']);
    race(room, 1, ['a', 'b', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5']);
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    room.beginRace(2);
    room.raceStarted();
    room.addPlayer({ id: 'late', name: 'Late', pilot: 'rook', host: false });
    // The host (a) leaves mid-race: b takes the room over, and the cup waits in the lobby.
    const held = handoverState(room.state, 'b')!;
    expect(held.phase).toBe('lobby');
    const next = createRoomAuthority('ABCDE', held.settings, { seed: 3, resume: held, raceId: 2 });
    const again = next.beginRace(5);
    expect(again.karts).toHaveLength(8);
    expect(
      again.karts
        .filter((k) => k.human)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['b', 'late']);
    expect(again.karts.map((k) => k.entrant)).toContain('a');
    expect(again.karts.map((k) => k.entrant)).not.toContain('cpu:5');
    expect(new Set(next.state.cup!.entrants.map((e) => e.id)).size).toBe(8);
  });

  it('keeps someone who leaves for good in the standings, with a computer driver at their wheel', () => {
    const room = cupRoom(['a', 'b', 'c']);
    race(room, 1, ['b', 'a', 'c', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4']);
    room.removePlayer('b');
    expect(room.state.players.map((p) => p.id)).toEqual(['a', 'c']);
    expect(room.state.cup!.entrants[0]).toMatchObject({ id: 'b', points: 15, human: true, seat: 1 });
    room.advance(0);
    everyonePicks(room);
    expect(draftOf(room).cards.filter((c) => c.takenBy === 'b')).toHaveLength(1);
    room.advance(0);
    const second = room.beginRace(2);
    expect(second.karts).toHaveLength(8);
    const kart = second.karts.find((k) => k.entrant === 'b')!;
    expect(kart).toMatchObject({ human: false, seat: 1, name: 'B', id: 7 });
    expect(kart.upgrades).toHaveLength(1);
    expect(
      second.karts
        .filter((k) => k.human)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['a', 'c']);

    // A newcomer does not take the seat colour of anyone still racing for a person.
    room.addPlayer({ id: 'new', name: 'New', pilot: 'pix', host: false });
    expect(room.state.players.find((p) => p.id === 'new')!.seat).toBe(3);

    // The same player coming back later gets their entrant, seat and points back.
    expect(room.addPlayer({ id: 'b', name: 'B again', pilot: 'pix', host: false })).toBe('ok');
    expect(room.state.players.find((p) => p.id === 'b')).toMatchObject({ seat: 1, connected: true });
    const third = room.beginRace(3);
    expect(third.karts.find((k) => k.entrant === 'b')).toMatchObject({ human: true, seat: 1 });
    expect(room.state.cup!.entrants.find((e) => e.id === 'b')).toMatchObject({ points: 15 });
  });

  it('gives a dropped player the same entrant, points and upgrades when they return', () => {
    const room = cupRoom(['a', 'b']);
    race(room, 1, ['b', 'a', 'cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5']);
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    room.dropPlayer('b');
    const away = room.beginRace(2);
    expect(away.karts.find((k) => k.entrant === 'b')).toMatchObject({ human: false, seat: 1 });
    room.raceStarted();
    expect(room.restorePlayer('b')).toBe(true);
    room.endRace(finish(away, ['b', 'a']));
    const entrant = room.state.cup!.entrants.find((e) => e.id === 'b')!;
    expect(entrant).toMatchObject({ points: 30, seat: 1, human: true });
    expect(entrant.upgrades).toHaveLength(1);
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    const back = room.beginRace(3);
    const kart = back.karts.find((k) => k.entrant === 'b')!;
    expect(kart).toMatchObject({ human: true, seat: 1, name: 'B' });
    expect(kart.upgrades).toEqual(room.state.cup!.entrants.find((e) => e.id === 'b')!.upgrades);
    expect(kart.upgrades).toHaveLength(2);
  });

  it('carries a name or pilot change into the cup standings and the next grid', () => {
    const room = cupRoom(['a', 'b']);
    race(room, 1, ['a', 'b']);
    room.setProfile('b', { name: 'Bee', pilot: 'boulder' });
    expect(room.state.cup!.entrants.find((e) => e.id === 'b')).toMatchObject({
      name: 'Bee',
      pilot: 'boulder',
      points: 12,
    });
    room.advance(0);
    everyonePicks(room);
    room.advance(0);
    expect(room.beginRace(2).karts.find((k) => k.entrant === 'b')).toMatchObject({
      name: 'Bee',
      pilot: 'boulder',
      human: true,
    });
  });

  it('gives nobody the name of someone who has left but is still in the standings', () => {
    const room = cupRoom(['a', 'b', 'c']);
    room.setProfile('b', { name: 'Kris' });
    room.setProfile('c', { name: 'Kris' });
    race(room, 1, ['a', 'b', 'c']);
    room.removePlayer('b');
    const nameOf = (id: string) => room.state.cup!.entrants.find((e) => e.id === id)?.name;
    expect([nameOf('b'), nameOf('c')]).toEqual(['Kris', 'Kris 2']);
    // The one who stayed says their name again (a reconnect does), and a newcomer has it too.
    room.setProfile('c', { name: 'Kris' });
    expect(nameOf('c')).toBe('Kris 2');
    room.addPlayer({ id: 'd', name: 'kris', pilot: 'nova', host: false });
    expect(room.state.players.find((p) => p.id === 'd')?.name).toBe('kris 3');
    // The one who left is somebody else's namesake, never their own.
    room.addPlayer({ id: 'b', name: 'Kris', pilot: 'nova', host: false });
    expect(room.state.players.find((p) => p.id === 'b')?.name).toBe('Kris');
  });
});
