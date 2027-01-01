/** Whole apps on the in-memory network: a player whose connection is down when a cup race begins. */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('away at the start of a cup race', () => {
  it('a player who comes back during the race is a person in it: the others wait for them', async () => {
    const net = netRig();
    const { host, code } = await net.host('?skipintro=1&laps=1&cpu=1&autopilot=1');
    const ann = await net.join(code, '?skipintro=1&autopilot=1');
    const bo = await net.join(code, '?skipintro=1&autopilot=1');
    const annId = ann.app.store.get().myPlayerId!;
    const boId = bo.app.store.get().myPlayerId!;
    host.app.actions.setRaceSettings({ mode: 'cup' });
    host.app.actions.startRace();
    await net.runUntil(() => screen(host.app) === 'results', 240_000);

    // Ann's page goes away between the races; Bo leaves for good.
    ann.app.actions.leaveRoom();
    ann.gone = true;
    bo.app.actions.leaveRoom();
    bo.gone = true;
    await net.run(1000);
    host.app.actions.advance();
    await net.runUntil(() => {
      const draft = host.app.store.get().room?.cup?.draft;
      return !!draft && draft.turn >= draft.order.length;
    }, 40_000);
    host.app.actions.advance();
    await net.runUntil(() => (host.app.race()?.time ?? -9) > 3, 30_000);

    const again = await net.join(code, '?skipintro=1&autopilot=1', ann.store);
    expect(again.app.store.get().myPlayerId).toBe(annId);
    await net.run(1500);
    // Counted as people on both devices: everybody here, and nobody who is not.
    expect(host.hud()!.standings.filter((r) => r.human)).toHaveLength(2);
    expect(again.hud()!.standings.filter((r) => r.human)).toHaveLength(2);

    await net.runUntil(() => screen(host.app) === 'results', 240_000);
    await net.run(500);
    const rows = host.app.store.get().results!.results;
    expect(rows.find((r) => r.entrant === annId)).toMatchObject({ human: true, finished: true });
    expect(rows.find((r) => r.entrant === boId)).toMatchObject({ human: false });
    expect(screen(again.app)).toBe('results');
    expect(again.app.store.get().results!.results).toEqual(rows);
  }, 60_000);
});
