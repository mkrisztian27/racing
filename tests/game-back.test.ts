/**
 * The browser's Back (a phone's edge swipe, the Back key) while the player is in a room or a
 * race: it must never throw them out.
 */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { rig, runUntil, screen, settle, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('Back while playing', () => {
  it('is guarded from the tap that starts a solo race until the player is home again', async () => {
    const guard: boolean[] = [];
    const made = rig('?skipintro=1', { backGuard: (on) => void guard.push(on) });
    expect(guard).toEqual([]);
    made.app.actions.openSolo();
    made.app.actions.startRace();
    await settle();
    expect(guard).toEqual([true]);
    runUntil(made.app, () => screen(made.app) === 'race', 600);
    // Back opens the race menu; Back again closes it. The race is still there.
    made.app.back();
    expect(made.app.store.get().overlay).toBe('pause');
    made.app.back();
    expect(made.app.store.get().overlay).toBe('none');
    expect(screen(made.app)).toBe('race');
    made.app.back();
    made.app.actions.quitRace();
    made.app.actions.goHome();
    expect(screen(made.app)).toBe('home');
    expect(guard).toEqual([true, false]);
  });

  it('keeps a host and a guest in their room, from the first tap on', async () => {
    const net = netRig();
    const hostGuard: boolean[] = [];
    const host = net.device('?skipintro=1&laps=1&cpu=0', undefined, {
      backGuard: (on) => void hostGuard.push(on),
    });
    host.app.actions.createRoom();
    // Inside the tap itself: browsers ignore a history entry that no tap stands behind.
    expect(hostGuard).toEqual([true]);
    await net.runUntil(() => screen(host.app) === 'lobby', 3000);
    const code = host.app.store.get().room!.roomCode;

    const guestGuard: boolean[] = [];
    const guest = net.device('?skipintro=1', undefined, { backGuard: (on) => void guestGuard.push(on) });
    guest.app.actions.joinRoom(code);
    expect(guestGuard).toEqual([true]);
    await net.runUntil(() => screen(guest.app) === 'lobby', 3000);

    host.app.back();
    guest.app.back();
    await net.run(500);
    expect(screen(host.app)).toBe('lobby');
    expect(screen(guest.app)).toBe('lobby');
    expect(host.app.store.get().room!.players.length).toBe(2);
    expect(host.app.store.get().toast).toMatch(/still in the race room/i);

    // A card that is open is what Back closes.
    host.app.actions.setOverlay('settings');
    host.app.back();
    expect(host.app.store.get().overlay).toBe('none');

    host.app.actions.startRace();
    await net.runUntil(() => screen(guest.app) === 'race' && screen(host.app) === 'race', 20_000);
    guest.app.back();
    host.app.back();
    await net.run(500);
    expect(screen(guest.app)).toBe('race');
    expect(screen(host.app)).toBe('race');
    expect(host.app.store.get().overlay).toBe('pause');
    expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);

    guest.app.actions.leaveRoom();
    expect(guestGuard).toEqual([true, false]);
    expect(hostGuard).toEqual([true]);
  });
});

describe('the address of a page in a room', () => {
  it('names the room again when a host who was away comes back as a guest', async () => {
    const net = netRig();
    const address: (string | null)[] = [];
    const host = net.device('?skipintro=1&laps=1&cpu=0', undefined, {
      setAddressRoom: (code) => void address.push(code),
    });
    host.app.actions.createRoom();
    await net.runUntil(() => screen(host.app) === 'lobby', 3000);
    const code = host.app.store.get().room!.roomCode;
    const ann = await net.join(code);
    const bo = await net.join(code);
    expect(host.app.store.get()).toMatchObject({ mode: 'host', joinCode: code });

    // The host's device drops off the network; the others carry the room on under Ann.
    host.transport.vanish();
    await net.runUntil(() => ann.app.store.get().mode === 'host', 30_000);
    await net.run(5000);
    host.transport.wake();
    await net.runUntil(() => host.app.store.get().mode === 'guest', 60_000);
    await net.run(1000);
    expect(host.app.store.get()).toMatchObject({ screen: 'lobby', mode: 'guest', joinCode: code });
    // Everyone had gone, as far as it could see: the address was clean for a while.
    expect(address).toEqual([code, null, code]);
    expect(bo.app.store.get().room!.players.length).toBe(3);
  });
});
