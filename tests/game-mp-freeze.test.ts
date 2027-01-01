/**
 * Whole apps on the in-memory network: devices that stand still for a while (a track that takes
 * long to load, a locked phone, a call) and connections that break without a word.
 */
import { describe, expect, it } from 'vitest';
import { netRig, type NetDevice, type NetRig } from '@/game/testing/netrig';
import { screen, useFakeClock } from '@/game/testing/rig';

useFakeClock();

const AUTO = '?skipintro=1&autopilot=1';

async function room(laps = 2, cpu = 1): Promise<{ net: NetRig; host: NetDevice; ann: NetDevice; bo: NetDevice; code: string }> {
  const net = netRig();
  const { host, code } = await net.host(`${AUTO}&laps=${laps}&cpu=${cpu}`);
  const ann = await net.join(code, AUTO);
  const bo = await net.join(code, AUTO);
  return { net, host, ann, bo, code };
}

const progress = (d: NetDevice, kart: number): number => d.app.race()?.karts[kart]?.progress ?? -1;
const control = (d: NetDevice, kart: number): string => d.app.race()?.karts[kart]?.control ?? 'none';

/** Runs for `ms` and returns the largest step backwards each watcher saw the kart make, in metres. */
async function watch(net: NetRig, watchers: NetDevice[], kart: number, ms: number): Promise<number> {
  let worst = 0;
  const last = watchers.map((d) => progress(d, kart));
  for (let t = 0; t < ms; t += 100) {
    await net.run(100);
    watchers.forEach((d, i) => {
      const p = progress(d, kart);
      if (p < 0) return;
      worst = Math.max(worst, last[i]! - p);
      last[i] = p;
    });
  }
  return worst;
}

describe('a host whose track takes long to load', () => {
  for (const block of [7000, 12000]) {
    it(`keeps its guests when the load blocks the device for ${block / 1000} s`, async () => {
      const { net, host, ann, bo } = await room(1, 0);
      host.loadBlockMs = block;
      host.app.actions.startRace();
      await net.run(block - 200);
      for (const d of [ann, bo]) {
        expect(d.app.store.get().mode).toBe('guest');
        expect(['loading', 'race']).toContain(screen(d.app));
      }
      // The guests loaded long ago and said so while the host could not listen: the host hears
      // them out before it decides who is ready, and nobody's kart goes to a computer driver.
      await net.runUntil(() => host.app.store.get().room!.phase === 'racing', 3000);
      expect(host.app.store.get().room!.phase).toBe('racing');
      expect(host.app.race()!.karts.filter((k) => k.control === 'remote').length).toBe(2);
      await net.runUntil(() => [host, ann, bo].every((d) => (d.app.race()?.time ?? -9) > 2), 30_000);
      const race = host.app.race()!;
      expect(race.karts.filter((k) => k.control === 'remote').length).toBe(2);
      expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
      await net.runUntil(() => [host, ann, bo].every((d) => screen(d.app) === 'results'), 240_000);
      for (const d of [ann, bo]) {
        expect(screen(d.app)).toBe('results');
        expect(d.app.store.get().results!.results).toEqual(host.app.store.get().results!.results);
      }
    });
  }
});

describe('a guest whose track takes long to load', () => {
  it('is waited for when the load blocks its device for 6 s', async () => {
    const { net, host, ann, bo } = await room(1, 0);
    ann.loadBlockMs = 6000;
    host.app.actions.startRace();
    await net.run(5500);
    // Nobody has been dropped, and the race has not begun without her.
    expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
    expect(screen(host.app)).toBe('loading');
    await net.runUntil(() => [host, ann, bo].every((d) => (d.app.race()?.time ?? -9) > 2), 30_000);
    const kart = ann.app.race()!.myKart;
    expect(control(host, kart)).toBe('remote');
    expect(control(ann, kart)).not.toBe('remote');
    expect(Math.abs(progress(host, kart) - progress(ann, kart))).toBeLessThan(8);
  });

  it('starts without a device that takes 40 s: a computer driver has the kart until it is there, and nothing jumps back', async () => {
    const { net, host, ann, bo } = await room(3, 0);
    ann.loadBlockMs = 40_000;
    host.app.actions.startRace();
    await net.runUntil(() => (host.app.race()?.time ?? -9) > 0.5, 20_000);
    const kart = host.app.race()!.karts.find((k) => k.entrant === ann.app.store.get().myPlayerId)!.id;
    expect(control(host, kart)).toBe('ai');
    // From here until well after she is back, the others never see her kart go backwards.
    const back = await watch(net, [host, bo], kart, 36_000);
    expect(back).toBeLessThan(3);
    expect(screen(ann.app)).toBe('race');
    expect(control(ann, kart)).not.toBe('remote');
    expect(control(host, kart)).toBe('remote');
    expect(progress(host, kart)).toBeGreaterThan(150);
    expect(Math.abs(progress(host, kart) - progress(ann, kart))).toBeLessThan(8);
    expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
  });
});

describe('a guest whose phone stands still in the middle of a race', () => {
  it('for 10 s: takes the kart back from where the host drove it, not from where it froze', async () => {
    const { net, host, ann, bo } = await room(3, 0);
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 4, 30_000);
    const kart = ann.app.race()!.myKart;
    const me = ann.app.store.get().myPlayerId;
    ann.frozen = true;
    await net.run(6000);
    expect(control(host, kart)).toBe('ai');
    // Ten seconds after it froze the phone is back. Nobody ever sees the kart go backwards.
    net.hub.after(4000, () => (ann.frozen = false));
    expect(await watch(net, [host, bo], kart, 9000)).toBeLessThan(3);
    expect(ann.app.store.get().myPlayerId).toBe(me);
    expect(screen(ann.app)).toBe('race');
    expect(control(host, kart)).toBe('remote');
    expect(control(ann, kart)).not.toBe('remote');
    expect(Math.abs(progress(host, kart) - progress(ann, kart))).toBeLessThan(8);
    expect(host.app.store.get().room!.players.find((p) => p.id === me)!.connected).toBe(true);
  });

  it('for 3 s: nobody notices more than a pause', async () => {
    const { net, host, ann } = await room(3, 0);
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 4, 30_000);
    const kart = ann.app.race()!.myKart;
    ann.frozen = true;
    await net.run(3000);
    ann.frozen = false;
    await net.run(2000);
    expect(control(host, kart)).toBe('remote');
    expect(ann.app.store.get().net.state).toBe('online');
    expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
    expect(Math.abs(progress(host, kart) - progress(ann, kart))).toBeLessThan(8);
  });
});

describe('a host whose phone stands still in the middle of a race', () => {
  it('for 8 s: the guests wait and the race goes on with everyone in it', async () => {
    const { net, host, ann, bo } = await room(3, 1);
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 4, 30_000);
    host.frozen = true;
    await net.run(5000);
    for (const d of [ann, bo]) {
      expect(screen(d.app)).toBe('race');
      expect(d.app.store.get().net.state).toBe('reconnecting');
    }
    await net.run(3000);
    host.frozen = false;
    await net.run(4000);
    for (const d of [host, ann, bo]) {
      expect(screen(d.app)).toBe('race');
      expect(d.app.store.get().net.state).toBe('online');
      expect(d.app.store.get().room!.generation).toBe(0);
    }
    expect(host.app.store.get().mode).toBe('host');
    expect(host.app.store.get().room!.players.every((p) => p.connected)).toBe(true);
    const race = host.app.race()!;
    expect(race.karts.filter((k) => k.control === 'remote').length).toBe(2);
    for (const d of [ann, bo]) {
      const kart = d.app.race()!.myKart;
      expect(control(d, kart)).not.toBe('remote');
      expect(Math.abs(progress(host, kart) - progress(d, kart))).toBeLessThan(8);
    }
  });
});

describe('a connection that is slow to come back', () => {
  it('gets the time it needs: a reconnect of 3 s per hop still ends back in the race', async () => {
    const { net, host, ann } = await room(3, 0);
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 4, 30_000);
    const kart = ann.app.race()!.myKart;
    const me = ann.app.store.get().myPlayerId;
    // Her connection dies without a word, and the network is slow from here on.
    ann.transport.deafen();
    net.hub.setConditions({ latencyMs: 1500 });
    await net.run(14_000);
    net.hub.setConditions({ latencyMs: 20 });
    await net.run(4000);
    expect(screen(ann.app)).toBe('race');
    expect(ann.app.store.get().myPlayerId).toBe(me);
    expect(ann.app.store.get().net.state).toBe('online');
    expect(control(host, kart)).toBe('remote');
  });

  it('never makes the room unreachable for the player: the join card with the code, not a bare home screen', async () => {
    const net = netRig();
    const { host, code } = await net.host(`${AUTO}&laps=3&cpu=0`);
    const ann = await net.join(code, AUTO);
    host.app.actions.startRace();
    await net.runUntil(() => (ann.app.race()?.time ?? -9) > 2, 30_000);
    // The host is gone without a goodbye, and there is nobody else: nobody to carry the room on
    // but her, and her own network is down too.
    host.frozen = true;
    host.transport.vanish();
    ann.transport.vanish();
    await net.run(60_000);
    const state = ann.app.store.get();
    expect(state.screen).toBe('join');
    expect(state.joinCode).toBe(code);
    expect(state.net.state).toBe('failed');
  });
});
