import { describe, expect, it } from 'vitest';
import type { NetEvent } from '@/core/sim';
import { createRig, dist, MARKER_BOX, type Device, type Rig } from './helpers/net';

const finished = (rig: Rig): boolean => rig.devices.every((d) => d.results !== null);

/** Events from `from`'s list that are about kart `kart`, as comparable strings. */
const about = (events: NetEvent[], kart: number): string[] =>
  events.filter((ev) => 'kart' in ev && ev.kart === kart).map((ev) => JSON.stringify(ev));

describe('a race between three devices', () => {
  it('starts everyone together with the right drivers', async () => {
    const rig = await createRig({ cpuCount: 2, latencyMs: 40 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    expect(rig.host.session.room.phase).toBe('loading');
    expect(rig.host.goAt).toBe(0);
    await rig.run(300);

    // Karts 0-1 are computer drivers, 2 the host, 3 Ann, 4 Bo (autopilot makes "own" = 'ai').
    expect(rig.host.controls).toEqual(['ai', 'ai', 'ai', 'remote', 'remote']);
    expect(ann.controls).toEqual(['remote', 'remote', 'remote', 'ai', 'remote']);
    expect(bo.controls).toEqual(['remote', 'remote', 'remote', 'remote', 'ai']);
    expect([rig.host.myKart, ann.myKart, bo.myKart]).toEqual([2, 3, 4]);
    for (const d of rig.devices) {
      expect(d.setup).toEqual(rig.host.setup);
      expect(d.goAt).toBe(rig.host.goAt);
      expect(d.session.room.phase).toBe('racing');
    }
    // GO was announced only after both guests had loaded, and lies ahead on the host clock.
    expect(rig.host.goAt).toBeGreaterThan(rig.hub.now());
  });

  it('a guest without autopilot drives its own kart', async () => {
    const rig = await createRig({ cpuCount: 0 });
    const ann = await rig.addGuest('Ann', { session: { autopilot: false } });
    rig.host.session.startRace();
    await rig.run(200);
    expect(ann.controls).toEqual(['remote', 'local']);
  });

  it('does not wait for ever for a device that never loads', async () => {
    const rig = await createRig({ cpuCount: 0 });
    const ann = await rig.addGuest('Ann');
    ann.session.handlers.raceInit = () => {};
    rig.host.session.startRace();
    await rig.run(9000);
    expect(rig.host.goAt).toBe(0);
    await rig.run(1500);
    expect(rig.host.goAt).toBeGreaterThan(0);
  });

  it('runs to the end with the same finishing order everywhere, on a bad network', async () => {
    const rig = await createRig({ cpuCount: 3, latencyMs: 80, jitterMs: 25, fastLoss: 0.05 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    await rig.run(1000);

    // While they race: compare every device's picture of every kart with the owner's truth.
    const owner = (kart: number): Device => (kart === ann.myKart ? ann : kart === bo.myKart ? bo : rig.host);
    let worst = 0;
    let sum = 0;
    let count = 0;
    let markers = 0;
    while (!finished(rig) && rig.hub.now() < 120000) {
      await rig.run(1000 / 60);
      const racing = rig.devices.every((d) => d.world && d.world.time > 1 && d.results === null);
      if (!racing) continue;
      if (count % 40 === 0 && markers < 60) {
        ann.mark(markers);
        bo.mark(markers);
        markers++;
      }
      for (const viewer of rig.devices) {
        for (const kart of viewer.world!.karts) {
          const truth = owner(kart.id);
          // Compare like with like: only when both worlds are on the same tick.
          if (truth === viewer || truth.world!.tick !== viewer.world!.tick) continue;
          const error = dist(kart.pos, truth.world!.karts[kart.id]!.pos);
          worst = Math.max(worst, error);
          sum += error;
          count++;
        }
      }
    }
    expect(finished(rig)).toBe(true);
    expect(count).toBeGreaterThan(5000);
    expect(sum / count).toBeLessThan(0.75);
    expect(worst).toBeLessThan(4);

    // Same results on every device, and they are the host's.
    const order = rig.host.results!.map((r) => r.kart);
    expect(order).toHaveLength(6);
    expect(rig.host.results![0]!.finished).toBe(true);
    for (const d of rig.devices) {
      expect(d.results).toEqual(rig.host.results);
      expect(d.session.room.phase).toBe('results');
    }
    expect(rig.authority.lastResults).toEqual(rig.host.results);

    // Every event reached every other device exactly once and in the order it happened.
    expect(markers).toBeGreaterThan(5);
    for (const sender of rig.devices) {
      for (const kart of sender.world!.karts.filter((k) => owner(k.id) === sender)) {
        const sent = about(sender.emitted, kart.id);
        if (sender !== rig.host) expect(sent.length).toBeGreaterThanOrEqual(markers);
        for (const receiver of rig.devices) {
          if (receiver === sender) continue;
          expect(
            about(receiver.applied, kart.id),
            `${sender.name} kart ${kart.id} -> ${receiver.name}`,
          ).toEqual(sent);
        }
      }
    }
    expect(about(rig.host.applied, ann.myKart).filter((s) => s.includes(`"box":${MARKER_BOX}`))).toHaveLength(
      1,
    );

    // Back to the lobby and round again.
    rig.host.session.advance();
    await rig.run(300);
    for (const d of rig.devices) expect(d.session.room.phase).toBe('lobby');
    rig.host.session.startRace();
    await rig.run(600);
    for (const d of rig.devices) {
      expect(d.setup!.raceId).toBe(2);
      expect(d.goAt).toBe(rig.host.goAt);
      expect(d.raceInits).toBe(2);
    }
  }, 60000);

  it('never applies a snapshot older than the newest one seen', async () => {
    const rig = await createRig({ cpuCount: 0, latencyMs: 20, jitterMs: 120 });
    const ann = await rig.addGuest('Ann');
    rig.host.session.startRace();
    await rig.run(4000);
    // With jitter far above the send interval, snapshots arrive out of order all the time; the
    // host's picture of Ann must still only ever move forward along the track.
    let last = -Infinity;
    let backwards = 0;
    for (let i = 0; i < 300; i++) {
      await rig.run(1000 / 60);
      const progress = rig.host.world!.karts[ann.myKart]!.progress;
      if (progress < last - 0.5) backwards++;
      last = progress;
    }
    expect(last).toBeGreaterThan(20);
    expect(backwards).toBe(0);
  });

  it('holds a kart whose owner has gone quiet instead of driving it off for ever', async () => {
    const rig = await createRig({ cpuCount: 0 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    await rig.run(6000);
    const before = { ...bo.world!.karts[ann.myKart]!.pos };
    ann.frozen = true;
    ann.transport.vanish();
    // For up to a second Bo carries Ann's kart forward; then it stops (until the host takes over at 4 s).
    await rig.run(1000);
    const carried = { ...bo.world!.karts[ann.myKart]!.pos };
    expect(dist(before, carried)).toBeGreaterThan(10);
    await rig.run(1500);
    const held = { ...bo.world!.karts[ann.myKart]!.pos };
    await rig.run(500);
    expect(dist(held, bo.world!.karts[ann.myKart]!.pos)).toBeLessThan(0.01);
  });
});
