/**
 * A poor connection between friends: 150 ms each way, 60 ms of jitter and one in twenty snapshots
 * lost. The race must still be playable and everyone must agree on how it went.
 */
import { describe, expect, it } from 'vitest';
import { createRig, dist, Spread, watchUpsets, type Device } from './helpers/net';

const finished = (devices: Device[]): boolean => devices.every((d) => d.results !== null);

describe('a race on a poor connection (150 ms each way, 60 ms jitter, 5% loss)', () => {
  it('starts together, keeps everyone in, shows the others close to where they are, and ends with the same results', async () => {
    const rig = await createRig({ cpuCount: 3, laps: 2, latencyMs: 150, jitterMs: 60, fastLoss: 0.05, goDelayMs: 1200 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    await rig.runUntil(() => rig.devices.every((d) => d.goAt !== 0), 5000);
    // One GO for everyone, in the host's clock; every device's own estimate of that clock is close.
    for (const d of rig.devices) expect(d.goAt).toBe(rig.host.goAt);
    for (const d of [ann, bo]) expect(Math.abs(d.session.hostNow() - rig.host.session.hostNow())).toBeLessThan(75);
    await rig.run(2500);

    const owner = (kart: number): Device => (kart === ann.myKart ? ann : kart === bo.myKart ? bo : rig.host);
    const upsets = watchUpsets(rig.devices, owner);
    const driving = new Spread();
    const all = new Spread();
    let worstClock = 0;
    while (!finished(rig.devices) && rig.hub.now() < 200_000) {
      await rig.run(1000 / 60);
      if (!rig.devices.every((d) => d.world && d.world.time > 1 && d.results === null)) continue;
      upsets.note();
      for (const d of [ann, bo]) worstClock = Math.max(worstClock, Math.abs(d.session.hostNow() - rig.host.session.hostNow()));
      for (const viewer of rig.devices) {
        for (const kart of viewer.world!.karts) {
          const truth = owner(kart.id);
          if (truth === viewer) continue;
          const tick = Math.min(viewer.world!.tick, truth.world!.tick);
          const shown = viewer.pictureAt(kart.id, tick);
          const real = truth.pictureAt(kart.id, tick);
          if (!shown || !real) continue;
          const error = dist(shown, real);
          all.add(error);
          const time = truth.world!.time;
          if (upsets.sinceRescue(kart.id, time) > 3 && upsets.sinceKnock(kart.id, time) > 1.5) driving.add(error);
        }
      }
    }
    expect(finished(rig.devices)).toBe(true);
    // Nobody was dropped or had to reconnect on the way.
    for (const d of [ann, bo]) {
      expect(d.closed).toBeNull();
      expect(d.statuses.some((s) => s.state === 'reconnecting')).toBe(false);
    }
    expect(rig.host.session.room.players.every((p) => p.connected)).toBe(true);
    expect(worstClock).toBeLessThan(100);
    // Playable: on average every kart is shown within a metre or so of where it is, and a kart
    // that is simply being driven is never shown a car length away.
    expect(all.count).toBeGreaterThan(1000);
    expect(all.mean).toBeLessThan(1.5);
    expect(driving.count).toBeGreaterThan(all.count * 0.4);
    expect(driving.mean).toBeLessThan(1);
    expect(driving.worst).toBeLessThan(8);
    // Agreed: the same results everywhere, everyone finished, laps counted alike.
    expect(rig.host.results!).toHaveLength(6);
    for (const d of rig.devices) expect(d.results).toEqual(rig.host.results);
    expect(rig.host.results!.filter((r) => r.human).every((r) => r.finished)).toBe(true);
    for (const d of rig.devices) {
      for (const r of rig.host.results!) if (r.finished) expect(d.world!.karts[r.kart]!.finished).toBe(true);
    }
  }, 120_000);
});
