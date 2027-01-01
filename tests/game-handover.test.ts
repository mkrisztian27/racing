/**
 * Host handover as the game shows it (design §9.6): what the room looks like when another player
 * takes it over, and what each player is told.
 */
import { describe, expect, it } from 'vitest';
import { TransportError, type LobbyState, type NetSession, type NetStatus, type SessionHandlers } from '@/core/net';
import type { RaceSetup } from '@/core/sim';
import type { NetFactories } from '@/game/app';
import { createRoomAuthority, DEFAULT_RACE_SETTINGS, handoverState } from '@/game/room';
import { HOST_LEFT_FINDING } from '@/game/sessions';
import { rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { createSoloSession, createTransport } from '@/net';

useFakeClock();

function lobby(phase: LobbyState['phase'], names: string[], host = 0): LobbyState {
  return {
    roomCode: 'ABQ7K',
    phase,
    players: names.map((name, seat) => ({
      id: `p${seat}`,
      seat,
      name,
      pilot: 'pix',
      host: seat === host,
      connected: true,
    })),
    settings: { ...DEFAULT_RACE_SETTINGS },
    cup: null,
    succession: [],
    generation: host,
  };
}

describe('the room a new host takes over', () => {
  it('in the lobby: the same room without its old host, one generation on', () => {
    const next = handoverState(lobby('lobby', ['Host', 'Ann', 'Bo']), 'p1')!;
    expect(next).toMatchObject({ roomCode: 'ABQ7K', phase: 'lobby', generation: 1, cup: null });
    expect(next.players.map((p) => [p.name, p.seat, p.host])).toEqual([
      ['Ann', 1, true],
      ['Bo', 2, false],
    ]);
    expect(next.settings).toEqual(DEFAULT_RACE_SETTINGS);
  });

  it('is nobody\'s to take who is not in it', () => {
    expect(handoverState(lobby('lobby', ['Host', 'Ann']), 'p9')).toBeNull();
  });

  it('during a single race: the lobby', () => {
    for (const phase of ['loading', 'racing'] as const) {
      const next = handoverState(lobby(phase, ['Host', 'Ann', 'Bo']), 'p2')!;
      expect(next).toMatchObject({ phase: 'lobby', cup: null, generation: 1 });
      expect(next.players.map((p) => [p.name, p.host])).toEqual([
        ['Ann', false],
        ['Bo', true],
      ]);
    }
  });

  it('keeps a cup, its standings, upgrades and race counter through results, draft and a race', () => {
    const room = createRoomAuthority('ABQ7K', { mode: 'cup' }, { cpuCount: 1 });
    room.addPlayer({ id: 'p0', name: 'Host', pilot: 'pix', host: true });
    room.addPlayer({ id: 'p1', name: 'Ann', pilot: 'nova', host: false });
    const setup = room.beginRace(0);
    room.raceStarted();
    const results = setup.karts.map((k, index) => ({
      kart: k.id,
      entrant: k.entrant,
      name: k.name,
      pilot: k.pilot,
      seat: k.seat,
      human: k.human,
      rank: index + 1,
      time: 60 + index,
      bestLap: 20,
      finished: true,
    }));
    room.endRace(results);
    const scored = room.state;
    expect(scored.phase).toBe('results');
    expect(scored.races).toBe(1);

    // On the results: nothing but the host changes. The old host keeps its cup entry.
    const onResults = handoverState(scored, 'p1')!;
    expect(onResults).toMatchObject({ phase: 'results', generation: 1 });
    expect(onResults.cup).toEqual(scored.cup);
    expect(onResults.players.map((p) => [p.id, p.host, p.connected])).toEqual([
      ['p0', false, false],
      ['p1', true, true],
    ]);

    // The new host's room goes on from there: draft, then race 2 with the next race number.
    let clock = 50_000;
    const taken = createRoomAuthority('ABQ7K', onResults.settings, {
      cpuCount: 1,
      resume: onResults,
      raceId: scored.races!,
      now: () => clock,
    });
    taken.advance(clock);
    expect(taken.state.phase).toBe('draft');
    const draft = taken.state.cup!.draft!;

    // In the draft: the cards stay, the pick under way gets a full clock on the new host.
    clock = 90_000;
    const inDraft = handoverState({ ...taken.state, players: taken.state.players.map((p) => ({ ...p, host: p.id === 'p1' })) }, 'p1')!;
    const again = createRoomAuthority('ABQ7K', inDraft.settings, {
      cpuCount: 1,
      resume: inDraft,
      raceId: 1,
      now: () => clock,
    });
    expect(again.state.phase).toBe('draft');
    expect(again.state.cup!.draft!.cards.map((c) => c.upgrade)).toEqual(draft.cards.map((c) => c.upgrade));
    expect(again.state.cup!.draft!.deadline).toBe(98_000);

    // In the middle of race 2: back to the lobby with the cup on hold, and Start runs race 2 again.
    const racing: LobbyState = { ...taken.state, phase: 'racing', cup: { ...taken.state.cup!, raceIndex: 1 } };
    const held = handoverState(racing, 'p1')!;
    expect(held).toMatchObject({ phase: 'lobby' });
    expect(held.cup).toMatchObject({ raceIndex: 1, finished: false, draft: null });
    expect(held.cup!.entrants.map((e) => e.points)).toEqual(scored.cup!.entrants.map((e) => e.points));
    expect(held.players.map((p) => p.id)).toEqual(['p0', 'p1']); // seats of a cup wait for their players
    const resumed = createRoomAuthority('ABQ7K', held.settings, { cpuCount: 1, resume: held, raceId: 2 });
    const rerun = resumed.beginRace(0);
    expect(rerun.raceId).toBe(3);
    expect(rerun.trackId).toBe(held.cup!.tracks[1]);
    expect(resumed.state.cup!.raceIndex).toBe(1);
    expect(resumed.state.cup!.entrants.map((e) => e.points)).toEqual(scored.cup!.entrants.map((e) => e.points));

    // Choosing a single race instead drops the cup.
    const other = createRoomAuthority('ABQ7K', held.settings, { cpuCount: 1, resume: held, raceId: 2 });
    other.setSettings({ mode: 'single' });
    expect(other.state.cup).toBeNull();
  });
});

// ---- what the players see ------------------------------------------------------------------------

function fakeSession(role: 'host' | 'guest', me: string) {
  const status: NetStatus = { state: 'online', error: null, hostSilent: false, rttMs: 30, reforming: false };
  const calls: string[] = [];
  const session: NetSession & { handlers: SessionHandlers; role: 'host' | 'guest' | 'solo' } = {
    role,
    myPlayerId: me,
    room: lobby('lobby', ['Host', 'Ann', 'Bo']),
    status,
    handlers: {},
    hostNow: () => performance.now(),
    setProfile: () => {},
    pickUpgrade: () => {},
    leave: () => void calls.push('leave'),
    setSettings: (p) => void calls.push(`settings:${JSON.stringify(p)}`),
    startRace: () => void calls.push('start'),
    advance: () => {},
    kick: () => {},
    attachWorld: () => {},
    raceLoaded: () => {},
    beforeStep: () => {},
    afterStep: () => {},
    update: () => {},
  };
  return { session, status, calls };
}

function factories(over: Partial<NetFactories>): NetFactories {
  return {
    createSoloSession,
    createTransport,
    createHostSession: () => Promise.reject(new TransportError('signaling', 'not in this test')),
    createGuestSession: () => Promise.reject(new TransportError('signaling', 'not in this test')),
    ...over,
  };
}

function raceSetup(): RaceSetup {
  return {
    raceId: 7,
    trackId: 'megacity',
    laps: 1,
    speed: 'race',
    cpu: 'normal',
    seed: 1,
    karts: ['Host', 'Ann', 'Bo'].map((name, id) => ({
      id,
      seat: id,
      name,
      pilot: 'pix' as const,
      human: true,
      entrant: `p${id}`,
      upgrades: [],
    })),
  };
}

async function joined(me: string) {
  const f = fakeSession('guest', me);
  const made = rig('?r=ABQ7K&skipintro=1', {
    net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
  });
  made.app.actions.joinRoom('ABQ7K');
  await settle();
  expect(screen(made.app)).toBe('lobby');
  return { ...made, f, h: f.session.handlers };
}

describe('what a player sees of a handover', () => {
  it('a guest in the lobby stays in the lobby and is told who hosts now', async () => {
    const { app, f, h } = await joined('p2');
    f.status.reforming = true;
    h.status!(f.status);
    expect(screen(app)).toBe('lobby');
    expect(app.store.get().toast).toBe(HOST_LEFT_FINDING);
    expect(app.store.get().room).not.toBeNull();

    f.status.reforming = false;
    h.status!(f.status);
    h.room!(handoverState(lobby('lobby', ['Host', 'Ann', 'Bo']), 'p1')!);
    expect(app.store.get()).toMatchObject({ screen: 'lobby', mode: 'guest', canControl: false, toast: 'Ann is hosting now.' });
    expect(app.store.get().room!.players.map((p) => p.name)).toEqual(['Ann', 'Bo']);
    expect(app.store.get().shareUrl).toBe('https://example.org/racing/?r=ABQ7K');
  });

  it('the guest who takes over becomes the host of the screen too, and can run the room', async () => {
    const { app, f, h } = await joined('p1');
    app.actions.startRace();
    expect(f.calls).toEqual([]);
    f.status.reforming = true;
    h.status!(f.status);
    f.session.role = 'host';
    f.status.reforming = false;
    h.status!(f.status);
    h.room!(handoverState(lobby('lobby', ['Host', 'Ann', 'Bo']), 'p1')!);
    expect(app.store.get()).toMatchObject({
      screen: 'lobby',
      mode: 'host',
      canControl: true,
      myPlayerId: 'p1',
      toast: 'You are hosting now.',
    });
    app.actions.setRaceSettings({ speed: 'hyper' });
    app.actions.startRace();
    expect(f.calls).toEqual(['settings:{"speed":"hyper"}', 'start']);
  });

  it('a race under way is called off: a waiting screen that says why, then the lobby together', async () => {
    const { app, f, h } = await joined('p2');
    h.room!(lobby('loading', ['Host', 'Ann', 'Bo']));
    h.raceInit!(raceSetup(), 2, ['remote', 'remote', 'local']);
    await settle();
    h.room!(lobby('racing', ['Host', 'Ann', 'Bo']));
    h.raceGo!(f.session.hostNow() + 100);
    runUntil(app, () => screen(app) === 'race' && (app.race()?.time ?? -1) > 1, 2000);
    expect(screen(app)).toBe('race');

    f.status.reforming = true;
    h.status!(f.status);
    expect(app.race()).toBeNull();
    expect(app.store.get()).toMatchObject({ screen: 'loading', loadingText: HOST_LEFT_FINDING, overlay: 'none' });

    f.status.reforming = false;
    h.status!(f.status);
    h.room!(handoverState(lobby('racing', ['Host', 'Ann', 'Bo']), 'p1')!);
    const state = app.store.get();
    expect(state).toMatchObject({ screen: 'lobby', loadingText: null, results: null });
    expect(state.toast).toBe('Ann is hosting now. The race was called off because the host left.');
    expect(state.room!.players.map((p) => p.name)).toEqual(['Ann', 'Bo']);
    // The next handover in the lobby does not repeat the sentence about the race.
    f.status.reforming = true;
    h.status!(f.status);
    f.status.reforming = false;
    f.session.role = 'host';
    h.status!(f.status);
    h.room!({ ...handoverState(lobby('lobby', ['Host', 'Ann', 'Bo'], 1), 'p2')!, generation: 2 });
    expect(app.store.get().toast).toBe('You are hosting now.');
  });

  it('nobody could take over: home, with the reason', async () => {
    const { app, f, h } = await joined('p2');
    f.status.reforming = true;
    h.status!(f.status);
    h.closed!('host-left', '');
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null, room: null });
    expect(app.store.get().toast).toMatch(/host left/i);
  });
});
