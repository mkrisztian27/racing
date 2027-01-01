/** What a friend does in the very moment the host leaves must not be lost. */
import { describe, expect, it } from 'vitest';
import type { LobbyState, NetSession } from '@/core/net';
import { createRoomAuthority, handoverState } from '@/game/room';
import type { TakeOver } from '@/net';
import { createRig, memoryStore, type Rig } from './helpers/net';

const ROOM = { laps: 1, cpuCount: 1 };

const takeOver: TakeOver = (room, me, now) =>
  createRoomAuthority(room.roomCode, room.settings, {
    ...ROOM,
    resume: handoverState(room, me)!,
    raceId: room.races ?? 0,
    now,
  });

async function room(latencyMs: number): Promise<Rig> {
  let made: Rig | null = null;
  made = await createRig({
    latencyMs,
    authority: createRoomAuthority('TESTS', {}, ROOM),
    hostSession: { takeOver, timer: (fn, ms) => made!.hub.after(ms, fn), storage: memoryStore() },
  });
  return made;
}

const hostOf = (state: LobbyState): string => state.players.find((p) => p.host)?.name ?? '(nobody)';
const names = (state: LobbyState): string[] => state.players.map((p) => p.name).sort();

describe('in the moment the host leaves', () => {
  it('a friend who has just tapped Join finds the room under its next host', async () => {
    const astray: string[] = [];
    for (const ms of [20, 80, 120, 200, 280, 360]) {
      const rig = await room(100);
      const ann = await rig.addGuest('Ann', { session: { takeOver } });
      let cy: NetSession | null = null;
      let error: Error | null = null;
      rig.tryJoin('Cy').result.then(
        (s) => (cy = s),
        (e: Error) => (error = e),
      );
      await rig.run(ms);
      rig.host.session.leave();
      await rig.runUntil(() => cy !== null || error !== null, 20000);
      await rig.run(500);
      const found = cy as NetSession | null;
      if (!found) astray.push(`${ms} ms: ${(error as Error | null)?.message ?? 'still waiting'}`);
      else if (names(ann.session.room).join() !== 'Ann,Cy')
        astray.push(`${ms} ms: ${names(ann.session.room).join()}`);
    }
    expect(astray).toEqual([]);
  }, 60000);

  it('a new name and pilot of a guest reach everyone, although there was no host to tell', async () => {
    const rig = await room(20);
    const ann = await rig.addGuest('Ann', { session: { takeOver } });
    const bo = await rig.addGuest('Bo', { session: { takeOver } });
    rig.host.session.leave();
    // In the middle of looking for the next host: the knock under way carries the old name.
    expect(await rig.runUntil(() => bo.session.status.reforming === true, 3000)).toBe(true);
    bo.session.setProfile({ name: 'Zed', pilot: 'rook' });
    expect(await rig.runUntil(() => bo.session.status.state === 'online', 8000)).toBe(true);
    await rig.run(500);
    for (const d of [ann, bo]) {
      expect(names(d.session.room)).toEqual(['Ann', 'Zed']);
      expect(d.session.room.players.find((p) => p.name === 'Zed')?.pilot).toBe('rook');
    }
  }, 60000);

  it('a new name and pilot of the next host reach everyone too', async () => {
    const rig = await room(20);
    const ann = await rig.addGuest('Ann', { session: { takeOver } });
    const bo = await rig.addGuest('Bo', { session: { takeOver } });
    const handlers = ann.session.handlers;
    ann.session.handlers = {
      ...handlers,
      status: (status) => {
        handlers.status?.(status);
        if (status.reforming) ann.session.setProfile({ name: 'Zed', pilot: 'rook' });
      },
    };
    rig.host.session.leave();
    expect(await rig.runUntil(() => hostOf(bo.session.room) === 'Zed', 8000)).toBe(true);
    await rig.run(500);
    expect(ann.session.role).toBe('host');
    for (const d of [ann, bo]) {
      expect(names(d.session.room)).toEqual(['Bo', 'Zed']);
      expect(d.session.room.players.find((p) => p.host)?.pilot).toBe('rook');
    }
  }, 60000);
});

it('a friend who reloads during a race and comes back under another name is called that', async () => {
  const rig = await room(20);
  const store = memoryStore();
  const ann = await rig.addGuest('Ann', { store, session: { takeOver } });
  rig.host.session.startRace();
  await rig.runUntil(() => rig.host.world !== null && rig.host.world.time > 1, 8000);
  const seat = ann.session.myPlayerId;
  ann.transport.vanish();
  ann.frozen = true;
  // The host gives the kart to a computer driver and keeps the seat.
  const gone = (): boolean => rig.host.session.room.players.some((p) => p.id === seat && !p.connected);
  expect(await rig.runUntil(gone, 20000)).toBe(true);
  const back = await rig.addGuest('Annabel', { pilot: 'rook', store, session: { takeOver } });
  await rig.run(300);
  expect(back.session.myPlayerId).toBe(seat);
  expect(rig.host.session.room.players.find((p) => p.id === seat)).toMatchObject({
    name: 'Annabel',
    pilot: 'rook',
  });
  expect(names(back.session.room)).toEqual(['Annabel', 'Hosty']);
}, 60000);
