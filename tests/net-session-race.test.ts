import { describe, expect, it } from 'vitest';
import type { KartState, NetEvent } from '@/core/sim';
import { EDGE_OPEN, makeFrame } from '@/core/track';
import type { RemoteProbe } from '@/net';
import { createRig, dist, MARKER_BOX, Spread, watchUpsets, type Device, type Rig } from './helpers/net';

const finished = (rig: Rig): boolean => rig.devices.every((d) => d.results !== null);

/**
 * How long (race seconds) the other devices' pictures of a kart may be off after something they
 * could not see coming. A knock: two relays of up to 105 ms each, a lost snapshot, and the moment
 * the picture takes to close the gap. The rescue drone: the same, after it has set the kart down.
 */
const KNOCK_WINDOW = 0.4;
const RESCUE_WINDOW = 0.5;
/** In those windows a picture is off by at most what a kart covers before the news arrives, m. */
const UPSET_LIMIT = 12;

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

    // Karts 0-1 are computer drivers (the host's to simulate), 2 the host, 3 Ann, 4 Bo.
    expect(rig.host.controls).toEqual(['ai', 'ai', 'local', 'remote', 'remote']);
    expect(ann.controls).toEqual(['remote', 'remote', 'remote', 'local', 'remote']);
    expect(bo.controls).toEqual(['remote', 'remote', 'remote', 'remote', 'local']);
    expect([rig.host.myKart, ann.myKart, bo.myKart]).toEqual([2, 3, 4]);
    for (const d of rig.devices) {
      expect(d.setup).toEqual(rig.host.setup);
      expect(d.goAt).toBe(rig.host.goAt);
      expect(d.session.room.phase).toBe('racing');
    }
    // GO was announced only after both guests had loaded, and lies ahead on the host clock.
    expect(rig.host.goAt).toBeGreaterThan(rig.hub.now());
  });

  it('hands a device on autopilot its own kart as a computer driver', async () => {
    const rig = await createRig({ cpuCount: 0, hostSession: { autopilot: true } });
    const ann = await rig.addGuest('Ann', { session: { autopilot: true } });
    rig.host.session.startRace();
    await rig.run(200);
    expect(rig.host.controls).toEqual(['ai', 'remote']);
    expect(ann.controls).toEqual(['remote', 'ai']);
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
    const upsets = watchUpsets(rig.devices, owner);
    const all = new Spread();
    const driving = new Spread();
    const knocked = new Spread();
    const rescued = new Spread();
    let frames = 0;
    let markers = 0;
    while (!finished(rig) && rig.hub.now() < 120000) {
      await rig.run(1000 / 60);
      const racing = rig.devices.every((d) => d.world && d.world.time > 1 && d.results === null);
      if (!racing) continue;
      if (frames++ % 12 === 0 && markers < 60) {
        ann.mark(markers);
        bo.mark(markers);
        markers++;
      }
      upsets.note();
      for (const viewer of rig.devices) {
        for (const kart of viewer.world!.karts) {
          const truth = owner(kart.id);
          if (truth === viewer) continue;
          // Compare like with like: the newest tick both devices have simulated.
          const tick = Math.min(viewer.world!.tick, truth.world!.tick);
          const shown = viewer.pictureAt(kart.id, tick);
          const real = truth.pictureAt(kart.id, tick);
          if (!shown || !real) continue;
          const error = dist(shown, real);
          const time = truth.world!.time;
          all.add(error);
          if (upsets.sinceRescue(kart.id, time) < RESCUE_WINDOW) rescued.add(error);
          else if (upsets.sinceKnock(kart.id, time) < KNOCK_WINDOW) knocked.add(error);
          else driving.add(error);
        }
      }
    }
    expect(finished(rig)).toBe(true);
    // Six karts, each seen by the two devices that do not own it, every frame of the race.
    expect(all.count).toBeGreaterThan(frames * 11);
    // Every picture of every kart, no exceptions: close on average...
    expect(all.mean).toBeLessThan(0.75);
    // ...and never far off while the kart is simply being driven, which is most of the time.
    expect(driving.count).toBeGreaterThan(all.count * 0.5);
    expect(driving.worst).toBeLessThan(4);
    // A knock or the rescue drone cannot be seen coming. Until word of it arrives the picture is
    // off, but only by what the kart would have covered in that time: never somewhere else entirely.
    expect(upsets.knocks).toBeGreaterThan(0);
    expect(knocked.worst).toBeLessThan(UPSET_LIMIT);
    expect(rescued.worst).toBeLessThan(UPSET_LIMIT);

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

  it('shows a fall and the rescue that follows on every device', async () => {
    const rig = await createRig({ cpuCount: 0, laps: 3, latencyMs: 60, jitterMs: 20 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    await rig.run(1000);
    const kart = ann.myKart;
    const mine = (): KartState => ann.world!.karts[kart]!;

    // Ann drives off the open side of the back stretch, and lets the bot have the wheel again
    // once the drone has her.
    const frame = makeFrame();
    const bot = ann.pilot;
    let rescued = false;
    ann.pilot = (world, id, out) => {
      const k = world.karts[id]!;
      if (k.respawnT > 0) rescued = true;
      bot(world, id, out);
      if (!rescued && world.track.frameAt(k.at.ribbon, k.at.s, frame).edgeL === EDGE_OPEN) {
        out.steer = -1;
        out.throttle = 1;
        out.brake = 0;
      }
      return out;
    };

    const falling = new Spread();
    const flight = new Spread();
    const setDown = new Spread();
    const after = new Spread();
    let leftAt = -1;
    let landedAt = -1;
    let droneSeen = 0;
    for (let i = 0; i < 60 * 40 && (landedAt < 0 || ann.world!.time < landedAt + 2); i++) {
      await rig.run(1000 / 60);
      const k = mine();
      const time = ann.world!.time;
      if (leftAt < 0 && time > 1 && !k.grounded) leftAt = time;
      if (landedAt < 0 && rescued && k.respawnT <= 0) landedAt = time;
      if (leftAt < 0) continue;
      const phase =
        landedAt < 0
          ? k.respawnT > 0
            ? flight
            : falling
          : time < landedAt + RESCUE_WINDOW
            ? setDown
            : after;
      for (const viewer of [rig.host, bo]) {
        const tick = Math.min(viewer.world!.tick, ann.world!.tick);
        const shown = viewer.pictureAt(kart, tick);
        const real = ann.pictureAt(kart, tick);
        if (shown && real) phase.add(dist(shown, real));
        if (phase === flight && viewer.world!.karts[kart]!.respawnT > 0) droneSeen++;
      }
    }
    expect(leftAt).toBeGreaterThan(0);
    expect(landedAt).toBeGreaterThan(leftAt);
    for (const phase of [falling, flight, setDown, after]) expect(phase.count).toBeGreaterThan(20);
    // Over the edge and down: an ordinary fall, which every device can work out for itself.
    expect(falling.worst).toBeLessThan(2);
    // The drone's path is its own: the picture follows one snapshot behind, but it does follow
    // (left where the kart fell, or sent on down the hole, it would be tens of metres out).
    expect(droneSeen).toBeGreaterThan(flight.count / 2);
    expect(flight.worst).toBeLessThan(UPSET_LIMIT);
    expect(flight.mean).toBeLessThan(4);
    // Set down on the road: everyone has the kart where it really is, and it drives on from there.
    expect(setDown.worst).toBeLessThan(4);
    expect(after.worst).toBeLessThan(2);
    for (const viewer of [rig.host, bo]) {
      const seen = viewer.world!.karts[kart]!;
      expect(seen.respawnT).toBe(0);
      expect(Math.abs(seen.progress - mine().progress)).toBeLessThan(3);
    }
  });

  it('never applies a snapshot older than the newest one seen', async () => {
    // What each device did with the snapshots of each kart: the stamps it showed, in order, and
    // how many it threw away for being older than one it already had.
    const watch = (): { used: number[][]; stale: number; probe: RemoteProbe } => {
      const log = {
        used: [] as number[][],
        stale: 0,
        probe: {
          applied: (kart: number, stamp: number) => void (log.used[kart] ??= []).push(stamp),
          stale: () => void log.stale++,
        },
      };
      return log;
    };
    const onHost = watch();
    const onBo = watch();
    const rig = await createRig({
      cpuCount: 0,
      latencyMs: 20,
      jitterMs: 120,
      hostSession: { probe: onHost.probe },
    });
    const ann = await rig.addGuest('Ann');
    await rig.addGuest('Bo', { session: { probe: onBo.probe } });
    rig.host.session.startRace();
    await rig.run(9000);

    // With jitter far above the send interval, snapshots arrive out of order all the time...
    expect(onHost.stale).toBeGreaterThan(20);
    expect(onBo.stale).toBeGreaterThan(20);
    // ...but what is shown only ever moves on to a newer one: directly (the host's picture of
    // Ann) and after a relay (Bo's picture of Ann, and of the host).
    const pictures = [onHost.used[ann.myKart]!, onBo.used[ann.myKart]!, onBo.used[rig.host.myKart]!];
    for (const stamps of pictures) {
      expect(stamps.length).toBeGreaterThan(300);
      expect(new Set(stamps).size).toBeGreaterThan(60);
      for (let i = 1; i < stamps.length; i++) expect(stamps[i]!).toBeGreaterThanOrEqual(stamps[i - 1]!);
    }
    expect(rig.host.world!.karts[ann.myKart]!.progress).toBeGreaterThan(20);
  });

  it('holds a kart whose owner has gone quiet instead of driving it off for ever', async () => {
    const rig = await createRig({ cpuCount: 0 });
    const ann = await rig.addGuest('Ann');
    const bo = await rig.addGuest('Bo');
    rig.host.session.startRace();
    await rig.run(3000);
    // Ann is at full speed on the road when her device goes quiet.
    const mine = (): KartState => ann.world!.karts[ann.myKart]!;
    expect(await rig.runUntil(() => mine().speed > 25 && mine().grounded, 10000)).toBe(true);
    const before = { ...bo.world!.karts[ann.myKart]!.pos };
    ann.frozen = true;
    ann.transport.vanish();
    // For up to a second Bo carries Ann's kart forward; then it stops (until the host takes over at 4 s).
    await rig.run(1000);
    const carried = { ...bo.world!.karts[ann.myKart]!.pos };
    expect(dist(before, carried)).toBeGreaterThan(10);
    await rig.run(1500);
    const shown = bo.world!.karts[ann.myKart]!;
    const held = { ...shown.pos };
    await rig.run(500);
    expect(dist(held, shown.pos)).toBeLessThan(0.01);
    // Where it is held is a place a kart can be: on the road and inside its walls, so that the
    // computer driver who takes it over has something to drive on.
    const f = bo.world!.track.frameAt(shown.at.ribbon, shown.at.s, makeFrame());
    expect(Math.abs(shown.at.d)).toBeLessThan(f.halfWidth + Math.max(f.shoulderL, f.shoulderR));
    expect(Math.abs(shown.at.h)).toBeLessThan(0.5);
  });
});
