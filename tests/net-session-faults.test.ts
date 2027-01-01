import { describe, expect, it } from 'vitest';
import { wrapDelta } from '@/core/math';
import type { Link } from '@/core/net';
import { makeKartNetState, type KartState } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { PROTOCOL_VERSION } from '@/config';
import { encodeSnapshots, parseHostMsg } from '@/net/protocol';
import { createRig, memoryStore, type Device, type Rig } from './helpers/net';

async function racing(rig: Rig, ms = 5000): Promise<void> {
  rig.host.session.startRace();
  await rig.run(ms);
}

/** A bare connection to the room, for speaking the protocol by hand. */
async function openLink(rig: Rig): Promise<Link> {
  let link: Link | null = null;
  void rig.hub
    .transport()
    .join(rig.host.session.room.roomCode)
    .then((l) => (link = l));
  await rig.runUntil(() => link !== null, 500);
  return link!;
}

describe('a guest who drops out of a race', () => {
  it('is replaced by a computer driver, keeps the seat, and gets the kart back with the same link', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 3, latencyMs: 30 });
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store });
    const bo = await rig.addGuest('Bo');
    await racing(rig);
    const kart = ann.myKart;
    const annId = ann.session.myPlayerId;
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');

    // Ann's phone dies without a word.
    ann.frozen = true;
    ann.transport.vanish();
    await rig.run(3500);
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');
    await rig.run(1000);
    expect(rig.host.world!.karts[kart]!.control).toBe('ai');
    const seat = rig.host.session.room.players.find((p) => p.id === annId)!;
    expect(seat.connected).toBe(false);
    expect(bo.session.room.players.find((p) => p.id === annId)!.connected).toBe(false);

    // The computer driver keeps the kart moving, and Bo sees it move.
    const p0 = rig.host.world!.karts[kart]!.progress;
    await rig.run(2000);
    expect(rig.host.world!.karts[kart]!.progress).toBeGreaterThan(p0 + 20);
    expect(await rig.apart(bo, rig.host, kart)).toBeLessThan(1.5);

    // Ann opens the link again: same token, same player, same kart.
    const back = await rig.addGuest('Ann', { store });
    expect(back.session.myPlayerId).toBe(annId);
    expect(rig.host.session.room.players.find((p) => p.id === annId)!.connected).toBe(true);
    await rig.run(1500);
    expect(back.setup!.raceId).toBe(rig.host.setup!.raceId);
    expect(back.myKart).toBe(kart);
    expect(back.goAt).toBe(rig.host.goAt);
    expect(back.world!.karts[kart]!.control).toBe('local');
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');
    // It carried on from where the computer driver was, not from the grid.
    const mine = back.world!.karts[kart]!;
    expect(mine.progress).toBeGreaterThan(p0);
    expect(mine.lap).toBe(rig.host.world!.karts[kart]!.lap);
    expect(await rig.apart(rig.host, back, kart)).toBeLessThan(1.5);
    expect(await rig.apart(bo, back, kart)).toBeLessThan(1.5);

    // And the race still ends the same for everyone.
    const devices = [rig.host, bo, back];
    await rig.runUntil(() => devices.every((d) => d.results !== null), 120000);
    expect(back.results).toEqual(rig.host.results);
    expect(bo.results).toEqual(rig.host.results);
    expect(rig.host.results!.find((r) => r.kart === kart)!.finished).toBe(true);
  }, 60000);

  it('gets the kart back when the tab was killed and reopened before the host noticed', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 3, latencyMs: 30 });
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store });
    const bo = await rig.addGuest('Bo');
    await racing(rig);
    const kart = ann.myKart;
    const annId = ann.session.myPlayerId;
    // The tab dies without a goodbye; 2.5 s later the page is open again. The host has not
    // dropped the seat yet (that takes 4 s of silence).
    ann.frozen = true;
    ann.transport.deafen();
    await rig.run(2500);
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');
    const back = await rig.addGuest('Ann', { store });
    expect(back.session.myPlayerId).toBe(annId);
    expect(back.myKart).toBe(kart);
    const p0 = rig.host.world!.karts[kart]!.progress;
    await rig.run(3000);
    // Somebody drives the kart the whole time: first the host's computer driver, then Ann again.
    expect(rig.host.world!.karts[kart]!.progress).toBeGreaterThan(p0 + 30);
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');
    expect(back.world!.karts[kart]!.control).toBe('local');
    expect(await rig.apart(bo, back, kart)).toBeLessThan(2);
    expect(await rig.apart(rig.host, back, kart)).toBeLessThan(2);
    expect(rig.host.session.room.players.filter((p) => p.id === annId).length).toBe(1);
  });

  it('hands over a kart last seen swerving at the wall from where it is, not from the starting grid', async () => {
    const rig = await createRig({ cpuCount: 0, laps: 3, latencyMs: 30 });
    const ann = await rig.addGuest('Ann');
    await racing(rig, 3000);
    const kart = ann.myKart;
    const mine = (): KartState => ann.world!.karts[kart]!;
    expect(await rig.runUntil(() => mine().speed > 25 && mine().grounded, 10000)).toBe(true);

    // Ann yanks the wheel, and her phone dies mid-swerve: the last anyone hears of her kart, it
    // is heading for the wall at full speed.
    ann.pilot = (_world, _kart, out) => Object.assign(out, { steer: 1, throttle: 1, brake: 0 });
    await rig.run(200);
    ann.frozen = true;
    ann.transport.vanish();
    const seen = rig.host.world!.karts[kart]!;
    const p0 = seen.progress;
    expect(p0).toBeGreaterThan(40);

    const falls: string[] = [];
    rig.host.onSimEvents = (events) => {
      for (const ev of events)
        if ((ev.type === 'fall' || ev.type === 'respawn') && ev.kart === kart) falls.push(ev.type);
    };
    await rig.run(3900);
    expect(seen.control).toBe('remote');
    // Held where a kart can be, with a rescue spot that is near it and not back on the grid.
    const track = rig.host.world!.track;
    const f = track.frameAt(seen.at.ribbon, seen.at.s, makeFrame());
    expect(Math.abs(seen.at.d)).toBeLessThan(f.halfWidth + Math.max(f.shoulderL, f.shoulderR));
    expect(Math.abs(seen.at.h)).toBeLessThan(0.5);
    expect(Math.abs(wrapDelta(seen.at.s - seen.lastSafe.s, track.length))).toBeLessThan(40);

    await rig.run(400);
    expect(seen.control).toBe('ai');
    // The computer driver carries on from there. However well it drives, the kart is never sent
    // back to the start: its progress does not collapse, and the first seconds need no rescue.
    let lowest = seen.progress;
    for (let i = 0; i < 120; i++) {
      await rig.run(1000 / 60);
      lowest = Math.min(lowest, seen.progress);
    }
    expect(falls).toEqual([]);
    expect(lowest).toBeGreaterThan(p0 - 10);
    expect(seen.progress).toBeGreaterThan(p0 + 10);
  });

  it('says goodbye when it leaves on purpose, so the computer driver takes over at once', async () => {
    const rig = await createRig({ cpuCount: 0 });
    const ann = await rig.addGuest('Ann');
    await racing(rig, 4000);
    ann.session.leave();
    await rig.run(100);
    expect(rig.host.world!.karts[ann.myKart]!.control).toBe('ai');
    expect(rig.host.session.room.players).toHaveLength(2);
    expect(rig.host.session.room.players[1]!.connected).toBe(false);
  });

  it('lets a newcomer watch a race that is under way', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 2 });
    const ann = await rig.addGuest('Ann');
    await racing(rig, 12000);
    const late = await rig.addGuest('Late');
    await rig.run(1000);
    expect(late.myKart).toBe(-1);
    expect(late.controls.every((c) => c === 'remote')).toBe(true);
    expect(late.goAt).toBe(rig.host.goAt);
    for (const k of rig.host.world!.karts) {
      const owner = k.id === ann.myKart ? ann : rig.host;
      expect(await rig.apart(late, owner, k.id, 20)).toBeLessThan(1.5);
    }
    // Laps done before the newcomer arrived were replayed to it.
    expect(late.world!.karts[ann.myKart]!.lap).toBe(rig.host.world!.karts[ann.myKart]!.lap);
    await rig.runUntil(() => late.results !== null, 120000);
    expect(late.results).toEqual(rig.host.results);
  }, 60000);
});

describe('losing the host', () => {
  it('closes guests with "host-left" when the host has been silent for 4 s and unreachable for 6 s more', async () => {
    const rig = await createRig({ cpuCount: 1, latencyMs: 30 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    await racing(rig, 4000);
    rig.host.frozen = true;
    rig.host.transport.vanish();
    const t0 = rig.hub.now();
    await rig.run(1900);
    expect(ann.session.status.hostSilent).toBe(false);
    await rig.run(700);
    expect(ann.session.status.hostSilent).toBe(true);
    expect(ann.closed).toBeNull();
    await rig.runUntil(() => ann.closed !== null && bo.closed !== null, 14000);
    for (const d of [ann, bo]) {
      expect(d.closed?.reason).toBe('host-left');
      expect(d.closed?.message).toMatch(/host/i);
      expect(d.session.status.state).toBe('failed');
      // 4 s of silence, then 6 s of knocking on the host's door.
      expect(rig.hub.now() - t0).toBeGreaterThan(9500);
      expect(rig.hub.now() - t0).toBeLessThan(11000);
      expect(d.statuses.some((s) => s.state === 'reconnecting')).toBe(true);
    }
  });

  it('closes guests at once when the host leaves', async () => {
    const rig = await createRig({ latencyMs: 30 });
    const ann = await rig.addGuest('Ann');
    rig.host.session.leave();
    expect(rig.host.closed?.reason).toBe('left');
    await rig.run(200);
    expect(ann.closed?.reason).toBe('host-left');
  });

  it('reconnects with its token when only the connection broke', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 3, latencyMs: 20 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    await racing(rig, 5000);
    const id = ann.session.myPlayerId;
    const inits = ann.raceInits;
    ann.frozen = true; // the page is suspended for a few seconds: the host drops Ann after 4 s of silence...
    await rig.run(4500);
    expect(rig.host.world!.karts[ann.myKart]!.control).toBe('ai');
    ann.frozen = false; // ...and Ann wakes up to a dead link, reconnects, and carries on.
    await rig.run(3000);
    expect(ann.closed).toBeNull();
    expect(ann.session.status.state).toBe('online');
    expect(ann.session.myPlayerId).toBe(id);
    expect(ann.raceInits).toBe(inits);
    expect(rig.host.world!.karts[ann.myKart]!.control).toBe('remote');
    expect(rig.host.session.room.players.find((p) => p.id === id)!.connected).toBe(true);
    expect(await rig.apart(bo, ann, ann.myKart)).toBeLessThan(1.5);
  });
});

describe('one-way silence', () => {
  it('gives a guest that could no longer hear the host its own seat back, not a new one', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 3, latencyMs: 20 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    await racing(rig, 5000);
    const id = ann.session.myPlayerId;
    const kart = ann.myKart;
    const seats = rig.host.session.room.players.length;
    const inits = ann.raceInits;

    // Nothing reaches Ann any more, but her snapshots still reach the host: to the host she is fine.
    ann.transport.deafen();
    await rig.run(3900);
    expect(ann.session.status.hostSilent).toBe(true);
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');
    expect(rig.host.session.room.players.find((p) => p.id === id)!.connected).toBe(true);

    // After 4 s she reconnects. The host still has her old connection, alive and recently heard:
    // she must get her seat and her kart all the same, and not be taken for a second tab.
    await rig.run(1500);
    expect(ann.closed).toBeNull();
    expect(ann.statuses.some((s) => s.state === 'reconnecting')).toBe(true);
    expect(ann.session.status.state).toBe('online');
    expect(ann.session.myPlayerId).toBe(id);
    expect(ann.raceInits).toBe(inits);
    expect(ann.world!.karts[kart]!.control).toBe('local');
    expect(rig.host.session.room.players).toHaveLength(seats);
    expect(rig.host.session.room.players.find((p) => p.id === id)!.connected).toBe(true);
    expect(rig.host.world!.karts[kart]!.control).toBe('remote');

    // And everyone sees her where she is again.
    await rig.run(1000);
    expect(await rig.apart(rig.host, ann, kart)).toBeLessThan(1.5);
    expect(await rig.apart(bo, ann, kart)).toBeLessThan(1.5);
    expect(await rig.apart(ann, bo, bo.myKart)).toBeLessThan(1.5);
  });

  it('takes a connected seat over only for its token together with its name', async () => {
    const rig = await createRig({ latencyMs: 10 });
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store });
    const token = [...store.data.values()][0]!;
    const annId = ann.session.myPlayerId;
    const hello = async (extra: Record<string, unknown>): Promise<string> => {
      const link = await openLink(rig);
      let you = '';
      link.onMessage = (_channel, data) => {
        const msg = typeof data === 'string' ? parseHostMsg(data) : null;
        if (msg?.t === 'welcome') you = msg.you;
      };
      link.send(
        'reliable',
        JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'X', pilot: 'nova', ...extra }),
      );
      await rig.runUntil(() => you !== '', 1000);
      return you;
    };

    // Someone who knows Ann's player id (everyone in the room does) but not her token: a new seat.
    const stranger = await hello({ token: 'stranger-token-0123456789', seat: annId });
    expect(stranger).not.toBe('');
    expect(stranger).not.toBe(annId);
    expect(ann.closed).toBeNull();
    expect(rig.host.session.room.players).toHaveLength(3);

    // Her token without the seat's name is a second tab of her browser: a new seat as well.
    const tab = await hello({ token });
    expect(tab).not.toBe(annId);
    expect(rig.host.session.room.players).toHaveLength(4);

    // Token and name together are Ann herself coming back: she gets her seat, although her old
    // connection was alive and well a moment ago.
    const back = await hello({ token, seat: annId });
    expect(back).toBe(annId);
    expect(rig.host.session.room.players).toHaveLength(4);
  });
});

describe('arriving after the flag has fallen', () => {
  const untilTheEnd = async (rig: Rig, devices: Device[]): Promise<void> => {
    expect(await rig.runUntil(() => devices.every((d) => d.results !== null), 120000)).toBe(true);
    expect(rig.host.session.room.phase).toBe('results');
  };

  it('shows a newcomer the results everyone else is looking at', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 1 });
    const ann = await rig.addGuest('Ann');
    rig.host.session.startRace();
    await untilTheEnd(rig, [rig.host, ann]);
    const late = await rig.addGuest('Late');
    expect(late.session.room.phase).toBe('results');
    expect(late.results).toEqual(rig.host.results);
    expect(late.results).toHaveLength(3);
    // There is no race for it to load: only the results.
    expect(late.raceInits).toBe(0);
  }, 60000);

  it('shows them to a player whose page was reloaded, in the seat that was theirs', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 1, latencyMs: 20 });
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store });
    const id = ann.session.myPlayerId;
    await racing(rig, 4000);
    ann.frozen = true;
    ann.transport.vanish();
    await untilTheEnd(rig, [rig.host]);
    const back = await rig.addGuest('Ann', { store });
    expect(back.session.myPlayerId).toBe(id);
    expect(back.results).toEqual(rig.host.results);
  }, 60000);

  it('shows them, once, to a player whose connection was away when the race ended', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 1, latencyMs: 20 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    const shown = { ann: 0, bo: 0 };
    for (const [name, d] of [
      ['ann', ann],
      ['bo', bo],
    ] as const) {
      const tell = d.session.handlers.raceEnd!;
      d.session.handlers.raceEnd = (results, room) => {
        shown[name]++;
        tell(results, room);
      };
    }
    await racing(rig, 4000);
    // Ann's phone loses its connection and goes to sleep while the others finish the race...
    ann.transport.deafen();
    ann.frozen = true;
    await untilTheEnd(rig, [rig.host, bo]);
    expect(ann.results).toBeNull();
    expect(rig.host.session.room.players.find((p) => p.id === ann.session.myPlayerId)!.connected).toBe(false);
    ann.frozen = false; // ...and wakes up to a dead link and a race that is over.
    await rig.run(3000);
    expect(ann.closed).toBeNull();
    expect(ann.session.status.state).toBe('online');
    expect(ann.session.room.phase).toBe('results');
    expect(ann.results).toEqual(rig.host.results);

    // Bo saw the end as it happened; a reconnect during the results does not show it to him again.
    bo.frozen = true;
    await rig.run(4500);
    bo.frozen = false;
    await rig.run(3000);
    expect(bo.session.status.state).toBe('online');
    expect(shown).toEqual({ ann: 1, bo: 1 });
  }, 60000);
});

describe('a hostile guest', () => {
  it('cannot move other karts, cheat the room or crash the host', async () => {
    const rig = await createRig({ cpuCount: 1, laps: 2 });
    const ann = await rig.addGuest('Ann');
    // The attacker is a raw connection speaking the protocol by hand.
    let link: Link | null = null;
    void rig.hub
      .transport()
      .join(rig.host.session.room.roomCode)
      .then((l) => (link = l));
    await rig.runUntil(() => link !== null, 500);
    const evil = link!;
    const got: string[] = [];
    evil.onMessage = (_c, data) => {
      if (typeof data === 'string') got.push(parseHostMsg(data)?.t ?? 'unparsed');
    };
    evil.send(
      'reliable',
      JSON.stringify({
        t: 'hello',
        v: PROTOCOL_VERSION,
        name: '<img src=x onerror=alert(1)>' + 'A'.repeat(500),
        pilot: 'rook',
        token: 'e'.repeat(32),
      }),
    );
    await rig.run(200);
    expect(got).toContain('welcome');
    const evilSeat = rig.host.session.room.players[2]!;
    expect(evilSeat.name.length).toBeLessThanOrEqual(14);
    expect(evilSeat.name).not.toMatch(/[<>]/);

    rig.host.session.startRace();
    const raceId = rig.host.setup!.raceId;
    await rig.run(100);
    expect(got).toContain('raceInit');
    evil.send('reliable', JSON.stringify({ t: 'loaded', raceId }));
    await rig.run(4000);
    expect(rig.host.session.room.phase).toBe('racing');
    expect(rig.host.world!.karts[rig.host.myKart]!.progress).toBeGreaterThan(5);
    const evilKart = rig.host.setup!.karts.find((k) => k.entrant === evilSeat.id)!.id;
    const annKart = ann.myKart;
    const cpuKart = 0;
    const hostKart = rig.host.myKart;
    expect(new Set([evilKart, annKart, cpuKart, hostKart]).size).toBe(4);

    const far = (kart: number, pos = { x: 5000, y: 50, z: 5000 }): ArrayBuffer => {
      const state = makeKartNetState();
      state.pos = pos;
      state.progress = 99999;
      state.lap = 99;
      return encodeSnapshots(raceId, [{ kart, time: rig.host.world!.time + 0.5, state }]);
    };
    const bogus = new ArrayBuffer(46);
    new DataView(bogus).setUint8(0, 1);
    new DataView(bogus).setUint8(1, 1);
    new DataView(bogus).setUint8(4, evilKart);
    new DataView(bogus).setFloat32(16, NaN, true);

    for (let round = 0; round < 30; round++) {
      // Snapshots for karts that are not its own, and broken ones for its own.
      for (const kart of [annKart, cpuKart, hostKart]) evil.send('fast', far(kart));
      evil.send(
        'fast',
        encodeSnapshots(
          raceId,
          [annKart, evilKart].map((kart) => ({ kart, time: 1e5, state: makeKartNetState() })),
        ),
      );
      evil.send('fast', far(evilKart, { x: NaN, y: 0, z: 0 }));
      evil.send('fast', far(evilKart, { x: Infinity, y: 0, z: 0 }));
      evil.send('fast', bogus);
      evil.send('fast', new ArrayBuffer(3));
      evil.send('fast', new ArrayBuffer(1 << 16));
      evil.send('reliable', new ArrayBuffer(7));
      // Events about other karts, host-only decisions, and nonsense.
      for (const kart of [annKart, cpuKart, hostKart]) {
        evil.send('reliable', JSON.stringify({ t: 'ev', raceId, ev: { e: 'finish', kart, time: 0.1 } }));
        evil.send(
          'reliable',
          JSON.stringify({ t: 'ev', raceId, ev: { e: 'lap', kart, lap: 1, lapTime: 0.1 } }),
        );
        evil.send(
          'reliable',
          JSON.stringify({
            t: 'ev',
            raceId,
            ev: { e: 'hit', kart, by: 'comet', attacker: evilKart, entity: -1 },
          }),
        );
        evil.send(
          'reliable',
          JSON.stringify({
            t: 'ev',
            raceId,
            ev: {
              e: 'spawn',
              id: 1,
              kind: 'bolt',
              owner: kart,
              at: { ribbon: 0, s: 0, d: 0, h: 0 },
              vs: 1,
              vd: 0,
              target: -1,
              time: 0,
            },
          }),
        );
      }
      evil.send(
        'reliable',
        JSON.stringify({
          t: 'ev',
          raceId,
          ev: { e: 'pulse', kart: evilKart, at: { ribbon: 0, s: 0, d: 0, h: 0 }, time: 0 },
        }),
      );
      evil.send(
        'reliable',
        JSON.stringify({
          t: 'ev',
          raceId,
          ev: { e: 'comet', id: 1, owner: evilKart, target: annKart, time: 0 },
        }),
      );
      evil.send(
        'reliable',
        `{"t":"ev","raceId":${raceId},"ev":{"e":"finish","kart":${evilKart},"time":1e999}}`,
      );
      evil.send(
        'reliable',
        JSON.stringify({ t: 'ev', raceId: raceId + 1, ev: { e: 'finish', kart: evilKart, time: 1 } }),
      );
      evil.send(
        'reliable',
        '{"t":"ev","raceId":1,"ev":{"__proto__":{"polluted":true},"e":"use","kart":0,"item":1}}',
      );
      evil.send('reliable', '}{ not json');
      evil.send('reliable', 'x'.repeat(100000));
      evil.send('reliable', JSON.stringify({ t: 'setMe', name: 'B'.repeat(4000) }));
      evil.send('reliable', JSON.stringify({ t: 'setMe', pilot: 'constructor' }));
      evil.send(
        'reliable',
        JSON.stringify({
          t: 'hello',
          v: PROTOCOL_VERSION,
          name: 'Again',
          pilot: 'rook',
          token: 'f'.repeat(32),
        }),
      );
      evil.send('reliable', JSON.stringify({ t: 'loaded', raceId: 'now' }));
      evil.send('reliable', JSON.stringify({ t: 'pick', card: -5 }));
      evil.send('reliable', JSON.stringify({ t: 'kick' }));
      evil.send('reliable', JSON.stringify({ t: 'room', room: { phase: 'lobby', players: [] } }));
      evil.send('reliable', JSON.stringify({ t: 'raceEnd', raceId, results: [] }));
      evil.send('reliable', 'null');
      await rig.run(100);
    }

    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    // Every kart is still where its own device has it.
    expect(await rig.apart(rig.host, ann, annKart, 20)).toBeLessThan(1.5);
    for (const kart of [cpuKart, hostKart])
      expect(await rig.apart(ann, rig.host, kart, 20)).toBeLessThan(1.5);
    for (const d of [rig.host, ann]) {
      const w = d.world!;
      for (const kart of [annKart, cpuKart, hostKart]) {
        const k = w.karts[kart]!;
        expect(k.finished, `${d.name} kart ${kart}`).toBe(false);
        expect(Math.abs(k.pos.x) + Math.abs(k.pos.z)).toBeLessThan(2000);
        expect(k.lap).toBeLessThan(5);
      }
      for (const k of w.karts) expect(Number.isFinite(k.pos.x + k.pos.y + k.pos.z + k.progress)).toBe(true);
      expect(d.results).toBeNull();
      expect(d.session.room.phase).toBe('racing');
      expect(d.closed).toBeNull();
    }
    expect(rig.host.session.room.players).toHaveLength(3);
    expect(rig.host.session.room.players[2]!.name.length).toBeLessThanOrEqual(14);
    expect(rig.authority.picks).toHaveLength(0);
    // Nothing the attacker said about other karts was passed on.
    expect(
      ann.applied.filter(
        (ev) =>
          ev.e === 'finish' || ev.e === 'hit' || ev.e === 'spawn' || ev.e === 'pulse' || ev.e === 'comet',
      ),
    ).toHaveLength(0);

    // It may speak for its own kart — and even then only with sane values.
    evil.send('reliable', JSON.stringify({ t: 'ev', raceId, ev: { e: 'use', kart: evilKart, item: 1 } }));
    await rig.run(200);
    expect(ann.applied.filter((ev) => ev.e === 'use')).toEqual([{ e: 'use', kart: evilKart, item: 1 }]);

    // The race still finishes for the honest players.
    await rig.runUntil(() => rig.host.results !== null && ann.results !== null, 120000);
    expect(ann.results).toEqual(rig.host.results);
  }, 60000);
});
