import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '@/config';
import { MAX_PLAYERS, type Link } from '@/core/net';
import { createRoomAuthority } from '@/game/room';
import { JoinRejected, createSoloSession } from '@/net';
import { parseHostMsg } from '@/net/protocol';
import { createRig, createTestAuthority, memoryStore } from './helpers/net';

const names = (room: { players: { name: string }[] }): string[] => room.players.map((p) => p.name);

describe('lobby', () => {
  it('shows joins, profile changes and leaves on every device', async () => {
    const rig = await createRig();
    const ann = await rig.addGuest('Ann', { pilot: 'mimi' });
    const bo = await rig.addGuest('Bo', { pilot: 'rook' });
    for (const d of rig.devices) {
      expect(names(d.session.room)).toEqual(['Hosty', 'Ann', 'Bo']);
      expect(d.session.room.players.map((p) => p.seat)).toEqual([0, 1, 2]);
    }
    expect(rig.host.session.role).toBe('host');
    expect(ann.session.role).toBe('guest');
    expect(ann.session.myPlayerId).toBe(rig.host.session.room.players[1]!.id);
    expect(ann.session.myPlayerId).not.toBe(bo.session.myPlayerId);
    expect(ann.session.status.state).toBe('online');

    ann.session.setProfile({ name: '  Annabel <3  ', pilot: 'zazz' });
    rig.host.session.setProfile({ name: 'Boss' });
    rig.host.session.setSettings({ speed: 'hyper' });
    await rig.run(100);
    for (const d of rig.devices) {
      expect(names(d.session.room)).toEqual(['Boss', 'Annabel 3', 'Bo']);
      expect(d.session.room.players[1]!.pilot).toBe('zazz');
      expect(d.session.room.settings.speed).toBe('hyper');
    }
    // Guests cannot change the room.
    bo.session.setSettings({ speed: 'cruise' });
    bo.session.startRace();
    bo.session.kick(ann.session.myPlayerId);
    await rig.run(100);
    expect(rig.host.session.room.settings.speed).toBe('hyper');
    expect(rig.host.session.room.phase).toBe('lobby');

    bo.session.leave();
    expect(bo.closed?.reason).toBe('left');
    await rig.run(100);
    expect(names(rig.host.session.room)).toEqual(['Boss', 'Annabel 3']);
    expect(names(ann.session.room)).toEqual(['Boss', 'Annabel 3']);
  });

  it('everyone sees the room code that the transport opened', async () => {
    const rig = await createRig();
    const ann = await rig.addGuest('Ann');
    const code = rig.host.session.room.roomCode;
    expect(code).toMatch(/^[A-Z0-9]{5}$/);
    expect(code).not.toBe('TESTS');
    expect(ann.session.room.roomCode).toBe(code);
  });

  it('turns a ninth player away with "full"', async () => {
    const rig = await createRig();
    for (let i = 1; i < MAX_PLAYERS; i++) await rig.addGuest(`G${i}`);
    expect(rig.host.session.room.players).toHaveLength(MAX_PLAYERS);
    const { result } = rig.tryJoin('Late');
    let error: unknown = null;
    result.catch((e: unknown) => (error = e));
    await rig.runUntil(() => error !== null, 2000);
    expect(error).toBeInstanceOf(JoinRejected);
    expect((error as JoinRejected).reason).toBe('full');
    expect(rig.host.session.room.players).toHaveLength(MAX_PLAYERS);
  });

  it('turns away another protocol version, and ignores chatter before hello', async () => {
    const rig = await createRig();
    const device = rig.hub.transport();
    let link: Link | null = null;
    void device.join(rig.host.session.room.roomCode).then((l) => (link = l));
    await rig.runUntil(() => link !== null, 500);
    const got: unknown[] = [];
    let closed = false;
    link!.onMessage = (_c, data) => got.push(parseHostMsg(data));
    link!.onClose = () => (closed = true);
    link!.send('reliable', JSON.stringify({ t: 'setMe', name: 'Sneaky' }));
    link!.send(
      'reliable',
      JSON.stringify({
        t: 'hello',
        v: PROTOCOL_VERSION + 1,
        name: 'Old',
        pilot: 'pix',
        token: 'a'.repeat(32),
      }),
    );
    await rig.run(1500);
    expect(got).toEqual([{ t: 'reject', reason: 'version' }]);
    expect(closed).toBe(true);
    expect(rig.host.session.room.players).toHaveLength(1);
  });

  it('kicks a player, who cannot come straight back', async () => {
    const rig = await createRig();
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store });
    const bo = await rig.addGuest('Bo');
    rig.host.session.kick(ann.session.myPlayerId);
    await rig.run(1000);
    expect(ann.closed?.reason).toBe('kicked');
    expect(names(rig.host.session.room)).toEqual(['Hosty', 'Bo']);
    expect(names(bo.session.room)).toEqual(['Hosty', 'Bo']);
    const { result } = rig.tryJoin('Ann', store);
    let error: unknown = null;
    result.catch((e: unknown) => (error = e));
    await rig.runUntil(() => error !== null, 2000);
    expect((error as JoinRejected).reason).toBe('kicked');
  });

  it('frees the seat of a guest who goes silent in the lobby', async () => {
    const rig = await createRig();
    const ann = await rig.addGuest('Ann');
    await rig.addGuest('Bo');
    ann.frozen = true;
    ann.transport.vanish();
    await rig.run(3000);
    expect(rig.host.session.room.players).toHaveLength(3);
    await rig.run(2000);
    expect(names(rig.host.session.room)).toEqual(['Hosty', 'Bo']);
  });

  it('gives two tabs that share a token a seat each', async () => {
    const rig = await createRig();
    const store = memoryStore();
    const one = await rig.addGuest('Tab1', { store });
    const two = await rig.addGuest('Tab2', { store });
    expect(one.session.myPlayerId).not.toBe(two.session.myPlayerId);
    expect(names(rig.host.session.room)).toEqual(['Hosty', 'Tab1', 'Tab2']);
    await rig.run(3000);
    expect(one.closed).toBeNull();
    expect(two.closed).toBeNull();
  });

  it('passes draft picks to the room rules under the right player', async () => {
    const rig = await createRig();
    const ann = await rig.addGuest('Ann');
    ann.session.pickUpgrade(2);
    rig.host.session.pickUpgrade(1);
    await rig.run(100);
    expect(rig.authority.picks).toEqual([
      { entrant: 'p0', card: 1 },
      { entrant: ann.session.myPlayerId, card: 2 },
    ]);
  });

  it('estimates the host clock within 5 ms under symmetric latency, and reports the round trip', async () => {
    const rig = await createRig({ latencyMs: 80 });
    const ann = await rig.addGuest('Ann', { clockOffset: -123456.789 });
    const bo = await rig.addGuest('Bo', { clockOffset: 98765.4321 });
    for (const d of [ann, bo]) {
      expect(Math.abs(d.session.hostNow() - rig.hub.now())).toBeLessThan(5);
      expect(d.session.status.rttMs).toBeGreaterThan(150);
      expect(d.session.status.rttMs).toBeLessThan(175);
    }
    expect(rig.host.session.hostNow()).toBe(rig.hub.now());
  });

  it('stays close to the host clock when the network jitters', async () => {
    const rig = await createRig({ latencyMs: 60, jitterMs: 40 });
    const ann = await rig.addGuest('Ann');
    await rig.run(8000);
    expect(Math.abs(ann.session.hostNow() - rig.hub.now())).toBeLessThan(15);
  });

  it('works with the game layer room rules as well', async () => {
    const rig = await createRig({ authority: createRoomAuthority('ROOMS', {}, { laps: 1, cpuCount: 1 }) });
    const ann = await rig.addGuest('Ann');
    expect(names(ann.session.room)).toEqual(['Hosty', 'Ann']);
    rig.host.session.startRace();
    await rig.run(1000);
    expect(ann.setup?.karts).toHaveLength(3);
    expect(ann.myKart).toBeGreaterThanOrEqual(0);
    expect(ann.goAt).toBe(rig.host.goAt);
    expect(ann.session.room.phase).toBe('racing');
  });
});

describe('a page that goes away', () => {
  it('says bye: a guest frees its seat at once, a host closes the room for everyone', async () => {
    const page = globalThis as { addEventListener?: unknown; removeEventListener?: unknown };
    const listeners: (() => void)[] = [];
    page.addEventListener = (type: string, fn: () => void) => type === 'pagehide' && listeners.push(fn);
    page.removeEventListener = (_type: string, fn: () => void) =>
      void listeners.splice(listeners.indexOf(fn), 1);
    try {
      const rig = await createRig({ latencyMs: 20 });
      const ann = await rig.addGuest('Ann');
      const bo = await rig.addGuest('Bo');
      expect(listeners).toHaveLength(3);
      const [hostHide, annHide] = listeners as [() => void, () => void, () => void];
      annHide();
      await rig.run(60);
      // (A real page is gone after this. Ann's session here lives on, notices the closed link and
      // rejoins with her token a moment later — which is what a page restored from the
      // back/forward cache should do.)
      expect(rig.host.rooms.some((room) => names(room).join() === 'Hosty,Bo')).toBe(true);
      await rig.run(500);
      expect(names(rig.host.session.room).sort()).toEqual(['Ann', 'Bo', 'Hosty']);
      expect(ann.closed).toBeNull();
      hostHide();
      await rig.run(100);
      expect(bo.closed?.reason).toBe('host-left');
      expect(ann.closed?.reason).toBe('host-left');
    } finally {
      delete page.addEventListener;
      delete page.removeEventListener;
    }
  });
});

describe('solo session', () => {
  it('runs the same lifecycle with no network', () => {
    let clock = 0;
    const authority = createTestAuthority('SOLO1', { cpuCount: 2 });
    const session = createSoloSession(
      authority,
      { name: 'Me', pilot: 'pix' },
      { seed: 3, goDelayMs: 100, now: () => clock },
    );
    expect(session.role).toBe('solo');
    expect(session.status.state).toBe('offline');
    expect(session.room.players.map((p) => p.id)).toEqual([session.myPlayerId]);
    const seen: string[] = [];
    session.handlers = {
      raceInit: (setup, myKart, controls) => {
        seen.push(`init:${myKart}:${controls.join(',')}`);
        session.raceLoaded(setup.raceId);
      },
      raceGo: (goAt) => seen.push(`go:${goAt}`),
      room: (room) => seen.push(`room:${room.phase}`),
    };
    clock = 50;
    session.startRace();
    expect(seen).toEqual(['room:loading', 'init:2:ai,ai,local', 'room:racing', 'go:150']);
    session.startRace();
    expect(seen).toHaveLength(4);
    session.update();
    session.leave();
  });
});
