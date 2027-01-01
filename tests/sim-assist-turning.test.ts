/**
 * Steering help (src/sim/assist.ts) and a player who is turning on purpose: round after ending up
 * the wrong way, and in a drift with the button held down all the time.
 */
import { describe, expect, it } from 'vitest';
import { makeFrame } from '@/core/track';
import type { SpeedClass, TrackId } from '@/core/types';
import { botInput, input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { withHelp } from './sim-assist-kit';
import { TRACK_IDS, trackOf, type Driver } from './track-drive-kit';

const frame = makeFrame();

/** How far the kart faces along the road: 1 with the track, -1 against it. */
function facing(world: ReturnType<typeof makeWorld>): number {
  const k = world.karts[0]!;
  const t = world.track.frameAt(k.at.ribbon, k.at.s, frame).t;
  return k.fwd.x * t.x + k.fwd.y * t.y + k.fwd.z * t.z;
}

/** A new race for every try: one world kept for all of them runs into its time limit, and then nobody is helped. */
function freshWorld(id: TrackId, speed: SpeedClass): ReturnType<typeof makeWorld> {
  return skipCountdown(makeWorld(trackOf(id), { karts: 1, speed }));
}

/** Full lock one way until the kart faces along the track; `limit` > 0 eases off above that speed. */
function turnRound(side: -1 | 1, limit: number): Driver {
  return (world, kart, out) => {
    out.steer = side;
    out.brake = 0;
    out.drift = false;
    out.throttle = limit > 0 && world.karts[kart]!.speed > limit ? 0 : 1;
  };
}

interface Turns {
  starts: number;
  /** Starts still not facing along the track after `LIMIT` seconds (a rescue also turns the kart round). */
  stuck: number;
  slowest: number;
  falls: number;
}
const LIMIT = 6;

/** The same turn from places all round the track, on both sides of the road, facing backwards. */
function turns(id: TrackId, speed: SpeedClass, limit: number, help: boolean): Turns {
  const res: Turns = { starts: 0, stuck: 0, slowest: 0, falls: 0 };
  const track = trackOf(id);
  const out = input();
  for (let s = 20; s < track.length; s += 60) {
    for (const d of [-3, 0, 3]) {
      for (const side of [-1, 1] as const) {
        const world = freshWorld(id, speed);
        const k = placeKart(world, 0, { s, d, angle: Math.PI - side * 0.05, speed: 6 });
        k.lastSafe.ribbon = 0;
        k.lastSafe.s = s;
        k.lastSafe.d = 0;
        const driver = help ? withHelp(turnRound(side, limit)) : turnRound(side, limit);
        res.starts++;
        let t = 0;
        while (t < LIMIT && facing(world) < 0.5) {
          driver(world, 0, out);
          world.setInput(0, out);
          world.step();
          t += 1 / 60;
          for (const e of world.drainEvents()) if (e.type === 'fall') res.falls++;
        }
        if (facing(world) < 0.5) res.stuck++;
        res.slowest = Math.max(res.slowest, t);
      }
    }
  }
  return res;
}

describe('a kart that faces the wrong way', () => {
  for (const id of TRACK_IDS) {
    it(`${id}: full lock turns it round as quickly as without the help`, () => {
      for (const speed of ['cruise', 'race'] as const) {
        for (const limit of [0, 10]) {
          const off = turns(id, speed, limit, false);
          const on = turns(id, speed, limit, true);
          const show = (t: Turns): string =>
            `stuck ${t.stuck} of ${t.starts}, slowest ${t.slowest.toFixed(1)} s, falls ${t.falls}`;
          console.log(
            `[turn round] ${id} ${speed} ${limit > 0 ? `easing off at ${limit} m/s` : 'pedal down'}: OFF ${show(off)} | ON ${show(on)}`,
          );
          expect.soft(off.stuck, 'the turn is possible without help').toBe(0);
          expect.soft(on.stuck).toBe(0);
          expect.soft(on.slowest).toBeLessThanOrEqual(off.slowest + 0.5);
          expect.soft(on.falls).toBeLessThanOrEqual(off.falls);
        }
      }
    });
  }
});

interface Drifts {
  runs: number;
  falls: number;
  starts: number;
  /** Drifts that began toward the other side than the one the player was steering to. */
  against: number;
  boosts: number;
  travelled: number;
}

/**
 * Holds Drift for two and a half seconds from places all round the track: a flick of the stick to
 * one side to start it, then steering that follows the road.
 */
function drifts(id: TrackId, speed: SpeedClass, help: boolean): Drifts {
  const res: Drifts = { runs: 0, falls: 0, starts: 0, against: 0, boosts: 0, travelled: 0 };
  const track = trackOf(id);
  const own = input();
  for (let s = 20; s < track.length; s += 40) {
    for (const d of [-3, 0, 3]) {
      for (const side of [-1, 1] as const) {
        const world = freshWorld(id, speed);
        const k = placeKart(world, 0, { s, d, speed: speed === 'cruise' ? 20 : 26 });
        k.lastSafe.ribbon = 0;
        k.lastSafe.s = s;
        k.lastSafe.d = 0;
        const driver: Driver = (_w, _k, out) => Object.assign(out, own);
        const drive = help ? withHelp(driver) : driver;
        const out = input();
        // One tick with the button up, so that the press below is a new one.
        world.setInput(0, input({ throttle: 1 }));
        world.step();
        world.drainEvents();
        res.runs++;
        for (let i = 0; i < seconds(2.8); i++) {
          botInput(world, 0, own, { lane: d });
          own.throttle = 1;
          own.brake = 0;
          if (i < seconds(0.1)) own.steer = side;
          own.drift = i < seconds(2.5);
          drive(world, 0, out);
          world.setInput(0, out);
          world.step();
          res.travelled += Math.max(0, k.speed) / 60;
          for (const e of world.drainEvents()) {
            if (e.type === 'fall') res.falls++;
            else if (e.type === 'driftStart') {
              res.starts++;
              if (e.dir * own.steer < 0) res.against++;
            } else if (e.type === 'driftEnd' && e.tier > 0) res.boosts++;
          }
        }
      }
    }
  }
  return res;
}

describe('a drift with the button held', () => {
  for (const id of TRACK_IDS) {
    it(`${id}: never starts against the stick, and is not started over and over`, () => {
      for (const speed of ['cruise', 'race'] as const) {
        const off = drifts(id, speed, false);
        const on = drifts(id, speed, true);
        const show = (t: Drifts): string =>
          `starts ${t.starts} of ${t.runs}, against the stick ${t.against}, boosts ${t.boosts}, falls ${t.falls}, ${(t.travelled / t.runs).toFixed(1)} m`;
        console.log(`[drift] ${id} ${speed}: OFF ${show(off)} | ON ${show(on)}`);
        expect.soft(off.against).toBe(0);
        expect.soft(on.against).toBe(0);
        expect.soft(on.starts).toBeLessThanOrEqual(off.starts * 1.3);
        expect.soft(on.boosts).toBeGreaterThanOrEqual(off.boosts * 0.8);
        expect.soft(on.falls).toBe(0);
      }
    });
  }
});
