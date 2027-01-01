/**
 * Whole apps on the in-memory network: getting back into a race that is under way.
 */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('a player whose page was reloaded in the middle of a race', () => {
  it('is back in the race with their own kart, and sees the results', async () => {
    const net = netRig();
    const { host, code } = await net.host('?skipintro=1&laps=2&cpu=1&autopilot=1');
    const ann = await net.join(code, '?skipintro=1&autopilot=1');
    const bo = await net.join(code, '?skipintro=1&autopilot=1');
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 4, 30_000);
    expect(screen(ann.app)).toBe('race');
    const me = ann.app.store.get().myPlayerId;
    const kart = ann.app.race()!.myKart;
    expect(kart).toBeGreaterThanOrEqual(0);

    // The page is reloaded: the old one says goodbye, a new one opens the same link.
    ann.app.actions.leaveRoom();
    ann.gone = true;
    await net.run(1500);
    expect(host.app.race()!.karts[kart]!.control).toBe('ai');
    const before = host.app.race()!.karts[kart]!.progress;

    const again = await net.join(code, '?skipintro=1&autopilot=1', ann.store);
    expect(again.app.store.get().myPlayerId).toBe(me);
    await net.runUntil(() => screen(again.app) === 'race', 5000);
    expect(screen(again.app)).toBe('race');
    expect(again.app.race()!.myKart).toBe(kart);
    // The device has its kart back, from where the host's computer driver had taken it.
    await net.runUntil(() => again.app.race()!.karts[kart]!.control !== 'remote', 5000);
    expect(again.app.race()!.karts[kart]!.control).not.toBe('remote');
    await net.run(1000);
    expect(host.app.race()!.karts[kart]!.control).toBe('remote');
    expect(again.app.race()!.karts[kart]!.progress).toBeGreaterThan(before);
    expect(Math.abs(host.app.race()!.karts[kart]!.progress - again.app.race()!.karts[kart]!.progress)).toBeLessThan(8);

    await net.runUntil(() => screen(host.app) === 'results', 240_000);
    await net.run(500);
    for (const d of [host, bo, again]) expect(screen(d.app)).toBe('results');
    expect(again.app.store.get().results!.results).toEqual(host.app.store.get().results!.results);
    expect(again.app.store.get().results!.me).toBe(me);
  });

  it('someone new who arrives during a race waits in the lobby and is in the next one', async () => {
    const net = netRig();
    const { host, code } = await net.host('?skipintro=1&laps=1&cpu=0&autopilot=1');
    const ann = await net.join(code, '?skipintro=1&autopilot=1');
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 2, 30_000);
    const late = await net.join(code, '?skipintro=1&autopilot=1');
    await net.run(500);
    expect(screen(late.app)).toBe('lobby');
    expect(late.app.race()).toBeNull();
    await net.runUntil(() => screen(host.app) === 'results', 240_000);
    host.app.actions.advance();
    await net.runUntil(() => screen(late.app) === 'lobby' && screen(host.app) === 'lobby', 3000);
    host.app.actions.startRace();
    await net.runUntil(() => (late.app.race()?.time ?? -9) > 1, 30_000);
    expect(late.app.race()!.myKart).toBeGreaterThanOrEqual(0);
    expect(host.app.race()!.karts.filter((k) => k.control === 'remote').length).toBe(2);
  });
});
