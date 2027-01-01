/**
 * Steering help (src/sim/assist.ts): the phone player who steers late and too much stays on the
 * road with it, and a driver who keeps to the road does not feel it.
 */
import { describe, expect, it } from 'vitest';
import { EDGE_JUNCTION, makeFrame } from '@/core/track';
import { steerHelp } from '@/sim/assist';
import { beginnerRun, phonePlayer, STAND_INS, toddler } from './sim-beginner-kit';
import { input, makeWorld, placeKart, skipCountdown } from './helpers/bot';
import { sensibleDriver, TRACK_IDS, trackOf, type Driver } from './track-drive-kit';

function helped(drive: Driver): Driver {
  return (world, kart, out) => {
    drive(world, kart, out);
    steerHelp(world, kart, out);
  };
}

STAND_INS.phoneHelped = (seed) => helped(phonePlayer(seed));
STAND_INS.toddlerHelped = (seed) => helped(toddler(seed));
STAND_INS.sensibleHelped = () => helped(sensibleDriver());

describe('steering help', () => {
  it.each(TRACK_IDS)('%s: the phone player falls off less with it, and is no slower', (track) => {
    let plain = 0;
    let withHelp = 0;
    let plainTime = 0;
    let helpTime = 0;
    for (const seed of [1, 2, 3]) {
      const a = beginnerRun({ track, driver: 'phone', seed }).report;
      const b = beginnerRun({ track, driver: 'phoneHelped', seed }).report;
      expect(b.finished, b.label).toBe(true);
      plain += a.falls;
      withHelp += b.falls;
      plainTime += a.time;
      helpTime += b.time;
    }
    expect(withHelp, `rescues ${plain} -> ${withHelp}, time ${plainTime.toFixed(0)} -> ${helpTime.toFixed(0)} s`).toBeLessThanOrEqual(Math.floor(plain / 3));
    expect(helpTime).toBeLessThanOrEqual(plainTime * 1.02);
  });

  it.each(TRACK_IDS)('%s: a toddler gets round sooner with it', (track) => {
    const a = beginnerRun({ track, driver: 'toddler', seed: 1 }).report;
    const b = beginnerRun({ track, driver: 'toddlerHelped', seed: 1 }).report;
    expect(b.finished, b.label).toBe(true);
    expect(b.time, `${a.time} -> ${b.time} s`).toBeLessThan(a.time);
  });

  it.each(TRACK_IDS)('%s: a driver who keeps to the road loses nothing to it', (track) => {
    const a = beginnerRun({ track, driver: 'sensible' }).report;
    const b = beginnerRun({ track, driver: 'sensibleHelped' }).report;
    expect(b.finished).toBe(true);
    expect(b.falls).toBe(0);
    expect(b.time, `${a.time} -> ${b.time} s`).toBeLessThanOrEqual(a.time * 1.02);
  });

  it('leaves the steering alone in the middle of the road, and on the way into a shortcut', () => {
    const world = skipCountdown(makeWorld(trackOf('megacity'), { karts: 1 }));
    world.step(); // GO
    placeKart(world, 0, { s: 120, d: 0, speed: 25 });
    for (const steer of [-1, -0.3, 0, 0.6, 1]) expect(steerHelp(world, 0, input({ steer, throttle: 1 })).steer).toBe(steer);
    // heading for the wall at the same place, it does answer
    placeKart(world, 0, { s: 120, d: 6, angle: 0.5, speed: 25 });
    expect(steerHelp(world, 0, input({ steer: 1, throttle: 1 })).steer).toBeLessThan(0);
    // at the mouth of the shortcut the edge is a way in, not a wall
    const track = world.track;
    const br = track.ribbons[1]!;
    const f = makeFrame();
    let at = -1;
    let side = 0;
    for (let s = br.mainFrom - 30; s < br.mainFrom + 60 && at < 0; s += 2) {
      track.frameAt(0, s, f);
      if (f.edgeL === EDGE_JUNCTION || f.edgeR === EDGE_JUNCTION) {
        at = s + 2;
        side = f.edgeR === EDGE_JUNCTION ? 1 : -1;
      }
    }
    expect(at).toBeGreaterThan(0);
    const half = track.frameAt(0, at, f).halfWidth;
    placeKart(world, 0, { s: at, d: side * (half - 1), angle: side * 0.4, speed: 25 });
    expect(steerHelp(world, 0, input({ steer: side, throttle: 1 })).steer).toBe(side);
  });

  it('turns a kart that points back up the track the racing way', () => {
    const world = skipCountdown(makeWorld(trackOf('megacity'), { karts: 1 }));
    world.step(); // GO
    placeKart(world, 0, { s: 120, d: 0, angle: 2.6, speed: 5 });
    // pointing back and to the right: the short way round to the racing direction is to the left
    expect(steerHelp(world, 0, input({ steer: 0, throttle: 1 })).steer).toBeLessThan(-0.8);
  });
});
