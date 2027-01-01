/**
 * Stand-in players for the steering-help tests (tests/sim-assist*.test.ts): each is a Driver from
 * the track-drive kit, and `withHelp` runs any of them through the help the way the game does for
 * the local kart.
 */
import type { InputState } from '@/core/input';
import { EDGE_OPEN, makeFrame } from '@/core/track';
import type { TrackId } from '@/core/types';
import { helpSteer } from '@/sim/assist';
import type { World } from '@/sim/world';
import { botInput, input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { count, laneFor, tally, trackOf, type Driver, type Tally } from './track-drive-kit';

const frame = makeFrame();

/** The same driver with Steering help switched on: the driver's own input is never modified. */
export function withHelp(driver: Driver): Driver {
  const own = input();
  return (world, kart, out) => {
    driver(world, kart, own);
    helpSteer(world, kart, own, out);
  };
}

/**
 * A child on a phone: the kart accelerates by itself and is never braked, the thumb is either hard
 * left, hard right or off, and it moves a quarter of a second after it should.
 */
export function thumbDriver(seed = 1): Driver {
  const late: number[] = [];
  let t = 0;
  return (world, kart, out) => {
    t += 1 / 60;
    const wander = 2.5 * Math.sin(t * 1.3 + seed) + 1.2 * Math.sin(t * 3.7 + seed * 2.3);
    botInput(world, kart, out, { lane: wander });
    late.push(out.steer > 0.25 ? 1 : out.steer < -0.25 ? -1 : 0);
    out.steer = late.length > 15 ? late.shift()! : 0;
    out.throttle = 1;
    out.brake = 0;
  };
}

/** Pedal down and nothing else. */
export const pedalOnly: Driver = (_world, _kart, out) => {
  out.steer = 0;
  out.throttle = 1;
  out.brake = 0;
  out.drift = false;
  out.item = false;
  out.lookBack = false;
};

/** Pedal down, and full steer toward `side` wherever that side of the road has no wall. */
export function edgeSeeker(side: -1 | 1): Driver {
  return (world, kart, out) => {
    const k = world.karts[kart]!;
    const track = world.track;
    botInput(world, kart, out, { lane: laneFor(world, kart) });
    const v = Math.max(0, k.speed);
    const here = track.frameAt(k.at.ribbon, k.at.s, frame);
    let open = (side > 0 ? here.edgeR : here.edgeL) === EDGE_OPEN;
    const ahead = track.frameAt(k.at.ribbon, k.at.s + v * 0.4, frame);
    open = open || (side > 0 ? ahead.edgeR : ahead.edgeL) === EDGE_OPEN;
    if (open) out.steer = side;
    out.throttle = 1;
    out.brake = 0;
  };
}

export interface Stretch {
  falls: number;
  wallHits: number;
  /** Largest distance from the centre line, metres. */
  maxAbsD: number;
  /** The same, counted only where the road has an open edge; and the road's full half-width there. */
  maxOpenD: number;
  openHalf: number;
  /** Lowest and last speed, m/s. */
  minSpeed: number;
  endSpeed: number;
  /** Main-road distance covered. */
  travelled: number;
  world: World;
}

export interface StretchOptions {
  s: number;
  d?: number;
  angle?: number;
  speed?: number;
  seconds: number;
  ribbon?: number;
  each?: (world: World, out: InputState) => void;
}

/** Puts one kart down on the main road of a track and lets `driver` drive it for a while. */
export function driveStretch(id: TrackId, driver: Driver, at: StretchOptions): Stretch {
  const track = trackOf(id);
  const world = makeWorld(track, { karts: 1, speed: 'race' });
  skipCountdown(world);
  const k = placeKart(world, 0, { s: at.s, d: at.d ?? 0, angle: at.angle ?? 0, speed: at.speed ?? 0 });
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = at.s;
  k.lastSafe.d = 0;
  const out = input();
  const t: Tally = tally();
  const res: Stretch = {
    falls: 0,
    wallHits: 0,
    maxAbsD: 0,
    maxOpenD: 0,
    openHalf: 0,
    minSpeed: Infinity,
    endSpeed: 0,
    travelled: 0,
    world,
  };
  let before = track.mainS(k.at.ribbon, k.at.s);
  for (let i = 0; i < seconds(at.seconds); i++) {
    driver(world, 0, out);
    at.each?.(world, out);
    world.setInput(0, out);
    world.step();
    count(world, world.drainEvents(), 0, t);
    const now = track.mainS(k.at.ribbon, k.at.s);
    let step = now - before;
    if (step < -track.length / 2) step += track.length;
    if (step > track.length / 2) step -= track.length;
    if (k.respawnT <= 0) res.travelled += step;
    before = now;
    if (k.grounded && k.respawnT <= 0) {
      res.maxAbsD = Math.max(res.maxAbsD, Math.abs(k.at.d));
      const f = track.frameAt(k.at.ribbon, k.at.s, frame);
      if ((f.edgeL === EDGE_OPEN || f.edgeR === EDGE_OPEN) && Math.abs(k.at.d) > res.maxOpenD) {
        res.maxOpenD = Math.abs(k.at.d);
        res.openHalf = f.halfWidth + (k.at.d > 0 ? f.shoulderR : f.shoulderL);
      }
      res.minSpeed = Math.min(res.minSpeed, k.speed);
    }
  }
  res.falls = t.falls;
  res.wallHits = t.wallHits;
  res.endSpeed = k.speed;
  return res;
}

export interface Laps {
  finished: boolean;
  laps: number[];
  /** Rescues of any kind: off an edge, into a gap, or stuck against something. */
  falls: number;
  fallAt: number[];
  /** Hits on the walls at the side of the road. */
  walls: number;
  /** Hits on things standing in the road (pillars, gate halves), which the track reports the same way. */
  obstacles: number;
  /** Spin-outs from moving hazards. */
  hazards: number;
  /** Furthest distance reached, metres (one lap is world.track.length). */
  progress: number;
  world: World;
}

/** One kart alone from the grid for `laps` laps (or until `limit` seconds are up), with walls and obstacles told apart. */
export function lapsRun(id: TrackId, driver: Driver, laps = 3, limit = 420): Laps {
  const track = trackOf(id);
  const world = makeWorld(track, { karts: 1, laps, speed: 'race' });
  skipCountdown(world);
  const k = world.karts[0]!;
  const out = input();
  const res: Laps = {
    finished: false,
    laps: [],
    falls: 0,
    fallAt: [],
    walls: 0,
    obstacles: 0,
    hazards: 0,
    progress: 0,
    world,
  };
  for (let i = 0; i < seconds(limit) && !res.finished; i++) {
    driver(world, 0, out);
    world.setInput(0, out);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'lap') res.laps.push(e.lapTime);
      else if (e.type === 'finish') res.finished = true;
      else if (e.type === 'hit') res.hazards++;
      else if (e.type === 'fall') {
        res.falls++;
        res.fallAt.push(Math.round(track.mainS(k.at.ribbon, k.at.s)));
      } else if (e.type === 'wallHit') {
        const f = track.frameAt(k.at.ribbon, k.at.s, frame);
        const full = f.halfWidth + (k.at.d > 0 ? f.shoulderR : f.shoulderL);
        if (Math.abs(k.at.d) > full - 2) res.walls++;
        else res.obstacles++;
      }
    }
  }
  res.progress = k.maxProgress;
  return res;
}
