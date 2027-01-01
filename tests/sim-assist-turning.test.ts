/**
 * Steering help (src/sim/assist.ts) and a player who is turning on purpose: round after ending up
 * the wrong way.
 */
import { describe, expect, it } from 'vitest';
import { makeFrame } from '@/core/track';
import type { SpeedClass, TrackId } from '@/core/types';
import { input, makeWorld, placeKart, skipCountdown } from './helpers/bot';
import { withHelp } from './sim-assist-kit';
import { TRACK_IDS, trackOf, type Driver } from './track-drive-kit';

const frame = makeFrame();

/** How far the kart faces along the road: 1 with the track, -1 against it. */
function facing(world: ReturnType<typeof makeWorld>): number {
  const k = world.karts[0]!;
  const t = world.track.frameAt(k.at.ribbon, k.at.s, frame).t;
  return k.fwd.x * t.x + k.fwd.y * t.y + k.fwd.z * t.z;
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
  const world = makeWorld(track, { karts: 1, speed });
  skipCountdown(world);
  const out = input();
  for (let s = 20; s < track.length; s += 60) {
    for (const d of [-3, 0, 3]) {
      for (const side of [-1, 1] as const) {
        const k = placeKart(world, 0, { s, d, angle: Math.PI - side * 0.05, speed: 6 });
        k.respawnT = 0;
        k.spinT = 0;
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
