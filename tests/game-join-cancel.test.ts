/** Whole apps on the in-memory network: what can happen while a join is still under way. */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, useFakeClock } from '@/game/testing/rig';

useFakeClock();

describe('cancelling a join', () => {
  // How long after the tap on Join the Cancel comes: before the connection, and while it waits for its welcome.
  for (const cancelAfter of [50, 200, 400, 500]) {
    it(`mid-race: Join, Cancel after ${cancelAfter} ms and Join again gives the player their own seat back`, async () => {
      const net = netRig();
      const { host, code } = await net.host('?skipintro=1&laps=2&cpu=1&autopilot=1');
      const ann = await net.join(code, '?skipintro=1&autopilot=1');
      host.app.actions.startRace();
      await net.runUntil(() => (ann.app.race()?.time ?? -9) > 2, 30_000);
      const me = ann.app.store.get().myPlayerId;
      const kart = ann.app.race()!.myKart;
      ann.app.actions.leaveRoom();
      ann.gone = true;
      await net.run(1000);

      net.hub.setConditions({ latencyMs: 200 });
      const again = net.device('?skipintro=1&autopilot=1', ann.store);
      again.app.actions.joinRoom(code);
      await net.run(cancelAfter);
      const early = again.app.store.get().mode === null;
      again.app.actions.leaveRoom();
      expect(screen(again.app)).toBe('home');
      await net.run(100);
      again.app.actions.joinRoom(code);
      await net.runUntil(() => screen(again.app) === 'race', 8000);

      expect(early).toBe(true);
      expect(again.app.store.get().myPlayerId).toBe(me);
      expect(again.app.race()!.myKart).toBe(kart);
      await net.run(3000);
      expect(host.app.store.get().room!.players).toHaveLength(2);
      expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
      expect(host.app.race()!.karts[kart]!.control).toBe('remote');
    });
  }

  it('a cancelled attempt at a room that is not there stops knocking', async () => {
    const net = netRig();
    const ann = net.device('?skipintro=1');
    let knocks = 0;
    const join = ann.transport.join.bind(ann.transport);
    ann.transport.join = (code, generation) => {
      knocks++;
      return join(code, generation);
    };
    ann.app.actions.joinRoom('ABCDE');
    await net.run(3000);
    ann.app.actions.leaveRoom();
    const before = knocks;
    expect(before).toBeGreaterThan(0);
    await net.run(10_000);
    expect(knocks).toBe(before);
    expect(screen(ann.app)).toBe('home');
    expect(ann.app.store.get().toast).toBeNull();
  });
});

describe('a page that is hidden while it joins', () => {
  it('asks for background ticks from the start, and no more once the join has come to nothing', async () => {
    const net = netRig();
    const ann = net.device('?skipintro=1');
    expect(ann.app.backgroundTickMs()).toBe(0);
    ann.app.actions.joinRoom('ABCDE');
    expect(ann.app.backgroundTickMs()).toBe(250);
    // (it waits two minutes for a host who may be away in the chat app)
    await net.runUntil(() => ann.app.store.get().net.state === 'failed', 150_000);
    expect(ann.app.store.get().net.state).toBe('failed');
    expect(ann.app.backgroundTickMs()).toBe(0);

    const { code } = await net.host();
    const bo = net.device('?skipintro=1');
    bo.app.actions.joinRoom(code);
    expect(bo.app.backgroundTickMs()).toBe(250);
    await net.runUntil(() => bo.app.store.get().mode === 'guest', 5000);
    expect(bo.app.backgroundTickMs()).toBe(250);
  });
});
