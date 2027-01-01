import { describe, expect, it } from 'vitest';
import { TransportError, type Channel, type Link, type WireData } from '@/core/net';
import { KF_BOOST, KF_DRIFT_R, KF_GROUNDED, makeKartNetState } from '@/core/sim';
import {
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_KART_BYTES,
  SNAPSHOT_VERSION,
  cleanEvent,
  decodeSnapshots,
  encodeSnapshots,
  eventOwner,
  parseGuestMsg,
  parseHostMsg,
  type KartSnapshot,
} from '@/net/protocol';
import { ClockSync } from '@/net/session/clock';
import { loadToken, playerIdFor } from '@/net/session/token';
import { createMemoryHub } from '@/net/transport/memory';
import { memoryStore } from './helpers/net';

function sampleSnapshot(kart: number): KartSnapshot {
  const state = makeKartNetState();
  state.pos = { x: 123.456, y: -7.25, z: 980.125 };
  state.vel = { x: 12.34, y: -0.5, z: -27.81 };
  state.fwd = { x: 0.6, y: 0, z: -0.8 };
  state.steer = -0.5;
  state.yawRate = 1.234;
  state.progress = 1534.5;
  state.flags = KF_GROUNDED | KF_DRIFT_R | KF_BOOST;
  state.driftTier = 2;
  state.item = 4;
  state.lap = 3;
  state.ribbon = 1;
  return { kart, time: 61.2345, state };
}

describe('snapshot codec', () => {
  it('round-trips every field within its precision', () => {
    const input = [sampleSnapshot(2), sampleSnapshot(5)];
    input[1]!.time = -2.5;
    const buffer = encodeSnapshots(70000 + 9, input);
    expect(buffer.byteLength).toBe(SNAPSHOT_HEADER_BYTES + 2 * SNAPSHOT_KART_BYTES);
    expect(new Uint8Array(buffer)[0]).toBe(SNAPSHOT_VERSION);
    const packet = decodeSnapshots(buffer)!;
    expect(packet.raceId).toBe((70000 + 9) & 0xffff);
    expect(packet.karts).toHaveLength(2);
    packet.karts.forEach((out, i) => {
      const a = input[i]!;
      expect(out.kart).toBe(a.kart);
      expect(out.time).toBeCloseTo(a.time, 4);
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(out.state.pos[axis]).toBeCloseTo(a.state.pos[axis], 3);
        expect(out.state.vel[axis]).toBeCloseTo(a.state.vel[axis], 2);
        expect(out.state.fwd[axis]).toBeCloseTo(a.state.fwd[axis], 3);
      }
      expect(out.state.steer).toBeCloseTo(a.state.steer, 2);
      expect(out.state.yawRate).toBeCloseTo(a.state.yawRate, 3);
      expect(out.state.progress).toBeCloseTo(a.state.progress, 2);
      expect(out.state.flags).toBe(a.state.flags);
      expect(out.state.driftTier).toBe(2);
      expect(out.state.item).toBe(4);
      expect(out.state.lap).toBe(3);
      expect(out.state.ribbon).toBe(1);
    });
  });

  it('accepts a typed-array view of the packet', () => {
    const bytes = new Uint8Array(encodeSnapshots(1, [sampleSnapshot(0)]));
    const padded = new Uint8Array(bytes.length + 8);
    padded.set(bytes, 4);
    expect(decodeSnapshots(padded.subarray(4, 4 + bytes.length))?.karts[0]?.kart).toBe(0);
  });

  it('drops anything malformed instead of throwing', () => {
    const good = encodeSnapshots(1, [sampleSnapshot(1)]);
    const mutate = (change: (view: DataView) => void): ArrayBuffer => {
      const copy = good.slice(0);
      change(new DataView(copy));
      return copy;
    };
    expect(decodeSnapshots(good)).not.toBeNull();
    expect(decodeSnapshots('hello')).toBeNull();
    expect(decodeSnapshots(new ArrayBuffer(0))).toBeNull();
    expect(decodeSnapshots(good.slice(0, 20))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setUint8(0, SNAPSHOT_VERSION + 1)))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setUint8(1, 2)))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setUint8(SNAPSHOT_HEADER_BYTES, 8)))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setUint8(SNAPSHOT_HEADER_BYTES + 1, 77)))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setFloat32(SNAPSHOT_HEADER_BYTES + 12, NaN, true)))).toBeNull();
    expect(
      decodeSnapshots(mutate((v) => v.setFloat32(SNAPSHOT_HEADER_BYTES + 16, Infinity, true))),
    ).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setFloat32(SNAPSHOT_HEADER_BYTES + 20, 1e9, true)))).toBeNull();
    expect(decodeSnapshots(mutate((v) => v.setFloat32(SNAPSHOT_HEADER_BYTES + 38, NaN, true)))).toBeNull();
    // A heading of all zeros is not a direction.
    expect(
      decodeSnapshots(
        mutate((v) => [30, 32, 34].forEach((o) => v.setInt16(SNAPSHOT_HEADER_BYTES + o, 0, true))),
      ),
    ).toBeNull();
    // The same kart twice in one packet.
    const twice = encodeSnapshots(1, [sampleSnapshot(1), sampleSnapshot(1)]);
    expect(decodeSnapshots(twice)).toBeNull();
  });

  it('never writes a non-finite velocity or heading', () => {
    const bad = sampleSnapshot(0);
    bad.state.vel.x = NaN;
    bad.state.yawRate = Infinity;
    bad.state.steer = NaN;
    const out = decodeSnapshots(encodeSnapshots(1, [bad]))!;
    expect(Number.isFinite(out.karts[0]!.state.vel.x)).toBe(true);
    expect(Number.isFinite(out.karts[0]!.state.yawRate)).toBe(true);
    expect(Number.isFinite(out.karts[0]!.state.steer)).toBe(true);
  });
});

describe('reliable messages', () => {
  const token = 'abcdef0123456789abcdef0123456789';

  it('accepts well-formed guest messages and cleans names', () => {
    const hello = parseGuestMsg(
      JSON.stringify({
        t: 'hello',
        v: 1,
        name: '  <b>Zed</b> the Unreasonably Long Name  ',
        pilot: 'nova',
        token,
      }),
    );
    expect(hello).toEqual({ t: 'hello', v: 1, name: 'bZed/b the Unr', pilot: 'nova', token });
    // A reconnecting device names the seat it had; anything that is not a sane id is left out.
    const again = { t: 'hello', v: 1, name: 'Zed', pilot: 'nova', token };
    expect(parseGuestMsg(JSON.stringify({ ...again, seat: 'p1a2b3c4d-2' }))).toEqual({
      ...again,
      seat: 'p1a2b3c4d-2',
    });
    for (const seat of ['', 'x'.repeat(41), 7, null, { id: 'p1' }]) {
      expect(parseGuestMsg(JSON.stringify({ ...again, seat }))).toEqual(again);
    }
    expect(parseGuestMsg(JSON.stringify({ t: 'setMe', name: 'Al\u0000ice' }))).toEqual({
      t: 'setMe',
      name: 'Alice',
    });
    expect(parseGuestMsg(JSON.stringify({ t: 'sync', c: 3 }))).toEqual({ t: 'sync', c: 3 });
    expect(parseGuestMsg(JSON.stringify({ t: 'loaded', raceId: 2 }))).toEqual({ t: 'loaded', raceId: 2 });
    expect(parseGuestMsg(JSON.stringify({ t: 'pick', card: 1 }))).toEqual({ t: 'pick', card: 1 });
    expect(parseGuestMsg(JSON.stringify({ t: 'bye' }))).toEqual({ t: 'bye' });
    const ev = {
      t: 'ev',
      raceId: 1,
      ev: {
        e: 'spawn',
        id: 4097,
        kind: 'bolt',
        owner: 1,
        at: { ribbon: 0, s: 10.5, d: -1, h: 0 },
        vs: 60,
        vd: 0,
        target: -1,
        time: 12.5,
      },
    };
    expect(parseGuestMsg(JSON.stringify(ev))).toEqual(ev);
  });

  it('rejects malformed guest messages', () => {
    const bad: unknown[] = [
      undefined,
      42,
      new ArrayBuffer(4),
      '',
      'not json',
      '[]',
      'null',
      '{"t":"nope"}',
      JSON.stringify({ t: 'hello', v: 1, name: 'A', pilot: 'mario', token }),
      JSON.stringify({ t: 'hello', v: 1, name: 'A', pilot: 'nova', token: 'short' }),
      JSON.stringify({ t: 'hello', v: '1', name: 'A', pilot: 'nova', token }),
      JSON.stringify({ t: 'hello', v: 1, name: { toString: 1 }, pilot: 'nova', token }),
      JSON.stringify({ t: 'setMe', pilot: 'x' }),
      JSON.stringify({ t: 'setMe', name: 7 }),
      '{"t":"sync","c":1e999}',
      JSON.stringify({ t: 'loaded', raceId: -1 }),
      JSON.stringify({ t: 'loaded', raceId: 1.5 }),
      JSON.stringify({ t: 'pick', card: 999 }),
      JSON.stringify({ t: 'ev', raceId: 1, ev: { e: 'hit', kart: 99, by: 'bolt', attacker: 0, entity: 1 } }),
      JSON.stringify({ t: 'ev', raceId: 1, ev: { e: 'lap', kart: 1, lap: 1.5, lapTime: 20 } }),
      '{"t":"ev","raceId":1,"ev":{"e":"finish","kart":1,"time":1e999}}',
      JSON.stringify({ t: 'ev', raceId: 1, ev: { e: 'use', kart: 1, item: [1] } }),
      JSON.stringify({ t: 'ev', raceId: 1, ev: { e: 'spawn', owner: 1, at: { s: { deep: 1 } } } }),
      JSON.stringify({ t: 'ev', raceId: 1, ev: null }),
      JSON.stringify({ t: 'setMe', name: 'x'.repeat(5000) }),
    ];
    for (const data of bad) expect(parseGuestMsg(data), String(data).slice(0, 60)).toBeNull();
  });

  it('says who may send each event', () => {
    expect(eventOwner({ e: 'use', kart: 3, item: 1 })).toBe(3);
    expect(eventOwner({ e: 'hit', kart: 2, by: 'bolt', attacker: 5, entity: 1 })).toBe(2);
    expect(
      eventOwner({
        e: 'spawn',
        id: 1,
        kind: 'mine',
        owner: 4,
        at: { ribbon: 0, s: 0, d: 0, h: 0 },
        vs: 0,
        vd: 0,
        target: -1,
        time: 0,
      }),
    ).toBe(4);
    expect(eventOwner({ e: 'gone', id: 1, why: 'hit' })).toBe('any');
    expect(eventOwner({ e: 'pulse', kart: 1, at: { ribbon: 0, s: 0, d: 0, h: 0 }, time: 0 })).toBe('host');
    expect(eventOwner({ e: 'comet', id: 1, owner: 1, target: 2, time: 0 })).toBe('host');
    // Only the fields an event has are passed on.
    expect(cleanEvent({ e: 'lap', kart: 1, lap: 2, lapTime: 31.5, extra: true })).toEqual({
      e: 'lap',
      kart: 1,
      lap: 2,
      lapTime: 31.5,
    });
  });

  it('passes an event on only when every field has the right type', () => {
    const spawn = {
      e: 'spawn',
      id: 5,
      kind: 'seeker',
      owner: 2,
      at: { ribbon: 0, s: 10, d: 0, h: 0 },
      vs: 0,
      vd: 0,
      target: 1,
      time: 12,
    };
    expect(cleanEvent(spawn)).toEqual(spawn);
    expect(cleanEvent({ ...spawn, target: -1 })).toEqual({ ...spawn, target: -1 });
    // A text where a kart number belongs would be looked up on the kart list as a property name.
    expect(cleanEvent({ ...spawn, target: 'map' })).toBeNull();
    expect(cleanEvent({ ...spawn, owner: 'length' })).toBeNull();
    expect(cleanEvent({ ...spawn, id: '5' })).toBeNull();
    expect(cleanEvent({ ...spawn, kind: 'nuke' })).toBeNull();
    expect(cleanEvent({ ...spawn, at: { ribbon: 'x', s: 0, d: 0, h: 0 } })).toBeNull();
    expect(cleanEvent({ ...spawn, at: 7 })).toBeNull();
    expect(cleanEvent({ ...spawn, time: true })).toBeNull();
    const { target: _target, ...noTarget } = spawn;
    expect(cleanEvent(noTarget)).toBeNull();

    const hit = { e: 'hit', kart: 1, by: 'bolt', attacker: 0, entity: 9 };
    expect(cleanEvent(hit)).toEqual(hit);
    expect(cleanEvent({ ...hit, by: 'toString' })).toBeNull();
    expect(cleanEvent({ ...hit, by: 'laser' })).toBeNull();
    expect(cleanEvent({ ...hit, attacker: 'constructor' })).toBeNull();
    expect(cleanEvent({ ...hit, kart: 8 })).toBeNull();

    expect(cleanEvent({ e: 'use', kart: 1, item: 3 })).toEqual({ e: 'use', kart: 1, item: 3 });
    expect(cleanEvent({ e: 'use', kart: 1, item: 99 })).toBeNull();
    expect(cleanEvent({ e: 'use', kart: 1, item: 'map' })).toBeNull();
    expect(cleanEvent({ e: 'gone', id: 1, why: 'bored' })).toBeNull();
    expect(cleanEvent({ e: 'box', kart: 1, box: '0' })).toBeNull();
    expect(cleanEvent({ e: 'finish', kart: 1, time: 'now' })).toBeNull();
    expect(cleanEvent({ e: 'comet', id: 1, owner: 1, target: 'map', time: 0 })).toBeNull();
    // The whole message goes with it, from a guest and from a host alike.
    const bad = JSON.stringify({ t: 'ev', raceId: 1, ev: { ...spawn, target: 'map' } });
    expect(parseGuestMsg(bad)).toBeNull();
    expect(parseHostMsg(bad)).toBeNull();
    expect(parseGuestMsg(JSON.stringify({ t: 'ev', raceId: 1, ev: spawn }))).toEqual({ t: 'ev', raceId: 1, ev: spawn });
    expect(cleanEvent({ e: 'teleport', kart: 1 })).toBeNull();
    expect(cleanEvent({ e: 'constructor', kart: 1 })).toBeNull();
  });

  it('checks host messages and cleans the names inside them', () => {
    const room = {
      roomCode: 'ABCDE',
      phase: 'lobby',
      players: [{ id: 'p0', seat: 0, name: '<i>Host</i>', pilot: 'pix', host: true, connected: true }],
      settings: { mode: 'single', track: 'megacity', speed: 'race', cpu: 'normal', fillCpu: true },
      cup: null,
      succession: [],
      generation: 0,
    };
    const welcome = parseHostMsg(JSON.stringify({ t: 'welcome', you: 'p1', room, hostTime: 5, race: null }));
    expect(welcome?.t).toBe('welcome');
    if (welcome?.t === 'welcome') expect(welcome.room.players[0]!.name).toBe('iHost/i');
    expect(parseHostMsg(JSON.stringify({ t: 'room', room: { ...room, phase: 'party' } }))).toBeNull();
    expect(
      parseHostMsg(JSON.stringify({ t: 'room', room: { ...room, players: [{ id: 'p0' }] } })),
    ).toBeNull();
    expect(parseHostMsg(JSON.stringify({ t: 'raceGo', raceId: 1, goAt: 'soon' }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ t: 'raceInit', setup: { raceId: 1 }, kart: 0 }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ t: 'reject', reason: 'because' }))).toBeNull();
    expect(parseHostMsg(JSON.stringify({ t: 'syncAck', c: 1, h: 2 }))).toEqual({ t: 'syncAck', c: 1, h: 2 });
    expect(parseHostMsg('{"t":')).toBeNull();
  });
});

describe('rejoin tokens', () => {
  it('keeps one token per room and survives missing or broken storage', () => {
    const store = memoryStore();
    const a = loadToken(store, 'ABCDE');
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(loadToken(store, 'ABCDE')).toBe(a);
    expect(loadToken(store, 'QRTUV')).not.toBe(a);
    expect(loadToken(null, 'ABCDE')).toMatch(/^[0-9a-f]{32}$/);
    const broken = {
      getItem: (): string | null => {
        throw new Error('blocked');
      },
      setItem: (): void => {
        throw new Error('blocked');
      },
    };
    expect(loadToken(broken, 'ABCDE')).toMatch(/^[0-9a-f]{32}$/);
    store.data.set('nd.rejoin.HACKS', '<script>');
    expect(loadToken(store, 'HACKS')).toMatch(/^[0-9a-f]{32}$/);
    expect(playerIdFor(a)).toBe(playerIdFor(a));
    expect(playerIdFor(a)).not.toContain(a.slice(0, 8));
  });
});

describe('clock sync', () => {
  it('picks the guess from the quickest round trip', () => {
    const clock = new ClockSync();
    // Host clock = local + 5000. One lopsided slow trip, then a quick symmetric one.
    let id = clock.ping(0);
    expect(clock.pong(id, 5000 + 150, 200)).toBe(true);
    expect(Math.abs(clock.offset - 5000)).toBeGreaterThan(20);
    id = clock.ping(1000);
    clock.pong(id, 6000 + 20, 1040);
    expect(clock.offset).toBeCloseTo(5000, 6);
    expect(clock.rtt).toBe(40);
    expect(clock.pong(999, 1, 2)).toBe(false);
  });
});

describe('memory transport', () => {
  const collect = (link: Link): { channel: Channel; data: WireData }[] => {
    const got: { channel: Channel; data: WireData }[] = [];
    link.onMessage = (channel, data) => got.push({ channel, data });
    return got;
  };

  async function pair(
    hub = createMemoryHub({ seed: 3 }),
  ): Promise<{ hub: ReturnType<typeof createMemoryHub>; hostSide: Link; guestSide: Link }> {
    const port = await hub.transport().host();
    let hostSide: Link | null = null;
    port.onGuest = (link) => (hostSide = link);
    const joining = hub.transport().join(port.roomCode);
    hub.advance(1);
    const guestSide = await joining;
    return { hub, hostSide: hostSide!, guestSide };
  }

  it('delivers asynchronously, reliable messages in order, and copies binary data', async () => {
    const { hub, hostSide, guestSide } = await pair();
    hub.setConditions({ latencyMs: 50, jitterMs: 40 });
    const got = collect(hostSide);
    const bytes = new Uint8Array([1, 2, 3]);
    for (let i = 0; i < 50; i++) guestSide.send('reliable', `m${i}`);
    guestSide.send('fast', bytes.buffer);
    bytes[0] = 99;
    expect(got).toHaveLength(0);
    hub.advance(49);
    expect(got).toHaveLength(0);
    hub.advance(100);
    const reliable = got.filter((g) => g.channel === 'reliable').map((g) => g.data);
    expect(reliable).toEqual(Array.from({ length: 50 }, (_, i) => `m${i}`));
    const fast = got.find((g) => g.channel === 'fast')!;
    expect(new Uint8Array(fast.data as ArrayBuffer)[0]).toBe(1);
  });

  it('loses and reorders only fast messages', async () => {
    const { hub, hostSide, guestSide } = await pair();
    hub.setConditions({ latencyMs: 30, jitterMs: 60, fastLoss: 0.3 });
    const got = collect(hostSide);
    for (let i = 0; i < 400; i++) {
      guestSide.send('fast', `f${i}`);
      guestSide.send('reliable', `r${i}`);
      hub.advance(5);
    }
    hub.advance(200);
    const fast = got.filter((g) => g.channel === 'fast').map((g) => Number((g.data as string).slice(1)));
    const reliable = got.filter((g) => g.channel === 'reliable');
    expect(reliable).toHaveLength(400);
    expect(fast.length).toBeGreaterThan(220);
    expect(fast.length).toBeLessThan(340);
    expect(fast.some((n, i) => i > 0 && n < fast[i - 1]!)).toBe(true);
  });

  it('reports closes once on both ends, after what was already sent', async () => {
    const { hub, hostSide, guestSide } = await pair();
    hub.setConditions({ latencyMs: 20 });
    const got = collect(guestSide);
    const closes: string[] = [];
    guestSide.onClose = (reason) => closes.push(`guest:${reason}`);
    hostSide.onClose = (reason) => closes.push(`host:${reason}`);
    hostSide.send('reliable', 'last words');
    hostSide.close();
    hostSide.close();
    expect(hostSide.open).toBe(false);
    hub.advance(100);
    expect(got.map((g) => g.data)).toEqual(['last words']);
    expect(closes.sort()).toEqual(['guest:peer closed', 'host:closed']);
    guestSide.send('reliable', 'anyone?');
    hub.advance(100);
    expect(closes).toHaveLength(2);
  });

  it('knows rooms: unknown codes, taken codes, closed rooms and vanished devices', async () => {
    const hub = createMemoryHub();
    const device = hub.transport();
    const port = await device.host('ABCDE');
    expect(port.roomCode).toBe('ABCDE');
    await expect(hub.transport().host('ABCDE')).rejects.toBeInstanceOf(TransportError);
    await expect(hub.transport().join('QQQQQ')).rejects.toMatchObject({ kind: 'room-not-found' });
    const auto = await hub.transport().host();
    expect(auto.roomCode).toMatch(/^[A-Z0-9]{5}$/);
    port.close();
    await expect(hub.transport().join('ABCDE')).rejects.toMatchObject({ kind: 'room-not-found' });

    const other = hub.transport();
    const port2 = await other.host('VANSH');
    const links: Link[] = [];
    port2.onGuest = (link) => links.push(link);
    const joining = hub.transport().join('VANSH');
    hub.advance(1);
    const guestSide = await joining;
    const closes: string[] = [];
    guestSide.onClose = (r) => closes.push(r);
    const got = collect(guestSide);
    other.vanish();
    links[0]!.send('reliable', 'from the grave');
    hub.advance(10000);
    expect(got).toHaveLength(0);
    expect(closes).toHaveLength(0);
    expect(guestSide.open).toBe(true);
  });
});
