/** Building a race from a room: who is on the grid and where, single-race flow, and robustness. */
import { describe, expect, it } from 'vitest';
import { PILOTS } from '@/core/catalog';
import { MAX_PLAYERS, type LobbyState, type RoomAuthority, type RoomPhase } from '@/core/net';
import { Rng } from '@/core/rng';
import type { RaceResult, RaceSetup } from '@/core/sim';
import { MAX_KARTS, PILOT_IDS, UPGRADE_IDS, type PilotId } from '@/core/types';
import { createRoomAuthority, type RoomOptions } from '@/game/room';
import { getTrackDef } from '@/tracks';

const PHASES: RoomPhase[] = ['lobby', 'loading', 'racing', 'results', 'draft', 'podium'];

function roomWith(
  humans: Array<[string, PilotId]>,
  settings: Parameters<typeof createRoomAuthority>[1] = {},
  options: RoomOptions = {},
): RoomAuthority {
  const room = createRoomAuthority('ABCDE', settings, { seed: 9, ...options });
  humans.forEach(([id, pilot], i) => room.addPlayer({ id, name: id.toUpperCase(), pilot, host: i === 0 }));
  return room;
}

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

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** What must hold for any setup the room hands out. */
function expectSoundSetup(setup: RaceSetup): void {
  expect(setup.karts.length).toBeLessThanOrEqual(MAX_KARTS);
  expect(setup.karts.map((k) => k.id)).toEqual(setup.karts.map((_, i) => i));
  expect(new Set(setup.karts.map((k) => k.entrant)).size).toBe(setup.karts.length);
  expect(new Set(setup.karts.map((k) => k.seat)).size).toBe(setup.karts.length);
  for (const k of setup.karts) {
    expect(k.seat).toBeGreaterThanOrEqual(0);
    expect(k.seat).toBeLessThan(MAX_KARTS);
    expect(PILOT_IDS).toContain(k.pilot);
    expect(k.name.length).toBeGreaterThan(0);
    for (const u of k.upgrades) expect(UPGRADE_IDS).toContain(u);
  }
  expect(setup.laps).toBeGreaterThan(0);
}

/** What must hold for the room state at any moment. */
function expectSoundState(state: LobbyState): void {
  expect(PHASES).toContain(state.phase);
  expect(state.players.length).toBeLessThanOrEqual(MAX_PLAYERS);
  expect(new Set(state.players.map((p) => p.seat)).size).toBe(state.players.length);
  expect(new Set(state.players.map((p) => p.id)).size).toBe(state.players.length);
  for (const id of state.succession) expect(state.players.find((p) => p.id === id)?.connected).toBe(true);
  if (state.phase === 'draft' || state.phase === 'podium') expect(state.cup).not.toBeNull();
  if (state.phase === 'lobby') expect(state.cup).toBeNull();
  const cup = state.cup;
  if (!cup) return;
  expect(cup.entrants.length).toBeLessThanOrEqual(MAX_KARTS);
  expect(new Set(cup.entrants.map((e) => e.id)).size).toBe(cup.entrants.length);
  expect(new Set(cup.entrants.map((e) => e.seat)).size).toBe(cup.entrants.length);
  expect(cup.raceIndex).toBeGreaterThanOrEqual(0);
  expect(cup.raceIndex).toBeLessThan(cup.tracks.length);
  if (state.phase === 'draft') expect(cup.draft).not.toBeNull();
  const draft = cup.draft;
  if (!draft) return;
  expect(draft.turn).toBeGreaterThanOrEqual(0);
  expect(draft.turn).toBeLessThanOrEqual(draft.order.length);
  expect(draft.cards.filter((c) => c.takenBy !== null)).toHaveLength(draft.turn);
  expect(Number.isFinite(draft.deadline)).toBe(true);
}

describe('room: the grid', () => {
  it('fills the grid to eight with the people in the first rows and computer drivers behind them', () => {
    const room = roomWith([
      ['ann', 'nova'],
      ['bo', 'nova'],
    ]);
    const setup = room.beginRace(42);
    expectSoundSetup(setup);
    expect(room.state.phase).toBe('loading');
    expect(setup.karts).toHaveLength(8);
    expect(setup.karts.map((k) => k.human)).toEqual([true, true, false, false, false, false, false, false]);
    expect(
      setup.karts
        .slice(0, 2)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['ann', 'bo']);
    expect(
      setup.karts
        .slice(2)
        .map((k) => k.entrant)
        .sort(),
    ).toEqual(['cpu:0', 'cpu:1', 'cpu:2', 'cpu:3', 'cpu:4', 'cpu:5']);
    // People keep their lobby seat (their colour); computer drivers take the seats left over.
    expect(setup.karts.find((k) => k.entrant === 'ann')).toMatchObject({
      seat: 0,
      name: 'ANN',
      pilot: 'nova',
      upgrades: [],
    });
    expect(setup.karts.find((k) => k.entrant === 'bo')).toMatchObject({ seat: 1, name: 'BO', pilot: 'nova' });
    expect(setup).toMatchObject({
      trackId: 'megacity',
      speed: 'race',
      cpu: 'normal',
      seed: 42,
      laps: getTrackDef('megacity').laps,
    });
  });

  it('gives computer drivers distinct pilots nobody picked, and the pilot name as their name', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const room = roomWith([
        ['ann', 'rook'],
        ['bo', 'pix'],
        ['cy', 'pix'],
      ]);
      const cpus = room.beginRace(seed).karts.filter((k) => !k.human);
      expect(cpus).toHaveLength(5);
      expect(new Set(cpus.map((k) => k.pilot)).size).toBe(5);
      for (const k of cpus) {
        expect(['rook', 'pix']).not.toContain(k.pilot);
        expect(k.name).toBe(PILOTS[k.pilot].name);
      }
    }
  });

  it('honours fillCpu, the cpuCount override and the laps override', () => {
    const humans: Array<[string, PilotId]> = [
      ['ann', 'nova'],
      ['bo', 'pix'],
      ['cy', 'rook'],
    ];
    const count = (settings: Parameters<typeof createRoomAuthority>[1], options: RoomOptions): number => {
      const setup = roomWith(humans, settings, options).beginRace(1);
      expectSoundSetup(setup);
      return setup.karts.filter((k) => !k.human).length;
    };
    expect(count({ fillCpu: false }, {})).toBe(0);
    expect(count({ fillCpu: true }, {})).toBe(5);
    expect(count({ fillCpu: false }, { cpuCount: 2 })).toBe(2);
    expect(count({ fillCpu: true }, { cpuCount: 0 })).toBe(0);
    expect(count({ fillCpu: true }, { cpuCount: 7 })).toBe(5);
    expect(count({ fillCpu: true }, { cpuCount: -3 })).toBe(0);
    expect(roomWith(humans, { track: 'alien' }, { laps: 1 }).beginRace(1)).toMatchObject({
      laps: 1,
      trackId: 'alien',
    });
    expect(roomWith(humans, { track: 'orbital', speed: 'hyper', cpu: 'easy' }).beginRace(1)).toMatchObject({
      laps: getTrackDef('orbital').laps,
      trackId: 'orbital',
      speed: 'hyper',
      cpu: 'easy',
    });
  });

  it('puts the people in a random order that depends only on the seed', () => {
    const humans: Array<[string, PilotId]> = [
      ['ann', 'nova'],
      ['bo', 'pix'],
      ['cy', 'rook'],
      ['di', 'mimi'],
    ];
    const orderFor = (seed: number): string => {
      const setup = roomWith(humans).beginRace(seed);
      expect(setup.karts.slice(4).every((k) => !k.human)).toBe(true);
      return setup.karts
        .slice(0, 4)
        .map((k) => k.entrant)
        .join(',');
    };
    const orders = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      expect(orderFor(seed)).toBe(orderFor(seed));
      orders.add(orderFor(seed));
    }
    expect(orders.size).toBeGreaterThan(5);
  });

  it('numbers races upwards and hands back equal setups for equal seeds', () => {
    const play = (): RaceSetup[] => {
      const room = roomWith([
        ['ann', 'nova'],
        ['bo', 'pix'],
      ]);
      const setups: RaceSetup[] = [];
      for (const seed of [7, 8, 7]) {
        const setup = room.beginRace(seed);
        setups.push(setup);
        room.raceStarted();
        room.endRace(resultsOf(setup));
        room.advance(0);
      }
      return setups;
    };
    const a = play();
    expect(a.map((s) => s.raceId)).toEqual([1, 2, 3]);
    expect(a).toEqual(play());
    expect({ ...a[2], raceId: 1 }).toEqual(a[0]);
  });

  it('gives a kart to every connected person only', () => {
    const room = roomWith(
      [
        ['ann', 'nova'],
        ['bo', 'pix'],
        ['cy', 'rook'],
      ],
      { fillCpu: false },
    );
    room.beginRace(1);
    room.raceStarted();
    room.dropPlayer('bo');
    // A restart while bo is away.
    const again = room.beginRace(2);
    expectSoundSetup(again);
    expect(again.karts.map((k) => k.entrant).sort()).toEqual(['ann', 'cy']);
    expect(again.karts.every((k) => k.human)).toBe(true);
  });

  it('survives an empty room', () => {
    const room = createRoomAuthority('ABCDE', { fillCpu: false });
    const setup = room.beginRace(1);
    expect(setup.karts).toEqual([]);
    const filled = createRoomAuthority('ABCDE').beginRace(1);
    expectSoundSetup(filled);
    expect(filled.karts).toHaveLength(8);
  });
});

describe('room: a single race', () => {
  it('goes lobby → loading → racing → results → lobby and never opens a cup', () => {
    const room = roomWith([['ann', 'nova']]);
    const phases: RoomPhase[] = [];
    room.onChange = (s) => phases.push(s.phase);
    const setup = room.beginRace(1);
    room.raceStarted();
    room.endRace(resultsOf(setup));
    expect(room.state.cup).toBeNull();
    expect(room.advance(0)).toBe('lobby');
    expect(phases).toEqual(['loading', 'racing', 'results', 'lobby']);
    expect(room.advance(0)).toBe('lobby');
    expect(phases).toHaveLength(4);
  });

  it('ignores phase calls that come at the wrong time', () => {
    const room = roomWith([['ann', 'nova']]);
    let changes = 0;
    room.onChange = () => changes++;
    room.raceStarted();
    room.endRace([]);
    room.update(5);
    expect(room.advance(5)).toBe('lobby');
    expect(room.pick('ann', 0)).toBe(false);
    expect(changes).toBe(0);
    room.beginRace(1);
    expect(room.advance(5)).toBe('loading');
    room.raceStarted();
    room.raceStarted();
    expect(room.advance(5)).toBe('racing');
    expect(changes).toBe(2);
  });
});

describe('room: robustness', () => {
  /** Every call the interface offers, with sensible and with hostile arguments. */
  function calls(room: RoomAuthority, rng: Rng): Array<() => unknown> {
    const anyId = (): string =>
      rng.pick(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'cpu:0', 'cpu:3', '', 'zz']);
    const lastSetup = (): RaceSetup => room.beginRace(rng.int(1000));
    const now = (): number => rng.pick([0, 500, 9000, 20_000, 1e9, -5, Number.NaN, Number.POSITIVE_INFINITY]);
    return [
      () =>
        room.addPlayer({
          id: anyId(),
          name: rng.pick(['Ann', '', '<<<>>>', 'x'.repeat(99)]),
          pilot: rng.pick([...PILOT_IDS, 'nope' as PilotId]),
          host: rng.chance(0.1),
        }),
      () => room.addPlayer({ id: 7, name: null, pilot: undefined, host: 'x' } as never),
      () => room.dropPlayer(anyId()),
      () => room.restorePlayer(anyId()),
      () => room.removePlayer(anyId()),
      () =>
        room.setProfile(anyId(), {
          name: rng.pick(['Bo', '', '\u0000']),
          pilot: rng.pick([...PILOT_IDS, 'nope' as PilotId]),
        }),
      () => room.setProfile(anyId(), null as never),
      () =>
        room.setSettings({
          mode: rng.pick(['single', 'cup']),
          fillCpu: rng.chance(0.7),
          track: rng.pick(['megacity', 'orbital', 'alien']),
        }),
      () => room.setSettings(null as never),
      () => expectSoundSetup(lastSetup()),
      () => expectSoundSetup(room.beginRace(Number.NaN)),
      () => room.raceStarted(),
      () => room.endRace(resultsOf(lastSetup()).reverse()),
      () => room.endRace([]),
      () =>
        room.endRace([
          { entrant: 'a', rank: Number.NaN },
          { entrant: 'cpu:0', rank: 99 },
          null,
          'junk',
        ] as never),
      () => room.endRace(null as never),
      () => room.advance(now()),
      () => room.pick(room.state.cup?.draft?.order[room.state.cup.draft.turn] ?? anyId(), rng.int(10)),
      () => room.pick(anyId(), rng.pick([-1, 0, 3, 1.5, 99, Number.NaN])),
      () => room.pick(null as never, 'card' as never),
      () => room.update(now()),
    ];
  }

  /** A room pushed into `phase` by the shortest route. */
  function roomIn(phase: RoomPhase): RoomAuthority {
    const room = roomWith(
      [
        ['a', 'nova'],
        ['b', 'pix'],
        ['c', 'rook'],
      ],
      { mode: 'cup' },
    );
    if (phase === 'lobby') return room;
    let setup = room.beginRace(1);
    if (phase === 'loading') return room;
    room.raceStarted();
    if (phase === 'racing') return room;
    room.endRace(resultsOf(setup));
    if (phase === 'results') return room;
    room.advance(0);
    if (phase === 'draft') return room;
    for (let race = 1; race < 3; race++) {
      for (let t = 1; room.advance(t * 10_000) === 'draft'; t++) room.update(t * 10_000);
      setup = room.beginRace(1 + race);
      room.raceStarted();
      room.endRace(resultsOf(setup));
    }
    room.advance(0);
    return room;
  }

  it('reaches every phase', () => {
    for (const phase of PHASES) expect(roomIn(phase).state.phase).toBe(phase);
  });

  it('never throws, whichever method is called in whichever phase', () => {
    const methodCount = calls(roomIn('lobby'), new Rng(1)).length;
    for (const phase of PHASES) {
      for (let m = 0; m < methodCount; m++) {
        for (let variant = 0; variant < 4; variant++) {
          const room = roomIn(phase);
          const call = calls(room, new Rng(1 + m * 10 + variant))[m]!;
          expect(call, `${phase} call ${m}`).not.toThrow();
          expectSoundState(room.state);
        }
      }
    }
  });

  it('stays sound through long random sequences of calls', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rng = new Rng(seed);
      const room = createRoomAuthority('ABCDE', { mode: seed % 2 ? 'cup' : 'single' }, { seed });
      const visited = new Set<RoomPhase>();
      // Frozen all the way down: editing an announced state in place would throw here.
      room.onChange = (s) => visited.add(deepFreeze(s).phase);
      const list = calls(room, rng);
      for (let i = 0; i < 400; i++) {
        rng.pick(list)();
        expectSoundState(room.state);
      }
      if (seed % 2) expect(visited.size).toBeGreaterThanOrEqual(4);
    }
  });
});
