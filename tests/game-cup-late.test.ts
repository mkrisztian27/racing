/** Whole apps on the in-memory network: a friend who opens the link during a Nebula Cup. */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('app: joining during a cup', () => {
  it('waits in the lobby for the race that is on, picks in the draft and drives the next race', async () => {
    const net = netRig();
    const { host, code } = await net.host('?skipintro=1&laps=1&cpu=2&autopilot=1');
    const ann = await net.join(code, '?skipintro=1&autopilot=1');
    host.app.actions.setRaceSettings({ mode: 'cup' });
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 2, 30_000);

    const late = await net.join(code, '?skipintro=1&autopilot=1');
    const me = late.app.store.get().myPlayerId!;
    await net.run(500);
    expect(screen(late.app)).toBe('lobby');
    expect(late.app.race()).toBeNull();
    expect(host.app.store.get().room!.cup!.entrants.map((e) => e.id)).not.toContain(me);

    await net.runUntil(() => screen(host.app) === 'results', 240_000);
    await net.run(300);
    expect(screen(late.app)).toBe('lobby');
    host.app.actions.advance();
    await net.runUntil(() => screen(late.app) === 'draft', 3000);
    // In the cup from here, in place of a computer driver: four racers, nobody twice.
    const cup = late.app.store.get().room!.cup!;
    expect(cup.entrants).toHaveLength(4);
    expect(cup.entrants.filter((e) => e.human).map((e) => e.id)).toContain(me);
    expect(cup.entrants.filter((e) => !e.human)).toHaveLength(1);
    expect(cup.draft!.order).toContain(me);

    // Everyone picks (or the clock does it for them), then the host goes on.
    await net.runUntil(() => {
      const draft = host.app.store.get().room?.cup?.draft;
      return !draft || draft.turn >= draft.order.length;
    }, 40_000);
    host.app.actions.advance();
    await net.runUntil(() => (late.app.race()?.time ?? -9) > 1, 30_000);
    expect(late.app.race()!.myKart).toBeGreaterThanOrEqual(0);
    expect(late.app.race()!.karts).toHaveLength(4);
    expect(host.app.race()!.karts.filter((k) => k.control === 'remote').length).toBe(2);

    await net.runUntil(() => screen(host.app) === 'results', 240_000);
    await net.run(500);
    expect(screen(late.app)).toBe('results');
    const results = late.app.store.get().results!;
    expect(results.me).toBe(me);
    expect(results.cup!.entrants).toHaveLength(4);
    expect(new Set(results.cup!.entrants.map((e) => e.id)).size).toBe(4);
  }, 120_000);
});
