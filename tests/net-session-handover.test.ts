/**
 * Host handover (design §9.6): when the host leaves, the room re-forms under the next player in
 * line, at the same room code, and nobody has to do anything. Devices on the in-memory network,
 * with the game's real room rules.
 */
import { describe, expect, it } from 'vitest';
import { TransportError, type HostPort, type Link, type LobbyState, type Transport } from '@/core/net';
import { createRoomAuthority, handoverState } from '@/game/room';
import { createGuestSession, type SessionOptions, type TakeOver } from '@/net';
import { proofFor, sha256Hex } from '@/net/session/token';
import type { MemoryDevice } from '@/net/transport/memory';
import { createRig, memoryStore, type Device, type Rig } from './helpers/net';

const ROOM = { laps: 1, cpuCount: 1 };

const takeOver: TakeOver = (room, me, now) =>
  createRoomAuthority(room.roomCode, room.settings, {
    ...ROOM,
    resume: handoverState(room, me)!,
    raceId: room.races ?? 0,
    now,
  });

async function room(options: { cup?: boolean } = {}): Promise<Rig> {
  const authority = createRoomAuthority('TESTS', options.cup ? { mode: 'cup' } : {}, ROOM);
  // The rig of the other session tests, with the game's own rules and handover switched on.
  let made: Rig | null = null;
  made = await createRig({
    latencyMs: 20,
    authority,
    hostSession: { takeOver, timer: (fn, ms) => made!.hub.after(ms, fn), storage: memoryStore() },
  });
  return made;
}

const join = (rig: Rig, name: string, session: SessionOptions = {}): Promise<Device> =>
  rig.addGuest(name, { session: { takeOver, ...session } });

const hostOf = (state: LobbyState): string => state.players.find((p) => p.host)?.name ?? '(nobody)';
const names = (state: LobbyState): string[] => state.players.map((p) => p.name).sort();
const toasts = (d: Device): boolean => d.statuses.some((s) => s.reforming);

/** Everyone still in the game sees the same room, hosted by `host`. */
function together(devices: Device[], host: Device): void {
  for (const d of devices) {
    expect(d.closed, `${d.name} was thrown out`).toBeNull();
    expect(d.session.status.state, d.name).toBe('online');
    expect(d.session.status.reforming, d.name).toBe(false);
    expect(d.session.room.players.find((p) => p.host)?.id, d.name).toBe(host.session.myPlayerId);
    expect(d.session.room.generation, d.name).toBe(host.session.room.generation);
    expect(names(d.session.room), d.name).toEqual(names(host.session.room));
    expect(d.session.role, d.name).toBe(d === host ? 'host' : 'guest');
  }
}

describe('seat proofs', () => {
  it('hashes like SHA-256', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    // Longer than one block.
    expect(sha256Hex('x'.repeat(100))).toBe('09ecb6ebc8bcefc733f6f2ec44f791abeed6a99edf0cc31519637898aebd52d8');
    expect(proofFor('0123456789abcdef0123456789abcdef')).toMatch(/^[0-9a-f]{32}$/);
    expect(proofFor('0123456789abcdef0123456789abcdef')).not.toBe(proofFor('1123456789abcdef0123456789abcdef'));
  });

  it('are published for every seat, and never the tokens themselves', async () => {
    const rig = await room();
    const store = memoryStore();
    const ann = await rig.addGuest('Ann', { store, session: { takeOver } });
    const token = [...store.data.values()][0]!;
    const state = ann.session.room;
    expect(Object.keys(state.proofs!).sort()).toEqual(state.players.map((p) => p.id).sort());
    expect(state.proofs![ann.session.myPlayerId]).toBe(proofFor(token));
    expect(JSON.stringify(state)).not.toContain(token);
  });
});

describe('the host leaves the lobby', () => {
  it('re-forms the room under the first guest: same code, same seats, and it works', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    const code = rig.host.session.room.roomCode;
    const ids = { ann: ann.session.myPlayerId, bo: bo.session.myPlayerId };
    const seats = Object.fromEntries(bo.session.room.players.map((p) => [p.id, p.seat]));
    rig.host.session.setSettings({ speed: 'hyper' });
    await rig.run(100);

    rig.host.session.leave();
    const done = await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 5000);
    expect(done).toBe(true);
    await rig.run(300);
    together([ann, bo], ann);
    expect(toasts(ann) && toasts(bo)).toBe(true);
    expect(ann.session.room).toMatchObject({ roomCode: code, generation: 1, phase: 'lobby' });
    expect(names(ann.session.room)).toEqual(['Ann', 'Bo']);
    expect(ann.session.myPlayerId).toBe(ids.ann);
    expect(bo.session.myPlayerId).toBe(ids.bo);
    for (const p of bo.session.room.players) expect(p.seat).toBe(seats[p.id]);
    expect(bo.session.room.settings.speed).toBe('hyper');

    // The new host runs the room: settings, a race, results both agree on.
    ann.session.setSettings({ track: 'orbital' });
    await rig.run(100);
    expect(bo.session.room.settings.track).toBe('orbital');
    ann.session.startRace();
    await rig.runUntil(() => ann.results !== null && bo.results !== null, 180000);
    expect(bo.results).toEqual(ann.results);
    expect(ann.results!.filter((r) => r.human).map((r) => r.name).sort()).toEqual(['Ann', 'Bo']);
    expect(ann.setup!.raceId).toBe(1);

    // The link everyone was sent still opens the room.
    const late = await join(rig, 'Cy');
    expect(late.session.room.generation).toBe(1);
    expect(hostOf(late.session.room)).toBe('Ann');
    expect(names(ann.session.room)).toEqual(['Ann', 'Bo', 'Cy']);
  }, 60000);

  it('makes the only other player the host', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    rig.host.session.leave();
    await rig.runUntil(() => ann.session.role === 'host', 3000);
    together([ann], ann);
    expect(names(ann.session.room)).toEqual(['Ann']);
    ann.session.startRace();
    await rig.runUntil(() => ann.results !== null, 180000);
    expect(ann.results!.find((r) => r.human)!.name).toBe('Ann');
  }, 60000);

  it('tells a guest so when nobody may take over (handover switched off)', async () => {
    const rig = await room();
    const ann = await rig.addGuest('Ann');
    rig.host.session.leave();
    await rig.run(300);
    expect(ann.closed?.reason).toBe('host-left');
  });
});

describe('the host dies without a word', () => {
  it('keeps trying the same host through a short blip, and hands over when it is gone for good', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    // A blip: the host freezes for 3 s. Nobody moves.
    rig.host.frozen = true;
    await rig.run(3000);
    rig.host.frozen = false;
    await rig.run(1500);
    together([rig.host, ann, bo], rig.host);
    expect(rig.host.session.room.generation).toBe(0);

    rig.host.frozen = true;
    rig.host.transport.vanish();
    const t0 = rig.hub.now();
    const done = await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 16000);
    expect(done).toBe(true);
    // 4 s of silence, 6 s of trying to get back to the same host, one last look for it (at most
    // 4 s), then the room re-forms.
    expect(rig.hub.now() - t0).toBeGreaterThan(9500);
    expect(rig.hub.now() - t0).toBeLessThan(15500);
    await rig.run(500);
    together([ann, bo], ann);

    // The dead host's registration still stands: the link's own address does not answer. A
    // newcomer finds the room all the same, at its next generation.
    const late = await join(rig, 'Cy');
    expect(hostOf(late.session.room)).toBe('Ann');
    // Once the registration lapses, the new host holds the link's address itself.
    rig.hub.expire(rig.host.transport);
    await rig.run(NET_ALIAS_WAIT);
    let direct: Link | null = null;
    void rig.hub
      .transport()
      .join(ann.session.room.roomCode)
      .then((l) => (direct = l));
    await rig.run(200);
    expect(direct).not.toBeNull();
    direct!.close();
  }, 30000);

  it('passes to the next in line when the successor is gone too', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    const cy = await join(rig, 'Cy');
    expect(rig.host.session.room.succession[0]).toBe(ann.session.myPlayerId);
    for (const d of [rig.host, ann]) {
      d.frozen = true;
      d.transport.vanish();
    }
    const done = await rig.runUntil(() => bo.session.role === 'host' && hostOf(cy.session.room) === 'Bo', 24000);
    expect(done).toBe(true);
    await rig.run(500);
    together([bo, cy], bo);
    // Ann's seat was kept for a while, then freed.
    await rig.run(16000);
    expect(names(bo.session.room)).toEqual(['Bo', 'Cy']);
    expect(names(cy.session.room)).toEqual(['Bo', 'Cy']);
  }, 30000);

  it('ends up in one room when two guests both open it', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    const cy = await join(rig, 'Cy');
    // Ann is first in line, but her request to open the room is held up on the way - long enough
    // for Bo, next in line, to conclude that she is gone and to open it himself.
    const open = ann.transport.host.bind(ann.transport);
    let claims = 0;
    ann.transport.host = (code, generation) =>
      new Promise((resolve, reject) => {
        claims++;
        rig.hub.after(claims === 1 ? 7000 : 0, () => open(code, generation).then(resolve, reject));
      });
    rig.host.session.leave();
    const done = await rig.runUntil(
      () => [ann, bo, cy].every((d) => !d.session.status.reforming && d.session.room.generation === 1),
      20000,
    );
    expect(done).toBe(true);
    await rig.run(500);
    // Both asked for the room's next address; only one could get it, and the other joined there.
    expect(claims).toBeGreaterThanOrEqual(1);
    together([ann, bo, cy], bo);
    expect(names(bo.session.room)).toEqual(['Ann', 'Bo', 'Cy']);
  }, 30000);

  it('takes the old host back as a guest when its page was only frozen', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    const code = rig.host.session.room.roomCode;
    rig.host.frozen = true;
    rig.host.transport.vanish();
    await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 16000);
    await rig.run(3000);
    together([ann, bo], ann);

    // The old host's phone is unlocked. It still believes it hosts the room, and still holds the
    // address in the share link.
    rig.host.frozen = false;
    rig.host.transport.wake();
    expect(rig.host.session.role).toBe('host');
    const done = await rig.runUntil(() => rig.host.session.role === 'guest', 12000);
    expect(done).toBe(true);
    await rig.run(1000);
    together([rig.host, ann, bo], ann);
    expect(rig.host.session.myPlayerId).toBe('p0');
    expect(names(ann.session.room)).toEqual(['Ann', 'Bo', 'Hosty']);
    expect(rig.host.closed).toBeNull();

    // One room, not two: the share link leads to Ann's.
    await rig.run(NET_ALIAS_WAIT);
    const late = await joinAs(rig, rig.hub.transport(), code, 'Cy', { storage: memoryStore(), alsoTry: [] });
    expect(hostOf(late.room)).toBe('Ann');
    expect(late.room.generation).toBe(1);
  }, 30000);

  it('takes a guest along that was in the middle of reconnecting when the host died', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    const id = bo.session.myPlayerId;
    bo.transport.deafen(); // Bo's connection went one-way dead...
    await rig.run(3000);
    rig.host.frozen = true; // ...and then the host died.
    rig.host.transport.vanish();
    const done = await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 15000);
    expect(done).toBe(true);
    await rig.run(500);
    together([ann, bo], ann);
    expect(bo.session.myPlayerId).toBe(id);
  }, 30000);
});

describe('a guest loses its own network for a while', () => {
  /** From now on every request of this device takes about a second, and is refused while it is `off`. */
  function slowNetwork(rig: Rig, d: Device): { off: boolean } {
    const net = { off: false };
    const { join: knock, host: open } = d.transport;
    const ask = <T>(request: () => Promise<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        rig.hub.after(1000, () => {
          if (net.off) reject(new TransportError('signaling', 'no network'));
          else request().then(resolve, reject);
        });
      });
    d.transport.join = (code, generation) => ask(() => knock(code, generation));
    d.transport.host = (code, generation) => ask(() => open(code, generation));
    return net;
  }

  it.each(['first in line', 'second in line'])('and comes back to the same room, however long it took (%s)', async (place) => {
    const astray: string[] = [];
    for (let ms = 10000; ms <= 20000; ms += 500) {
      const rig = await room();
      const first = await join(rig, 'One');
      const second = await join(rig, 'Two');
      const [ann, bo] = place === 'first in line' ? [first, second] : [second, first];
      const net = slowNetwork(rig, ann);
      ann.transport.deafen(); // what it had is dead...
      ann.transport.vanish();
      net.off = true; // ...and it gets nothing new
      await rig.run(ms);
      ann.transport.wake();
      net.off = false;
      await rig.run(12000);
      if (ann.session.role !== 'guest' || hostOf(ann.session.room) !== 'Hosty' || ann.closed) astray.push(`${ms} ms`);
      expect(rig.host.session.role).toBe('host');
      expect(bo.session.room.generation).toBe(0);
    }
    expect(astray).toEqual([]);
  }, 60000);
});

const NET_ALIAS_WAIT = 5000;

/** Runs the draft out (computer drivers pick at once, people when their 8 s are up). */
async function throughDraft(rig: Rig, host: Device): Promise<void> {
  await rig.runUntil(() => {
    const draft = host.session.room.cup?.draft;
    return !draft || draft.turn >= draft.order.length;
  }, 60000);
}

const points = (state: LobbyState): Record<string, number> =>
  Object.fromEntries(state.cup!.entrants.map((e) => [e.id, e.points]));

describe('the host leaves during a cup', () => {
  it('on the results of race 1: the cup goes on with the standings intact', async () => {
    const rig = await room({ cup: true });
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    rig.host.session.startRace();
    await rig.runUntil(() => [rig.host, ann, bo].every((d) => d.results !== null), 180000);
    await rig.run(200);
    const standings = points(bo.session.room);
    const upgrades = bo.session.room.cup!.entrants.map((e) => e.upgrades);
    expect(Object.values(standings).some((p) => p > 0)).toBe(true);
    const shown = bo.results;

    rig.host.session.leave();
    await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 5000);
    await rig.run(300);
    together([ann, bo], ann);
    for (const d of [ann, bo]) {
      expect(d.session.room.phase).toBe('results');
      expect(points(d.session.room)).toEqual(standings);
      expect(d.session.room.cup!.raceIndex).toBe(0);
    }
    // Nobody is shown the same results a second time.
    expect(bo.results).toBe(shown);
    // The old host keeps its place in the cup; a computer driver has its kart until it is back.
    expect(ann.session.room.players.find((p) => p.name === 'Hosty')).toMatchObject({ connected: false, host: false });

    ann.session.advance();
    await rig.run(200);
    expect(bo.session.room.phase).toBe('draft');
    await throughDraft(rig, ann);
    await rig.run(200);
    expect(bo.session.room.cup!.entrants.map((e) => e.upgrades.length)).toEqual(upgrades.map((u) => u.length + 1));
    ann.session.advance();
    await rig.runUntil(() => ann.setup?.raceId === 2 && bo.setup?.raceId === 2, 5000);
    expect(ann.setup!.trackId).toBe(ann.session.room.cup!.tracks[1]);
    await rig.runUntil(() => ann.results !== null && bo.results !== null, 180000);
    await rig.run(200);
    expect(bo.results).toEqual(ann.results);
    const after = points(bo.session.room);
    for (const id of Object.keys(standings)) expect(after[id]).toBeGreaterThanOrEqual(standings[id]!);
    expect(Object.values(after).reduce((a, b) => a + b, 0)).toBeGreaterThan(
      Object.values(standings).reduce((a, b) => a + b, 0),
    );
  }, 90000);

  it('in the draft: the pick under way gets a full clock on the new host', async () => {
    const rig = await room({ cup: true });
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    rig.host.session.startRace();
    await rig.runUntil(() => [rig.host, ann, bo].every((d) => d.results !== null), 180000);
    rig.host.session.advance();
    // Wait for a turn of Ann or Bo (the old host's own pick would be made for it once it is gone).
    const mine = [ann.session.myPlayerId, bo.session.myPlayerId];
    const turnOf = (state: LobbyState): string => state.cup!.draft!.order[state.cup!.draft!.turn] ?? '';
    const reached = await rig.runUntil(
      () => bo.session.room.phase === 'draft' && mine.includes(turnOf(bo.session.room)),
      30000,
    );
    expect(reached).toBe(true);
    await rig.run(5000); // 3 s left on this pick
    const before = bo.session.room.cup!.draft!;
    expect(mine).toContain(before.order[before.turn]);

    rig.host.session.leave();
    await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 5000);
    await rig.run(300);
    together([ann, bo], ann);
    for (const d of [ann, bo]) {
      const draft = d.session.room.cup!.draft!;
      expect(d.session.room.phase).toBe('draft');
      expect(draft.turn).toBe(before.turn);
      expect(draft.cards).toEqual(before.cards);
      const left = draft.deadline - d.session.hostNow();
      expect(left).toBeGreaterThan(6500);
      expect(left).toBeLessThanOrEqual(8000);
    }
    // The picker still picks, and the draft runs to its end under the new host.
    const picker = [ann, bo].find((d) => d.session.myPlayerId === before.order[before.turn])!;
    picker.session.pickUpgrade(before.cards.findIndex((c) => c.takenBy === null));
    await rig.run(300);
    expect(ann.session.room.cup!.draft!.turn).toBeGreaterThan(before.turn);
    await throughDraft(rig, ann);
    ann.session.advance();
    await rig.runUntil(() => ann.setup?.raceId === 2 && bo.setup?.raceId === 2, 5000);
  }, 90000);

  it('in the middle of race 2: everyone is back in the lobby within 15 s, and the cup keeps race 1', async () => {
    const rig = await room({ cup: true });
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    rig.host.session.startRace();
    await rig.runUntil(() => [rig.host, ann, bo].every((d) => d.results !== null), 180000);
    rig.host.session.advance();
    await throughDraft(rig, rig.host);
    rig.host.session.advance();
    await rig.runUntil(() => [rig.host, ann, bo].every((d) => d.setup?.raceId === 2 && d.goAt !== 0), 10000);
    await rig.run(4000);
    const standings = points(bo.session.room);
    const upgrades = bo.session.room.cup!.entrants.map((e) => e.upgrades);
    expect(bo.session.room.phase).toBe('racing');

    rig.host.frozen = true; // the host's tab is closed without a goodbye
    rig.host.transport.vanish();
    const t0 = rig.hub.now();
    const done = await rig.runUntil(
      () => ann.session.role === 'host' && [ann, bo].every((d) => d.session.room.phase === 'lobby' && hostOf(d.session.room) === 'Ann'),
      17000,
    );
    expect(done).toBe(true);
    expect(rig.hub.now() - t0).toBeLessThan(15500);
    await rig.run(300);
    together([ann, bo], ann);
    for (const d of [ann, bo]) {
      expect(points(d.session.room)).toEqual(standings);
      expect(d.session.room.cup).toMatchObject({ raceIndex: 1, finished: false, draft: null });
      expect(d.session.room.cup!.entrants.map((e) => e.upgrades)).toEqual(upgrades);
    }

    // Start runs the interrupted race again, as race 2 of the cup.
    ann.session.startRace();
    await rig.runUntil(() => ann.setup?.raceId === 3 && bo.setup?.raceId === 3, 5000);
    expect(ann.setup!.trackId).toBe(ann.session.room.cup!.tracks[1]);
    expect(ann.setup!.karts.find((k) => k.entrant === bo.session.myPlayerId)!.upgrades).toEqual(
      bo.session.room.cup!.entrants.find((e) => e.id === bo.session.myPlayerId)!.upgrades,
    );
    await rig.runUntil(() => ann.results !== null && bo.results !== null, 180000);
    await rig.run(200);
    expect(bo.results).toEqual(ann.results);
    expect(bo.session.room.phase).toBe('results');
    expect(bo.session.room.cup!.raceIndex).toBe(1);
  }, 90000);

  it('in the middle of a single race: back to the lobby, ready for another', async () => {
    const rig = await room();
    const ann = await join(rig, 'Ann');
    const bo = await join(rig, 'Bo');
    rig.host.session.startRace();
    await rig.runUntil(() => [rig.host, ann, bo].every((d) => d.goAt !== 0), 10000);
    await rig.run(3000);
    rig.host.session.leave();
    await rig.runUntil(() => ann.session.role === 'host' && hostOf(bo.session.room) === 'Ann', 5000);
    await rig.run(300);
    together([ann, bo], ann);
    expect(bo.session.room).toMatchObject({ phase: 'lobby', cup: null });
    expect(names(bo.session.room)).toEqual(['Ann', 'Bo']);
    ann.session.startRace();
    await rig.runUntil(() => ann.results !== null && bo.results !== null && ann.setup!.raceId === 2, 180000);
    expect(bo.results).toEqual(ann.results);
  }, 90000);
});

describe('seats after a handover', () => {
  it('go back to whoever holds the token, and to nobody else', async () => {
    const rig = await room({ cup: true });
    const annStore = memoryStore();
    const ann = await join(rig, 'Ann');
    const bo = await rig.addGuest('Bo', { store: annStore, session: { takeOver } });
    const boId = bo.session.myPlayerId;
    // A cup is running (seats wait for their players), and Bo's phone dies during it.
    rig.host.session.startRace();
    await rig.runUntil(() => rig.host.results !== null, 180000);
    bo.frozen = true;
    bo.transport.vanish();
    rig.host.session.leave();
    await rig.runUntil(() => ann.session.role === 'host', 5000);
    await rig.run(17000);
    expect(ann.session.room.players.find((p) => p.id === boId)).toMatchObject({ connected: false });

    // A stranger who has read Bo's player id off the room state asks for his seat.
    const stranger = rig.hub.transport();
    const thief = await joinAs(rig, stranger, ann.session.room.roomCode, 'Mallory', { seat: boId, storage: memoryStore() });
    expect(thief.myPlayerId).not.toBe(boId);
    expect(ann.session.room.players.find((p) => p.id === boId)).toMatchObject({ name: 'Bo', connected: false });

    // Bo, with his token, gets it back.
    const back = await joinAs(rig, rig.hub.transport(), ann.session.room.roomCode, 'Bo', { storage: annStore });
    expect(back.myPlayerId).toBe(boId);
    await rig.run(100);
    expect(ann.session.room.players.find((p) => p.id === boId)).toMatchObject({ connected: true });
  }, 60000);
});

async function joinAs(
  rig: Rig,
  device: MemoryDevice,
  code: string,
  name: string,
  options: SessionOptions & { seat?: string },
) {
  let session: Awaited<ReturnType<typeof createGuestSession>> | null = null;
  let failure: unknown = null;
  createGuestSession(device, code, { name, pilot: 'nova' }, {
    now: rig.hub.now,
    timer: (fn, ms) => rig.hub.after(ms, fn),
    ...options,
  } as SessionOptions).then(
    (s) => (session = s),
    (e) => (failure = e),
  );
  await rig.runUntil(() => session !== null || failure !== null, 8000);
  if (!session) throw failure ?? new Error(`${name} could not join`);
  return session as Awaited<ReturnType<typeof createGuestSession>>;
}

export type { HostPort, Transport };
