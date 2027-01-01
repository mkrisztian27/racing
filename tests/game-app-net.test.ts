import { describe, expect, it, vi } from 'vitest';
import {
  TransportError,
  type LobbyState,
  type NetSession,
  type NetStatus,
  type SessionHandlers,
} from '@/core/net';
import type { RaceSetup } from '@/core/sim';
import type { NetFactories } from '@/game/app';
import { CONNECT_FAILED } from '@/game/flow';
import { DEFAULT_RACE_SETTINGS } from '@/game/room';
import { rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';
import { createSoloSession, createTransport } from '@/net';

useFakeClock();

// ---- multiplayer against the session interface -------------------------------------------------------

function lobby(phase: LobbyState['phase'], names: string[]): LobbyState {
  return {
    roomCode: 'ABQ7K',
    phase,
    players: names.map((name, seat) => ({
      id: `p${seat}`,
      seat,
      name,
      pilot: 'pix',
      host: seat === 0,
      connected: true,
    })),
    settings: { ...DEFAULT_RACE_SETTINGS },
    cup: null,
    succession: [],
    generation: 0,
  };
}

function fakeSession(role: 'host' | 'guest', me: string) {
  const calls: string[] = [];
  let clock = 0;
  const status: NetStatus = { state: 'online', error: null, hostSilent: false, rttMs: 30 };
  const session: NetSession & { handlers: SessionHandlers } = {
    role,
    myPlayerId: me,
    room: lobby('lobby', ['Host', 'Guest']),
    status,
    handlers: {},
    hostNow: () => performance.now() + clock,
    setProfile: (p) => void calls.push(`profile:${JSON.stringify(p)}`),
    pickUpgrade: (c) => void calls.push(`pick:${c}`),
    leave: () => void calls.push('leave'),
    setSettings: (p) => void calls.push(`settings:${JSON.stringify(p)}`),
    startRace: () => void calls.push('start'),
    advance: () => void calls.push('advance'),
    kick: (id) => void calls.push(`kick:${id}`),
    attachWorld: (w) => void calls.push(w ? 'attach' : 'detach'),
    raceLoaded: (id) => void calls.push(`loaded:${id}`),
    beforeStep: () => void (steps.before += 1),
    afterStep: () => void (steps.after += 1),
    update: () => void calls.push('update'),
  };
  const steps = { before: 0, after: 0 };
  return { session, calls, steps, status, skew: (ms: number) => void (clock += ms) };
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

function raceSetup(karts: number): RaceSetup {
  return {
    raceId: 7,
    trackId: 'megacity',
    laps: 1,
    speed: 'race',
    cpu: 'normal',
    seed: 1,
    karts: Array.from({ length: karts }, (_, id) => ({
      id,
      seat: id,
      name: `K${id}`,
      pilot: 'pix' as const,
      human: id < 2,
      entrant: `p${id}`,
      upgrades: [],
    })),
  };
}

describe('hosting', () => {
  it('says so in plain words when the room cannot be opened', async () => {
    const { app, a } = rig('', { net: factories({}) });
    app.actions.createRoom();
    expect(app.store.get()).toMatchObject({ screen: 'loading', net: { state: 'connecting' } });
    app.actions.createRoom(); // a second tap changes nothing
    await settle();
    expect(app.store.get()).toMatchObject({
      screen: 'home',
      mode: null,
      toast: CONNECT_FAILED,
      net: { state: 'failed', error: CONNECT_FAILED },
    });
    expect(a.calls).toContain('ui:error');
    expect(app.problems).toEqual([]);
    // … and the toast goes away by itself.
    runUntil(app, () => app.store.get().toast === null, 600);
    expect(app.store.get().toast).toBeNull();
  });

  it('opens the lobby with a share link, and controls the room', async () => {
    const f = fakeSession('host', 'p0');
    const seen: string[] = [];
    const { app, wake } = rig('?laps=2', {
      net: factories({
        createHostSession: (_t, authority, profile) => {
          seen.push(authority.state.roomCode, profile.name);
          return Promise.resolve(f.session);
        },
      }),
    });
    app.actions.createRoom();
    await settle();
    expect(seen).toEqual(['AAAAA', 'Turbo Otter']);
    expect(app.store.get()).toMatchObject({
      screen: 'lobby',
      mode: 'host',
      canControl: true,
      myPlayerId: 'p0',
      shareUrl: 'https://example.org/racing/?r=ABQ7K',
      net: { state: 'online', rttMs: 30 },
    });
    expect(wake.at(-1)).toBe(true);

    app.actions.setRaceSettings({ mode: 'cup' });
    app.actions.kick('p1');
    app.actions.kick('p0'); // not yourself
    app.actions.startRace();
    expect(f.calls).toEqual(['settings:{"mode":"cup"}', 'kick:p1', 'start']);

    runUntil(app, () => false, 40);
    expect(f.calls.filter((c) => c === 'update').length).toBeGreaterThanOrEqual(1);
    expect(app.backgroundTickMs()).toBe(250);

    app.actions.leaveRoom();
    expect(f.calls.at(-1)).toBe('leave');
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null, shareUrl: null });
  });

  describe('a page that is reloaded', () => {
    /** A room with the host alone in it, at the code asked for (or a fresh one). */
    const opener = (fresh: string, taken: string[] = []) => {
      const asked: (string | undefined)[] = [];
      const sessions: NetSession[] = [];
      const net = factories({
        createHostSession: (_t, _a, _p, options) => {
          asked.push(options?.roomCode);
          if (options?.roomCode && taken.includes(options.roomCode))
            return Promise.reject(new TransportError('closed', 'in use'));
          const { session } = fakeSession('host', 'p0');
          const room = { ...lobby('lobby', ['Host']), roomCode: options?.roomCode ?? fresh };
          const alone: NetSession = { ...session, room };
          sessions.push(alone);
          return Promise.resolve(alone);
        },
      });
      return { net, asked, sessions };
    };
    const open = async (net: NetFactories, storage?: ReturnType<typeof rig>['storage']) => {
      const made = rig('', { net, ...(storage ? { storage } : {}) });
      made.app.actions.createRoom();
      await settle();
      return made;
    };

    it('opens the same room again while nobody has joined, so the link that was sent works', async () => {
      const first = await open(opener('ABQ7K').net);
      const next = opener('ZZZZZ');
      const { app } = await open(next.net, first.storage);
      expect(next.asked).toEqual(['ABQ7K']);
      expect(app.store.get()).toMatchObject({ screen: 'lobby', shareUrl: 'https://example.org/racing/?r=ABQ7K' });
    });

    it('opens a fresh room when that code is still held', async () => {
      const first = await open(opener('ABQ7K').net);
      const next = opener('ZZZZZ', ['ABQ7K']);
      const { app } = await open(next.net, first.storage);
      expect(next.asked).toEqual(['ABQ7K', undefined]);
      expect(app.store.get()).toMatchObject({ screen: 'lobby', shareUrl: 'https://example.org/racing/?r=ZZZZZ' });
    });

    it('opens a fresh room after leaving on purpose, and once a friend has been in the old one', async () => {
      const first = await open(opener('ABQ7K').net);
      first.app.actions.leaveRoom();
      const second = opener('BBBBB');
      await open(second.net, first.storage);
      expect(second.asked).toEqual([undefined]);

      const room = second.sessions[0]!;
      room.handlers.room?.({ ...lobby('lobby', ['Host', 'Guest']), roomCode: 'BBBBB' });
      const third = opener('CCCCC');
      await open(third.net, first.storage);
      expect(third.asked).toEqual([undefined]);
    });
  });

  it('shares with the share sheet, else the clipboard, else reports failure', async () => {
    const f = fakeSession('host', 'p0');
    const shared: unknown[] = [];
    const copied: string[] = [];
    let shareWorks = true;
    let copyWorks = true;
    const { app } = rig('', {
      net: factories({ createHostSession: () => Promise.resolve(f.session) }),
      share: (d) =>
        shareWorks ? (shared.push(d), Promise.resolve()) : Promise.reject(new Error('NotAllowedError')),
      copyText: (t) =>
        copyWorks ? (copied.push(t), Promise.resolve()) : Promise.reject(new Error('denied')),
    });
    expect(await app.actions.share()).toBe('failed'); // nothing to share yet
    app.actions.createRoom();
    await settle();
    const link = 'https://example.org/racing/?r=ABQ7K';
    expect(await app.actions.share()).toBe('shared');
    // The link alone: a sentence next to it is all that some apps would pass on.
    expect(shared).toEqual([{ title: 'Nebula Dash', url: link }]);
    shareWorks = false;
    expect(await app.actions.share()).toBe('copied');
    expect(copied).toEqual([link]);
    expect(app.store.get().toast).toBe('Link copied');
    app.actions.dismissToast();
    copyWorks = false;
    expect(await app.actions.share()).toBe('failed');
    expect(app.store.get().toast).toMatch(/by hand/);

    copyWorks = true;
    expect(await app.actions.copyDiagnostics()).toBe(true);
    expect(copied.at(-1)).toContain('diagnostics');
    expect(copied.at(-1)).toContain('mode: host');
    copyWorks = false;
    expect(await app.actions.copyDiagnostics()).toBe(false);
  });

  it('drops a room that opens after the player gave up', async () => {
    const f = fakeSession('host', 'p0');
    let open!: (s: NetSession) => void;
    const { app } = rig('', {
      net: factories({ createHostSession: () => new Promise((resolve) => (open = resolve)) }),
    });
    app.actions.createRoom();
    await settle();
    app.actions.goHome();
    open(f.session);
    await settle();
    expect(f.calls).toEqual(['leave']);
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null });
  });
});

describe('joining', () => {
  it('opens on the join card for a link with a room code', () => {
    const { app } = rig('?r=abq7k');
    expect(app.store.get()).toMatchObject({ screen: 'join', joinCode: 'ABQ7K', mode: null });
  });

  it('keeps the card up with a friendly sentence when the room cannot be reached', async () => {
    const { app } = rig('?r=ABQ7K', {
      net: factories({
        createGuestSession: () => Promise.reject(new TransportError('room-not-found', 'peer-unavailable')),
      }),
    });
    app.actions.joinRoom('ABQ7K');
    expect(app.store.get().net.state).toBe('connecting');
    await settle();
    const state = app.store.get();
    expect(state).toMatchObject({ screen: 'join', mode: null, net: { state: 'failed' } });
    expect(state.net.error).toMatch(/could not be found/);
    // "Race solo" from the card still works.
    app.actions.openSolo();
    expect(screen(app)).toBe('setup');
  });

  it('offers "Join race CODE" on the home screen only while that can work, and keeps the address in step', async () => {
    const address: (string | null)[] = [];
    const setAddressRoom = (code: string | null): void => void address.push(code);

    // Backed out of the join card without trying: the room may well be there, so it stays on offer.
    const f = fakeSession('guest', 'p1');
    const a = rig('?r=ABQ7K', {
      setAddressRoom,
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    a.app.actions.goHome();
    expect(a.app.store.get()).toMatchObject({ screen: 'home', joinCode: 'ABQ7K' });
    expect(address).toEqual([]);

    // In, then out on purpose: not offered again, and the address no longer asks for the room.
    a.app.actions.joinRoom('ABQ7K');
    await settle();
    expect(screen(a.app)).toBe('lobby');
    expect(address).toEqual(['ABQ7K']);
    a.app.actions.leaveRoom();
    expect(a.app.store.get()).toMatchObject({ screen: 'home', joinCode: null });
    expect(address).toEqual(['ABQ7K', null]);

    // Removed by the host while in the room.
    address.length = 0;
    const g = fakeSession('guest', 'p1');
    const b = rig('?r=ABQ7K', {
      setAddressRoom,
      net: factories({ createGuestSession: () => Promise.resolve(g.session) }),
    });
    b.app.actions.joinRoom('ABQ7K');
    await settle();
    g.session.handlers.closed!('kicked', '');
    expect(b.app.store.get()).toMatchObject({ screen: 'home', joinCode: null });
    expect(address.at(-1)).toBeNull();

    // Turned away at the door because the host removed this device earlier.
    address.length = 0;
    const c = rig('?r=ABQ7K', {
      setAddressRoom,
      net: factories({
        createGuestSession: () => Promise.reject(Object.assign(new Error('removed'), { reason: 'kicked' })),
      }),
    });
    c.app.actions.joinRoom('ABQ7K');
    await settle();
    expect(c.app.store.get()).toMatchObject({ screen: 'home', joinCode: null });
    expect(c.app.store.get().toast).toMatch(/removed/);
    expect(address).toEqual([null]);

    // A room that is not there: the card offers another try, and giving up forgets it.
    address.length = 0;
    const d = rig('?r=ABQ7K', {
      setAddressRoom,
      net: factories({
        createGuestSession: () => Promise.reject(new TransportError('room-not-found', 'peer-unavailable')),
      }),
    });
    d.app.actions.joinRoom('ABQ7K');
    await settle();
    expect(d.app.store.get()).toMatchObject({ screen: 'join', joinCode: 'ABQ7K' });
    expect(address).toEqual([]);
    d.app.actions.goHome();
    expect(d.app.store.get()).toMatchObject({ screen: 'home', joinCode: null });
    expect(address).toEqual([null]);

    // A network hiccup is no reason to forget the room.
    address.length = 0;
    const e = rig('?r=ABQ7K', {
      setAddressRoom,
      net: factories({ createGuestSession: () => Promise.reject(new TransportError('signaling', 'offline')) }),
    });
    e.app.actions.joinRoom('ABQ7K');
    await settle();
    e.app.actions.goHome();
    expect(e.app.store.get()).toMatchObject({ screen: 'home', joinCode: 'ABQ7K' });
    expect(address).toEqual([]);
  });

  it('passes on the link that was joined, whatever code the host says the room has', async () => {
    const f = fakeSession('guest', 'p1');
    const address: (string | null)[] = [];
    const { app } = rig('?r=ABQ7K', {
      setAddressRoom: (code) => void address.push(code),
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    Object.assign(f.session.room, { roomCode: 'XXXXX' });
    app.actions.joinRoom('ABQ7K');
    await settle();
    expect(app.store.get().room!.roomCode).toBe('XXXXX');
    expect(app.store.get().shareUrl).toBe('https://example.org/racing/?r=ABQ7K');
    expect(address).toEqual(['ABQ7K']);
  });

  it('rejects a code that cannot be a room without trying the network', () => {
    const { app } = rig();
    app.actions.joinRoom('!!');
    expect(app.store.get()).toMatchObject({ screen: 'join', net: { state: 'failed' } });
  });

  it('races as a guest: lobby, race on the host clock, results, and the host leaving', async () => {
    const f = fakeSession('guest', 'p1');
    const joined: string[] = [];
    const { app, r, i, hud } = rig('?r=ABQ7K&skipintro=1', {
      net: factories({
        createGuestSession: (_t, code, profile) => {
          joined.push(code, profile.name);
          return Promise.resolve(f.session);
        },
      }),
    });
    app.actions.joinRoom('abq7k');
    await settle();
    expect(joined).toEqual(['ABQ7K', 'Turbo Otter']);
    // A guest can pass the link on too.
    expect(app.store.get()).toMatchObject({
      screen: 'lobby',
      mode: 'guest',
      canControl: false,
      shareUrl: 'https://example.org/racing/?r=ABQ7K',
      myPlayerId: 'p1',
    });
    expect(r.calls.at(-1)).toBe('menu:Host,Guest');

    // A guest cannot run the room.
    app.actions.startRace();
    app.actions.setRaceSettings({ speed: 'hyper' });
    app.actions.kick('p0');
    app.actions.pickUpgrade(2);
    app.actions.setProfile({ pilot: 'mimi' });
    expect(f.calls).toEqual(['pick:2', 'profile:{"pilot":"mimi"}']);
    f.calls.length = 0;

    const h = f.session.handlers;
    h.room!({ ...lobby('lobby', ['Host', 'Guest', 'Third']) });
    expect(app.store.get().room?.players).toHaveLength(3);
    h.status!({ ...f.status, rttMs: 55 });
    expect(app.store.get().net.rttMs).toBe(55);

    h.room!(lobby('loading', ['Host', 'Guest', 'Third']));
    expect(screen(app)).toBe('lobby');
    h.raceInit!(raceSetup(3), 1, ['remote', 'local', 'remote']);
    expect(app.store.get()).toMatchObject({ screen: 'loading', loadingText: null });
    await settle();
    expect(f.calls).toEqual(['attach', 'loaded:7']);
    expect(app.store.get().loadingText).toMatch(/Waiting/);
    expect(app.backgroundTickMs()).toBe(16);

    // GO in 3.1 s of HOST time; this device's estimate of the host clock is what counts.
    h.raceGo!(f.session.hostNow() + 3100);
    expect(screen(app)).toBe('race');
    expect(i.calls.at(-1)).toBe('controls:true');
    runUntil(app, () => false, 60);
    expect(app.race()!.time).toBeCloseTo(-2.1, 1);
    f.skew(1500); // the clock estimate jumps ahead: the world follows it
    runUntil(app, () => false, 30);
    expect(app.race()!.time).toBeCloseTo(-0.1, 1);
    expect(f.steps.before).toBe(f.steps.after);
    expect(f.steps.before).toBeGreaterThan(150);
    expect(hud()).toMatchObject({ total: 3, spectating: false, hostSilent: false });
    f.status.hostSilent = true;
    runUntil(app, () => false, 1);
    expect(hud()!.hostSilent).toBe(true);

    // Hidden: timer ticks keep the world on the clock, nothing is drawn.
    const drawn = r.count('render');
    vi.advanceTimersByTime(2000);
    app.frame(0.25, true);
    expect(app.race()!.time).toBeCloseTo(1.9, 1);
    expect(r.count('render')).toBe(drawn);
    expect(app.store.get().overlay).toBe('none');

    runUntil(app, () => app.race()!.time > 3, 200);
    const results = app.race()!.karts.map((k) => ({
      kart: k.id,
      entrant: `p${k.id}`,
      name: `K${k.id}`,
      pilot: 'pix' as const,
      seat: k.id,
      human: k.id < 2,
      rank: k.id + 1,
      time: 20 + k.id,
      bestLap: 20 + k.id,
      finished: true,
    }));
    h.raceEnd!(results, lobby('results', ['Host', 'Guest', 'Third']));
    expect(app.store.get()).toMatchObject({
      screen: 'results',
      results: { me: 'p1', trackId: 'megacity', cup: null },
    });
    const stepsAtEnd = f.steps.after;
    runUntil(app, () => false, 10);
    expect(f.calls.at(-1)).toBe('detach');
    expect(f.steps.after).toBe(stepsAtEnd);
    app.actions.advance(); // only the host moves on
    expect(f.calls).not.toContain('advance');

    h.room!(lobby('lobby', ['Host', 'Guest', 'Third']));
    expect(screen(app)).toBe('lobby');
    expect(app.race()).toBeNull();

    h.closed!('host-left', '');
    expect(app.store.get()).toMatchObject({ screen: 'home', mode: null, room: null });
    expect(app.store.get().toast).toMatch(/host left/i);
    // The old session's handlers are dead: a late message changes nothing.
    h.room?.(lobby('lobby', ['Ghost']));
    expect(app.store.get().room).toBeNull();
  });

  it('watches as a spectator when it has no kart', async () => {
    const f = fakeSession('guest', 'p5');
    const { app, r, i, hud } = rig('?r=ABQ7K', {
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    app.actions.joinRoom('ABQ7K');
    await settle();
    f.session.handlers.raceInit!(raceSetup(2), -1, ['remote', 'remote']);
    f.session.handlers.raceGo!(f.session.hostNow() - 10_000); // joined ten seconds into the race
    await settle();
    expect(screen(app)).toBe('race');
    const frames = runUntil(app, () => app.race()!.time > 10, 50);
    expect(frames).toBeLessThan(10);
    runUntil(app, () => false, 2);
    expect(r.calls).toContain('camera:spectate');
    expect(hud()!.spectating).toBe(true);
    expect(i.calls).not.toContain('controls:true');
    // ... but a phone still needs a way to the race menu, to leave.
    expect(i.pause.at(-1)).toBe(true);
    app.actions.setOverlay('pause');
    expect(i.pause.at(-1)).toBe(false);
    app.actions.leaveRoom();
    expect(screen(app)).toBe('home');
    expect(i.pause.at(-1)).toBe(false);
  });

  it('takes the driving controls away once the local kart has finished, and keeps the pause button', async () => {
    const f = fakeSession('guest', 'p1');
    const { app, i } = rig('?r=ABQ7K', {
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    app.actions.joinRoom('ABQ7K');
    await settle();
    f.session.handlers.raceInit!(raceSetup(2), 1, ['remote', 'local']);
    f.session.handlers.raceGo!(f.session.hostNow());
    await settle();
    expect(screen(app)).toBe('race');
    expect(i.calls.at(-1)).toBe('controls:true');
    expect(i.pause.at(-1)).toBe(true);
    // Drive it home on the wheel of a computer driver: the other kart never moves, so the race goes on.
    runUntil(app, () => app.race()!.karts[1]!.finished, 60 * 200);
    expect(app.race()!.karts[1]!.finished).toBe(true);
    runUntil(app, () => false, 2);
    expect(screen(app)).toBe('race');
    expect(app.race()!.karts[0]!.finished).toBe(false);
    expect(i.calls.at(-1)).toBe('controls:false');
    expect(i.pause.at(-1)).toBe(true);
  });

  it('shows nothing of a race that was torn down in the middle of a frame (no stale minimap)', async () => {
    for (const withSetTrack of [true, false]) {
      const f = fakeSession('guest', 'p1');
      const { app } = rig('?r=ABQ7K', {
        net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
      });
      const seen: string[] = [];
      app.setUi({
        updateHud: (frame) => void seen.push(`frame:${frame.track ? frame.track.def.id : 'none'}`),
        message() {},
        ...(withSetTrack ? { setTrack: (t) => void seen.push(`track:${t ? t.def.id : 'none'}`) } : {}),
        dispose() {},
      });
      app.actions.joinRoom('ABQ7K');
      await settle();
      f.session.handlers.raceInit!(raceSetup(2), 1, ['remote', 'local']);
      f.session.handlers.raceGo!(f.session.hostNow());
      await settle();
      runUntil(app, () => app.race()!.time > 0.5, 600);
      expect(seen.at(-1)).toBe('frame:megacity');
      // The host removes us while the world is being stepped.
      f.session.afterStep = () => f.session.handlers.closed?.('kicked', '');
      runUntil(app, () => app.race() === null, 10);
      runUntil(app, () => false, 5);
      expect(screen(app)).toBe('home');
      expect(seen.at(-1)).toBe(withSetTrack ? 'track:none' : 'frame:none');
    }
  });

  it('returns to the join card when the connection is lost, ready to rejoin', async () => {
    const f = fakeSession('guest', 'p1');
    const { app } = rig('?r=ABQ7K', {
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    app.actions.joinRoom('ABQ7K');
    await settle();
    f.session.handlers.raceInit!(raceSetup(2), 1, ['remote', 'local']);
    await settle();
    f.session.handlers.closed!('error', 'Host connection lost');
    expect(app.store.get()).toMatchObject({
      screen: 'join',
      joinCode: 'ABQ7K',
      mode: null,
      net: { state: 'failed', error: 'Host connection lost' },
    });
    expect(app.race()).toBeNull();
    expect(f.calls).toContain('detach');
  });

  it('survives a race it cannot build', async () => {
    const f = fakeSession('guest', 'p1');
    const { app } = rig('?r=ABQ7K', {
      net: factories({ createGuestSession: () => Promise.resolve(f.session) }),
    });
    app.actions.joinRoom('ABQ7K');
    await settle();
    const bad = raceSetup(2);
    bad.karts[1]!.id = 5;
    f.session.handlers.raceInit!(bad, 1, ['remote', 'local']);
    expect(screen(app)).toBe('lobby');
    expect(app.store.get().toast).toMatch(/could not be loaded/);
    expect(app.problems).toHaveLength(1);
  });
});
