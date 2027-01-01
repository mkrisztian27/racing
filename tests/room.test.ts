/** The lobby half of the room rules: seats, names, settings, and players coming and going. */
import { describe, expect, it } from 'vitest';
import { MAX_NAME_LENGTH, RANDOM_NAMES } from '@/core/catalog';
import type { LobbyState, RoomAuthority, RoomPhase } from '@/core/net';
import type { RaceResult, RaceSetup } from '@/core/sim';
import { PILOT_IDS, type PilotId } from '@/core/types';
import { createRoomAuthority, DEFAULT_RACE_SETTINGS } from '@/game/room';

const PHASES: RoomPhase[] = ['lobby', 'loading', 'racing', 'results', 'draft', 'podium'];
const AWAY_PHASES = PHASES.filter((p) => p !== 'lobby');

function join(room: RoomAuthority, id: string, pilot: PilotId = 'nova', host = false): 'ok' | 'full' {
  return room.addPlayer({ id, name: id.toUpperCase(), pilot, host });
}

/** Results in grid order: kart 0 wins. */
function resultsOf(setup: RaceSetup): RaceResult[] {
  return setup.karts.map((k, i) => ({
    kart: k.id,
    entrant: k.entrant,
    name: k.name,
    pilot: k.pilot,
    seat: k.seat,
    human: k.human,
    rank: i + 1,
    time: 60 + i,
    bestLap: 20,
    finished: true,
  }));
}

/** Freezes a state all the way down, so a later in-place edit throws instead of passing unnoticed. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Records every state the room announces and freezes each one. */
function watch(room: RoomAuthority): LobbyState[] {
  const seen: LobbyState[] = [];
  room.onChange = (s) => seen.push(deepFreeze(s));
  return seen;
}

/** A cup room with players a (host), b and c, driven forward until it is in `phase`. */
function roomIn(phase: RoomPhase): RoomAuthority {
  const room = createRoomAuthority('ABCDE', { mode: 'cup' }, { seed: 5 });
  join(room, 'a', 'nova', true);
  join(room, 'b', 'pix');
  join(room, 'c', 'rook');
  let setup: RaceSetup | null = null;
  let now = 0;
  for (let guard = 0; guard < 40 && room.state.phase !== phase; guard++) {
    const at = room.state.phase;
    if (at === 'lobby') setup = room.beginRace(100 + guard);
    else if (at === 'loading') room.raceStarted();
    else if (at === 'racing') room.endRace(resultsOf(setup!));
    else if (at === 'results') room.advance(now);
    else if (at === 'draft') {
      now += 60_000;
      room.update(now);
      if (room.advance(now) === 'loading') setup = room.beginRace(100 + guard);
    }
  }
  expect(room.state.phase).toBe(phase);
  return room;
}

describe('room: lobby', () => {
  it('starts empty in the lobby with the default settings', () => {
    const room = createRoomAuthority('ABCDE');
    expect(room.state).toEqual({
      roomCode: 'ABCDE',
      phase: 'lobby',
      players: [],
      settings: DEFAULT_RACE_SETTINGS,
      cup: null,
      succession: [],
      generation: 0,
      races: 0,
    });
    expect(createRoomAuthority('ABCDE', { speed: 'hyper' }).state.settings).toEqual({
      ...DEFAULT_RACE_SETTINGS,
      speed: 'hyper',
    });
  });

  it('gives each player the lowest free seat and keeps seats stable', () => {
    const room = createRoomAuthority('ABCDE');
    for (const id of ['a', 'b', 'c', 'd']) join(room, id);
    expect(room.state.players.map((p) => [p.id, p.seat])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
      ['d', 3],
    ]);
    room.removePlayer('b');
    join(room, 'e');
    join(room, 'f');
    expect(Object.fromEntries(room.state.players.map((p) => [p.id, p.seat]))).toEqual({
      a: 0,
      e: 1,
      c: 2,
      d: 3,
      f: 4,
    });
    // Listed in seat order, which is what the lobby draws.
    expect(room.state.players.map((p) => p.seat)).toEqual([0, 1, 2, 3, 4]);
  });

  it('refuses a ninth player and changes nothing', () => {
    const room = createRoomAuthority('ABCDE');
    for (let i = 0; i < 8; i++) expect(join(room, `p${i}`)).toBe('ok');
    const seen = watch(room);
    const before = room.state;
    expect(join(room, 'p8')).toBe('full');
    expect(room.state).toBe(before);
    expect(seen).toHaveLength(0);
    expect(new Set(room.state.players.map((p) => p.seat)).size).toBe(8);
  });

  it('does not seat the same player twice, and refuses ids that would pass for a computer driver', () => {
    const room = createRoomAuthority('ABCDE');
    join(room, 'a');
    expect(join(room, 'a')).toBe('ok');
    expect(room.state.players).toHaveLength(1);
    expect(join(room, 'cpu:0')).toBe('full');
    expect(join(room, '')).toBe('full');
    expect(room.state.players).toHaveLength(1);
  });

  it('cleans names, invents one when none is given, and lets two players share a pilot', () => {
    const room = createRoomAuthority('ABCDE');
    room.addPlayer({ id: 'a', name: '  <b>Zed</b>\u0007 the very long name  ', pilot: 'zazz', host: true });
    room.addPlayer({ id: 'b', name: '   ', pilot: 'zazz', host: false });
    room.addPlayer({ id: 'c', name: 'Cee', pilot: 'dragon' as PilotId, host: false });
    const [a, b, c] = room.state.players;
    expect(a!.name).toBe('bZed/b the ver');
    expect(Array.from(a!.name).length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
    expect(RANDOM_NAMES).toContain(b!.name);
    expect([a!.pilot, b!.pilot]).toEqual(['zazz', 'zazz']);
    expect(PILOT_IDS).toContain(c!.pilot);
    expect(room.state.players.map((p) => [p.host, p.connected])).toEqual([
      [true, true],
      [false, true],
      [false, true],
    ]);
  });

  it('changes name and pilot, and ignores changes that are empty, unknown or no change at all', () => {
    const room = createRoomAuthority('ABCDE');
    join(room, 'a', 'nova');
    join(room, 'b', 'pix');
    const seen = watch(room);
    room.setProfile('a', { name: ' <i>Ada</i> ', pilot: 'pix' });
    expect(room.state.players[0]).toMatchObject({ name: 'iAda/i', pilot: 'pix', seat: 0 });
    expect(seen).toHaveLength(1);
    room.setProfile('a', { name: '', pilot: 'wizard' as PilotId });
    room.setProfile('a', { name: 'iAda/i' });
    room.setProfile('a', {});
    room.setProfile('nobody', { name: 'Ghost' });
    expect(seen).toHaveLength(1);
    expect(room.state.players[0]).toMatchObject({ name: 'iAda/i', pilot: 'pix' });
    expect(room.state.players[1]).toMatchObject({ name: 'B', pilot: 'pix' });
  });

  it('keeps names apart: whoever takes one that is in use gets a number behind it', () => {
    const room = createRoomAuthority('ABCDE');
    const add = (id: string, name: string) => room.addPlayer({ id, name, pilot: 'nova', host: id === 'a' });
    const names = () => room.state.players.map((p) => p.name);
    add('a', 'Ada');
    add('b', 'ada');
    add('c', 'Ada');
    expect(names()).toEqual(['Ada', 'ada 2', 'Ada 3']);
    // A name of full length makes room for the number.
    add('d', 'Captain Cosmos');
    add('e', 'Captain Cosmos');
    expect(names().slice(3)).toEqual(['Captain Cosmos', 'Captain Cosm 2']);
    expect(names().every((n) => Array.from(n).length <= MAX_NAME_LENGTH)).toBe(true);

    // Saying one's own name again changes nothing, and nobody can become somebody else.
    const seen = watch(room);
    room.setProfile('a', { name: 'Ada' });
    room.setProfile('b', { name: 'ada' });
    expect(seen).toHaveLength(0);
    room.setProfile('d', { name: 'Ada' });
    expect(names()[3]).toBe('Ada 4');
    room.setProfile('d', { name: 'Dot' });
    expect(names()[3]).toBe('Dot');
    // A full room of the same name.
    const same = createRoomAuthority('ABCDE');
    for (let i = 0; i < 8; i++) same.addPlayer({ id: `p${i}`, name: 'Zed', pilot: 'nova', host: i === 0 });
    expect(new Set(same.state.players.map((p) => p.name)).size).toBe(8);
  });

  it('changes settings, ignoring values it does not know', () => {
    const room = createRoomAuthority('ABCDE');
    const seen = watch(room);
    room.setSettings({ mode: 'cup', track: 'alien', speed: 'cruise', cpu: 'hard', fillCpu: false });
    expect(room.state.settings).toEqual({
      mode: 'cup',
      track: 'alien',
      speed: 'cruise',
      cpu: 'hard',
      fillCpu: false,
    });
    room.setSettings({ track: 'volcano', speed: 'ludicrous', fillCpu: 'yes' } as never);
    room.setSettings({});
    room.setSettings({ cpu: 'hard' });
    expect(room.state.settings).toEqual({
      mode: 'cup',
      track: 'alien',
      speed: 'cruise',
      cpu: 'hard',
      fillCpu: false,
    });
    expect(seen).toHaveLength(1);
  });

  it('locks the settings while a race runs and for the length of a cup', () => {
    for (const phase of AWAY_PHASES.filter((p) => p !== 'podium')) {
      const room = roomIn(phase);
      room.setSettings({ speed: 'hyper', mode: 'single' });
      expect(room.state.settings, phase).toMatchObject({ speed: 'race', mode: 'cup' });
    }
    const after = roomIn('podium');
    after.setSettings({ speed: 'hyper' });
    expect(after.state.settings.speed).toBe('hyper');
  });

  it('lists who would take over as host: connected guests in seat order', () => {
    const room = roomIn('racing');
    expect(room.state.succession).toEqual(['b', 'c']);
    room.dropPlayer('b');
    expect(room.state.succession).toEqual(['c']);
    join(room, 'd');
    expect(room.state.succession).toEqual(['c', 'd']);
    room.restorePlayer('b');
    expect(room.state.succession).toEqual(['b', 'c', 'd']);
  });

  it('replaces the state with a fresh object on every change and announces each change once', () => {
    const room = createRoomAuthority('ABCDE', {}, { seed: 1 });
    const seen = watch(room);
    const steps: Array<() => unknown> = [
      () => join(room, 'a', 'nova', true),
      () => join(room, 'b'),
      () => room.setProfile('b', { pilot: 'rook' }),
      () => room.setSettings({ mode: 'cup' }),
      () => room.beginRace(3),
      () => room.raceStarted(),
      () => room.dropPlayer('b'),
      () => room.restorePlayer('b'),
      () => room.endRace([]),
      () => room.advance(0),
      () =>
        room.pick(
          room.state.cup!.draft!.order[room.state.cup!.draft!.turn]!,
          room.state.cup!.draft!.cards.findIndex((c) => !c.takenBy),
        ),
      () => room.removePlayer('b'),
    ];
    steps.forEach((step, i) => {
      const before = room.state;
      step();
      expect(seen, `step ${i}`).toHaveLength(i + 1);
      expect(room.state, `step ${i}`).not.toBe(before);
      expect(seen[i]).toBe(room.state);
    });
  });
});

describe('room: players coming and going', () => {
  it('removes a player who drops in the lobby; the seat is gone for good', () => {
    const room = createRoomAuthority('ABCDE');
    join(room, 'a');
    join(room, 'b');
    room.dropPlayer('b');
    expect(room.state.players.map((p) => p.id)).toEqual(['a']);
    expect(room.restorePlayer('b')).toBe(false);
    expect(room.restorePlayer('never-here')).toBe(false);
    expect(join(room, 'z')).toBe('ok');
    expect(room.state.players[1]).toMatchObject({ id: 'z', seat: 1 });
  });

  it.each(AWAY_PHASES)('keeps the seat of a player who drops during %s, and gives it back', (phase) => {
    const room = roomIn(phase);
    const before = room.state.players.find((p) => p.id === 'b')!;
    const entrantBefore = room.state.cup!.entrants.find((e) => e.id === 'b')!;
    room.dropPlayer('b');
    expect(room.state.players.find((p) => p.id === 'b')).toEqual({ ...before, connected: false });
    const seen = watch(room);
    room.dropPlayer('b');
    expect(seen).toHaveLength(0);
    expect(room.state.players).toHaveLength(3);

    // The seat is held: a newcomer does not get it.
    join(room, 'x');
    expect(room.state.players.find((p) => p.id === 'x')!.seat).not.toBe(before.seat);

    expect(room.restorePlayer('b')).toBe(true);
    expect(room.restorePlayer('b')).toBe(true);
    expect(room.state.players.find((p) => p.id === 'b')).toEqual(before);
    const entrant = room.state.cup!.entrants.find((e) => e.id === 'b')!;
    expect(entrant).toMatchObject({ seat: entrantBefore.seat, points: entrantBefore.points, human: true });
    // In a draft the upgrades can only have grown (a card is taken for someone who is away).
    expect(entrant.upgrades.slice(0, entrantBefore.upgrades.length)).toEqual(entrantBefore.upgrades);
  });

  it.each(PHASES)('removePlayer always removes (%s)', (phase) => {
    const room = roomIn(phase);
    room.removePlayer('b');
    expect(room.state.players.map((p) => p.id)).toEqual(['a', 'c']);
    expect(room.restorePlayer('b')).toBe(false);
    room.removePlayer('b');
    room.removePlayer('nobody');
    expect(room.state.players).toHaveLength(2);
  });

  it('treats a second addPlayer from a dropped player as coming back', () => {
    const room = roomIn('racing');
    room.dropPlayer('c');
    expect(join(room, 'c')).toBe('ok');
    expect(room.state.players.find((p) => p.id === 'c')).toMatchObject({ seat: 2, connected: true });
  });

  it('clears out players who are still away when the room returns to the lobby', () => {
    const room = roomIn('podium');
    room.dropPlayer('b');
    expect(room.advance(0)).toBe('lobby');
    expect(room.state.players.map((p) => p.id)).toEqual(['a', 'c']);
    expect(room.state.cup).toBeNull();
    expect(room.restorePlayer('b')).toBe(false);
  });

  it('can take over a running room from its mirrored state (host handover)', () => {
    const old = roomIn('draft');
    const mirrored = JSON.parse(JSON.stringify(old.state)) as LobbyState;
    const room = createRoomAuthority('ABCDE', {}, { seed: 5, resume: deepFreeze(mirrored), raceId: 1 });
    expect(room.state).toEqual(old.state);
    const draft = room.state.cup!.draft!;
    expect(
      room.pick(
        draft.order[draft.turn]!,
        draft.cards.findIndex((c) => !c.takenBy),
      ),
    ).toBe(true);
    room.update(1e9);
    room.update(2e9);
    expect(room.advance(2e9)).toBe('loading');
    const setup = room.beginRace(77);
    expect(setup.raceId).toBe(2);
    expect(setup.trackId).toBe('orbital');
    expect(
      setup.karts
        .filter((k) => k.human)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['a', 'b', 'c']);
    expect(setup.karts.every((k) => k.upgrades.length === 1)).toBe(true);
  });

  it('lets someone who joins during a single race wait and race the next one', () => {
    const room = createRoomAuthority('ABCDE', { fillCpu: false });
    join(room, 'a', 'nova', true);
    const first = room.beginRace(1);
    room.raceStarted();
    expect(join(room, 'late')).toBe('ok');
    expect(room.state.players.find((p) => p.id === 'late')).toMatchObject({ seat: 1, connected: true });
    expect(first.karts.map((k) => k.entrant)).toEqual(['a']);
    room.endRace(resultsOf(first));
    expect(room.advance(0)).toBe('lobby');
    expect(
      room
        .beginRace(2)
        .karts.map((k) => k.entrant)
        .sort(),
    ).toEqual(['a', 'late']);
  });
});
