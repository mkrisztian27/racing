import { describe, expect, it } from 'vitest';
import { KF_GROUNDED, KF_RESPAWN, makeKartNetState, type KartNetState, type KartState } from '@/core/sim';
import { wrapDelta } from '@/core/math';
import { EDGE_OPEN, EDGE_WALL, makeFrame, makeTrackPos } from '@/core/track';
import { makeMotion, predictMotion } from '@/net/session/predict';
import { RemoteKarts } from '@/net/session/remote';
import { keepOnRoad } from '@/net/session/road';
import { KART, TICK_RATE } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';
import {
  bare,
  botInput,
  input,
  makeWorld,
  placeKart,
  plazaDef,
  run,
  seconds,
  skipCountdown,
} from './helpers/bot';
import { dist, testTrack } from './helpers/net';

const AHEAD = 0.15;
const AHEAD_TICKS = Math.round(AHEAD * TICK_RATE);

/** A kart's state as its owner would send it. */
function netState(world: World, kart: number): KartNetState {
  return world.getNetState(kart, makeKartNetState());
}

/**
 * Drives kart 0 with `each` deciding the controls, and returns the worst distance between where a
 * snapshot said the kart would be 150 ms later and where it really was then.
 */
function worstMiss(world: World, ticks: number, each: (k: KartState) => void): number {
  const k = world.karts[0]!;
  const out = makeMotion();
  const pending: { due: number; pos: { x: number; y: number; z: number } }[] = [];
  let worst = 0;
  for (let i = 0; i < ticks; i++) {
    each(k);
    world.step();
    world.drainEvents();
    while (pending.length > 0 && pending[0]!.due === world.tick) {
      worst = Math.max(worst, dist(pending.shift()!.pos, k.pos));
    }
    predictMotion(netState(world, 0), AHEAD, k.up, 1, out);
    pending.push({ due: world.tick + AHEAD_TICKS, pos: { ...out.pos } });
  }
  return worst;
}

describe('carrying a remote kart forward', () => {
  it('predicts a kart on a constant-radius circle within 0.5 m, 150 ms ahead, on the real physics', () => {
    for (const steer of [0.6, -0.6, 1, -1]) {
      const world = skipCountdown(makeWorld(plazaDef()));
      const k = placeKart(world, 0, { s: 150, d: steer > 0 ? -25 : 25, speed: 20 });
      const drive = input({ steer, throttle: 1 });
      // Let the kart reach its speed and the turn settle into its circle first.
      run(world, seconds(8), () => world.setInput(0, drive));
      const speed = k.speed;
      const yawRate = k.yawRate;
      expect(Math.sign(yawRate)).toBe(Math.sign(steer));
      const start = { ...k.pos };
      let farthest = 0;
      let bumps = 0;
      const worst = worstMiss(world, seconds(8), () => {
        world.setInput(0, drive);
        farthest = Math.max(farthest, dist(start, k.pos));
        if (!k.grounded || Math.abs(k.speed - speed) > 0.5 || Math.abs(k.yawRate - yawRate) > 0.05) bumps++;
      });
      // It really drove a steady circle (more than once round), and never touched anything.
      expect(bumps, `steer ${steer}`).toBe(0);
      expect(farthest).toBeGreaterThan(1.8 * (speed / Math.abs(yawRate)) * 0.9);
      expect(speed).toBeGreaterThan(15);
      expect(worst, `steer ${steer}`).toBeLessThan(0.5);
      // For comparison: drawn where the snapshot left it, the kart would be metres behind.
      expect(speed * AHEAD).toBeGreaterThan(3);
    }
  });

  it('turns the way the driving model turns: a positive yaw rate is a right turn', () => {
    const world = skipCountdown(makeWorld(plazaDef()));
    const k = placeKart(world, 0, { s: 150, d: 0, speed: 20 });
    run(world, seconds(1), () => world.setInput(0, input({ steer: 1, throttle: 1 })));
    expect(k.yawRate).toBeGreaterThan(0);
    const s = netState(world, 0);
    // The kart's own right-hand side: forward × up.
    const side = {
      x: s.fwd.y * k.up.z - s.fwd.z * k.up.y,
      y: s.fwd.z * k.up.x - s.fwd.x * k.up.z,
      z: s.fwd.x * k.up.y - s.fwd.y * k.up.x,
    };
    const right = (p: { x: number; y: number; z: number }): number =>
      p.x * side.x + p.y * side.y + p.z * side.z;
    const straight = predictMotion({ ...s, yawRate: 0 }, 0.5, k.up, 1, makeMotion());
    const turning = predictMotion(s, 0.5, k.up, 1, makeMotion());
    expect(right(turning.pos)).toBeGreaterThan(right(straight.pos) + 0.5);
    expect(right(turning.fwd)).toBeGreaterThan(0.3);
    // And the real kart agrees.
    run(world, seconds(0.5), () => world.setInput(0, input({ steer: 1, throttle: 1 })));
    expect(right(k.pos)).toBeGreaterThan(right(straight.pos) + 0.5);
    expect(dist(k.pos, turning.pos)).toBeLessThan(1);
  });

  it('stays within 1 m of a kart that races a lap, bends and all', () => {
    const world = skipCountdown(makeWorld(bare(makeOvalDef('megacity', 'Test Oval', 'megacity'))));
    const pad = input();
    const worst = worstMiss(world, seconds(25), () => world.setInput(0, botInput(world, 0, pad)));
    expect(world.karts[0]!.progress).toBeGreaterThan(500);
    expect(worst).toBeLessThan(1);
  });

  it('lets a kart in the air fall instead of flying level', () => {
    const s = makeKartNetState();
    s.flags = 0;
    s.pos = { x: 0, y: 10, z: 0 };
    s.vel = { x: 0, y: 0, z: -20 };
    s.fwd = { x: 0, y: 0, z: -1 };
    const out = predictMotion(s, 0.5, { x: 0, y: 1, z: 0 }, 1, makeMotion());
    expect(out.pos.z).toBeCloseTo(-10, 6);
    expect(out.pos.x).toBeCloseTo(0, 6);
    // Half a second of free fall: about g t² / 2 down, and falling at g t.
    expect(out.pos.y).toBeLessThan(10 - 0.45 * KART.gravity * 0.25);
    expect(out.pos.y).toBeGreaterThan(10 - 0.55 * KART.gravity * 0.25);
    expect(out.vel.y).toBeCloseTo(-KART.gravity * 0.5, 4);
  });

  it('copes with nonsense: no speed, no heading, a wild yaw rate', () => {
    const s = makeKartNetState();
    s.flags = KF_GROUNDED;
    s.fwd = { x: 0, y: 0, z: 0 };
    s.yawRate = Number.NaN;
    const up = { x: 0, y: 1, z: 0 };
    const still = predictMotion(s, 0.5, up, 1, makeMotion());
    expect(still.pos).toEqual({ x: 0, y: 0, z: 0 });
    s.fwd = { x: 0, y: 0, z: -1 };
    s.vel = { x: 0, y: 0, z: -30 };
    s.yawRate = 1e9;
    const spun = predictMotion(s, 1, up, 1, makeMotion());
    expect(Number.isFinite(spun.pos.x + spun.pos.y + spun.pos.z)).toBe(true);
    expect(dist(spun.pos, s.pos)).toBeLessThan(31);
  });
});

describe('keeping a remote kart on the road', () => {
  const track = testTrack();
  const frame = makeFrame();

  /** First place along the main road whose edge on `side` is of the wanted kind. */
  const find = (edge: number, side: 'L' | 'R'): number => {
    for (let s = 5; s < track.length; s += 5) {
      const f = track.frameAt(0, s, frame);
      if ((side === 'L' ? f.edgeL : f.edgeR) === edge) return s;
    }
    throw new Error('no such edge on the test track');
  };

  it('stops at a wall, and drops the speed that leads into it', () => {
    const s = find(EDGE_WALL, 'R');
    const f = { ...track.frameAt(0, s, frame) };
    const limit = f.halfWidth + f.shoulderR - KART.radius;
    const pos = track.toWorld(0, s, limit + 6, 0, { x: 0, y: 0, z: 0 });
    const vel = { x: f.r.x * 12 + f.t.x * 20, y: f.r.y * 12 + f.t.y * 20, z: f.r.z * 12 + f.t.z * 20 };
    const here = makeTrackPos();
    here.s = s;
    keepOnRoad(track, pos, vel, here, { walls: true, grounded: true, fromAbove: true, window: 8 });
    expect(here.d).toBeCloseTo(limit, 3);
    expect(dist(pos, track.toWorld(0, here.s, limit, 0, { x: 0, y: 0, z: 0 }))).toBeLessThan(0.05);
    const g = track.frameAt(0, here.s, frame);
    expect(vel.x * g.r.x + vel.y * g.r.y + vel.z * g.r.z).toBeCloseTo(0, 6);
    expect(vel.x * g.t.x + vel.y * g.t.y + vel.z * g.t.z).toBeGreaterThan(19);

    // A kart its own device already has outside the walls (it left the road earlier, where the
    // edge was open) is not pulled back in.
    const out = track.toWorld(0, s, limit + 6, 0, { x: 0, y: 0, z: 0 });
    const before = { ...out };
    here.s = s;
    keepOnRoad(track, out, { x: 0, y: 0, z: 0 }, here, {
      walls: false,
      grounded: false,
      fromAbove: true,
      window: 8,
    });
    expect(out).toEqual(before);
  });

  it('lets a kart go over an open edge: that is where karts fall', () => {
    const s = find(EDGE_OPEN, 'L');
    const f = { ...track.frameAt(0, s, frame) };
    const d = -(f.halfWidth + f.shoulderL + 6);
    const pos = track.toWorld(0, s, d, -3, { x: 0, y: 0, z: 0 });
    const before = { ...pos };
    const vel = { x: 0, y: -9, z: 0 };
    const here = makeTrackPos();
    here.s = s;
    keepOnRoad(track, pos, vel, here, { walls: true, grounded: false, fromAbove: true, window: 8 });
    expect(pos).toEqual(before);
    expect(vel).toEqual({ x: 0, y: -9, z: 0 });
  });

  it('lands a falling kart on the road instead of showing it under it', () => {
    const s = find(EDGE_WALL, 'R');
    const pos = track.toWorld(0, s, 0, -1.2, { x: 0, y: 0, z: 0 });
    const f = { ...track.frameAt(0, s, frame) };
    const vel = { x: f.t.x * 20 - f.n.x * 8, y: f.t.y * 20 - f.n.y * 8, z: f.t.z * 20 - f.n.z * 8 };
    const here = makeTrackPos();
    here.s = s;
    keepOnRoad(track, pos, vel, here, { walls: true, grounded: false, fromAbove: true, window: 8 });
    expect(here.h).toBeCloseTo(0, 6);
    expect(dist(pos, track.toWorld(0, here.s, here.d, 0, { x: 0, y: 0, z: 0 }))).toBeLessThan(0.05);
    expect(vel.x * f.n.x + vel.y * f.n.y + vel.z * f.n.z).toBeCloseTo(0, 4);
  });
});

describe('the picture of a remote kart', () => {
  /** A world in which kart 1 belongs to another device. */
  const viewer = (): World => {
    const world = skipCountdown(makeWorld(testTrack(), { karts: 2, local: [0] }));
    world.setControl(1, 'remote');
    return world;
  };
  const still = (world: World, s: number, d: number, flags: number): KartNetState => {
    const state = makeKartNetState();
    world.track.toWorld(0, s, d, 0, state.pos);
    const f = world.track.frameAt(0, s, makeFrame());
    state.fwd = { ...f.t };
    state.flags = flags;
    state.progress = s;
    return state;
  };

  it('eases toward a small correction but jumps when the rescue drone picks the kart up or sets it down', () => {
    const world = viewer();
    const remote = new RemoteKarts();
    const kart = world.karts[1]!;
    const show = (time: number, state: KartNetState): void => {
      remote.push({ kart: 1, time, state });
      remote.apply(world);
      world.step();
    };
    const a = still(world, 100, 0, KF_GROUNDED);
    show(world.time, a);
    expect(dist(kart.pos, a.pos)).toBeLessThan(0.01);

    // An ordinary correction of 3 m is closed gradually...
    const b = still(world, 103, 0, KF_GROUNDED);
    show(world.time, b);
    expect(dist(kart.pos, b.pos)).toBeGreaterThan(2);
    expect(dist(kart.pos, a.pos)).toBeGreaterThan(0.1);

    // ...but the same 3 m with the drone's flag going up is a jump: the kart is somewhere else now.
    const c = still(world, 106, 3, KF_RESPAWN);
    show(world.time, c);
    expect(dist(kart.pos, c.pos)).toBeLessThan(0.01);
    const d = still(world, 109, 0, KF_GROUNDED);
    show(world.time, d);
    expect(dist(kart.pos, d.pos)).toBeLessThan(0.01);
  });

  it('follows the rescue flight from one snapshot to the next, although it reports no speed', () => {
    const world = viewer();
    const remote = new RemoteKarts();
    const kart = world.karts[1]!;
    // The drone carries the kart 2 m per snapshot along the road, 3 m above it.
    let worst = 0;
    for (let i = 0; i < 12; i++) {
      const state = still(world, 100 + 2 * i, 0, KF_RESPAWN);
      state.pos.y += 3;
      remote.push({ kart: 1, time: world.time, state });
      for (let tick = 0; tick < 3; tick++) {
        remote.apply(world);
        world.step();
        const truth = still(world, 100 + 2 * i + (2 * (tick + 1)) / 3, 0, KF_RESPAWN).pos;
        truth.y += 3;
        // The first snapshots give no speed yet; after that the picture has to keep up.
        if (i >= 6) worst = Math.max(worst, dist(kart.pos, truth));
      }
    }
    expect(worst).toBeLessThan(0.5);
  });

  it('never shows an older snapshot after a newer one, and says which ones it used', () => {
    const world = viewer();
    const used: number[] = [];
    const dropped: number[] = [];
    const remote = new RemoteKarts({
      applied: (_kart, stamp) => used.push(stamp),
      stale: (_kart, stamp) => dropped.push(stamp),
    });
    const at = (time: number, s: number): void => {
      remote.push({ kart: 1, time, state: still(world, s, 0, KF_GROUNDED) });
      remote.apply(world);
      world.step();
    };
    at(1, 100);
    at(1.1, 102);
    at(1.05, 101); // late: must not pull the kart back
    at(1.1, 150); // a repeat of the newest stamp is not news either
    at(1.15, 103);
    expect(used).toEqual([1, 1.1, 1.1, 1.1, 1.15]);
    expect(dropped).toEqual([1.05, 1.1]);
    expect(remote.latestTime(1)).toBe(1.15);
    expect(world.karts[1]!.at.s).toBeLessThan(110);
  });

  it('stops a kart it has lost touch with at the wall instead of carrying it off the track', () => {
    const world = viewer();
    const remote = new RemoteKarts();
    const kart = world.karts[1]!;
    const f = { ...world.track.frameAt(0, 100, makeFrame()) };
    // Last heard of at 28 m/s, steering hard into the right-hand wall.
    const state = still(world, 100, 4, KF_GROUNDED);
    const dir = { x: f.t.x * 0.8 + f.r.x * 0.6, y: f.t.y * 0.8 + f.r.y * 0.6, z: f.t.z * 0.8 + f.r.z * 0.6 };
    state.vel = { x: dir.x * 28, y: dir.y * 28, z: dir.z * 28 };
    state.fwd = dir;
    remote.push({ kart: 1, time: world.time, state });
    for (let i = 0; i < seconds(3); i++) {
      remote.apply(world);
      world.step();
    }
    const g = world.track.frameAt(kart.at.ribbon, kart.at.s, makeFrame());
    expect(Math.abs(kart.at.d)).toBeLessThanOrEqual(g.halfWidth + g.shoulderR - KART.radius + 0.01);
    expect(Math.abs(kart.at.h)).toBeLessThan(0.5);
    // And it is held there: nothing is heard, so nothing moves.
    const held = { ...kart.pos };
    for (let i = 0; i < seconds(1); i++) {
      remote.apply(world);
      world.step();
    }
    expect(dist(held, kart.pos)).toBeLessThan(0.01);
  });
});

describe('a kart that changes hands mid-race', () => {
  const oval = bare(makeOvalDef('megacity', 'Test Oval', 'megacity'));
  const pad = input();
  const scratch = makeKartNetState();

  /** `from` drives the kart with the bot; `to` shows it as another device's, tick for tick. */
  const mirror = (from: World, to: World, ticks: number): void => {
    for (let i = 0; i < ticks; i++) {
      from.setInput(0, botInput(from, 0, pad));
      from.step();
      to.applyRemoteKart(0, from.getNetState(0, scratch));
      to.step();
    }
  };
  const fresh = (): World => skipCountdown(makeWorld(oval));

  it('keeps a rescue spot near the kart while it belongs to someone else', () => {
    const owner = fresh();
    const viewer = fresh();
    viewer.setControl(0, 'remote');
    mirror(owner, viewer, seconds(8));
    const k = viewer.karts[0]!;
    expect(k.progress).toBeGreaterThan(150);
    // Not the starting grid, where it was last safe on this device: somewhere it drove over in
    // the last half second.
    const behind = wrapDelta(k.at.s - k.lastSafe.s, viewer.track.length);
    expect(behind).toBeGreaterThanOrEqual(0);
    expect(behind).toBeLessThan(25);
    expect(Math.abs(wrapDelta(owner.karts[0]!.lastSafe.s - k.lastSafe.s, viewer.track.length))).toBeLessThan(
      25,
    );
  });

  it('does not count its distance twice when it comes back to a device that had it before', () => {
    // The kart is ours for 3 s, someone else's for 2 s (they drive it 50 m on), then ours again.
    const us = fresh();
    const them = fresh();
    for (let i = 0; i < seconds(3); i++) {
      for (const world of [us, them]) {
        world.setInput(0, botInput(world, 0, pad));
        world.step();
      }
    }
    expect(us.karts[0]!.progress).toBeCloseTo(them.karts[0]!.progress, 6);
    us.setControl(0, 'remote');
    mirror(them, us, seconds(2));
    const k = us.karts[0]!;
    const theirs = them.karts[0]!.progress;
    expect(theirs).toBeGreaterThan(80);
    us.setControl(0, 'local');
    run(us, 12, () => us.setInput(0, botInput(us, 0, pad)));
    // A fifth of a second on: a few metres further, not another 50.
    expect(k.progress - theirs).toBeGreaterThan(2);
    expect(k.progress - theirs).toBeLessThan(10);
  });
});
