/**
 * People who cannot play (see tests/sim-beginner-kit.ts) must never be trapped: whatever they hold
 * down, they get round the track, the rescue drone never drops them twice at one spot, and nothing
 * they do earns a lap they did not drive.
 */
import { describe, expect, it } from 'vitest';
import { EDGE_OPEN, makeFrame } from '@/core/track';
import { RACE } from '@/sim/tuning';
import { input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { beginnerRun, faults, PEDAL_DOWN, type Report } from './sim-beginner-kit';
import { SPEEDS, TRACK_IDS, trackOf } from './track-drive-kit';

function clean(r: Report): void {
  expect(faults(r), r.label).toEqual([]);
}

describe('holding the pedal down always gets somewhere', () => {
  it.each(TRACK_IDS)('on %s every pedal-down stand-in finishes three laps, alone, in race class', (track) => {
    for (const driver of PEDAL_DOWN) {
      const r = beginnerRun({ track, driver }).report;
      clean(r);
      expect(r.finished, r.label).toBe(true);
      // 50 m of new ground in every 30 s with the pedal down
      expect(r.worst30, `${r.label} at ${JSON.stringify(r.worst30At)}`).toBeGreaterThanOrEqual(50);
    }
  });
});

describe('in the pack', () => {
  it('a kart held on full lock from the grid of Halo Station does not circle on the spot', () => {
    // seed 1 against Hard: bumped off its line at the start it went round in circles for 52 s
    for (const driver of ['left', 'right']) {
      const r = beginnerRun({ track: 'orbital', driver, cpu: 'hard', seed: 1 }).report;
      clean(r);
      expect(r.longestStall, r.label).toBeLessThan(15);
      expect(r.worst30, r.label).toBeGreaterThanOrEqual(50);
      expect(r.finished, r.label).toBe(true);
    }
  });
});

describe('a toddler at the controls', () => {
  it.each(SPEEDS)('finishes Neon Heights in %s class inside eight minutes', (speed) => {
    for (const seed of [1, 2, 3]) {
      const r = beginnerRun({ track: 'megacity', driver: 'toddler', speed, seed, pilot: seed === 2 ? 'rook' : 'pix' }).report;
      clean(r);
      expect(r.finished, r.label).toBe(true);
    }
  });

  it.each(['orbital', 'alien'] as const)('keeps getting on round %s: never a minute without new ground, two laps in eight minutes', (track) => {
    for (const seed of [1, 2, 3]) {
      const r = beginnerRun({ track, driver: 'toddler', seed, speed: seed === 3 ? 'cruise' : 'race' }).report;
      clean(r);
      expect(r.longestStall, r.label).toBeLessThan(60);
      expect(r.laps, r.label).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('the phone player: auto-accelerate, steering late and too much', () => {
  it.each(TRACK_IDS)('finishes three laps of %s in race class', (track) => {
    for (const seed of [1, 2, 3]) {
      const r = beginnerRun({ track, driver: 'phone', seed }).report;
      clean(r);
      expect(r.finished, r.label).toBe(true);
      expect(r.time, r.label).toBeLessThan(240);
    }
  });
});

describe('laps are driven, not found', () => {
  it.each(TRACK_IDS)('on %s turning back, reversing from the grid and backing up mid-race never earn a lap', (track) => {
    for (const driver of ['wrongWay', 'reverser']) {
      const r = beginnerRun({ track, driver }).report;
      clean(r); // the watcher counts sectors driven against laps credited
      expect(r.laps, r.label).toBeGreaterThanOrEqual(2);
    }
  });

  it.each(TRACK_IDS)('on %s every stand-in started at the mouth of the shortcut gets out of it and round', (track) => {
    for (const driver of ['pedal', 'left', 'right', 'weave', 'toddler', 'hugger', 'phone', 'wrongWay', 'reverser']) {
      const r = beginnerRun({ track, driver, branch: 1, limit: 240 }).report;
      clean(r);
      expect(r.laps, r.label).toBeGreaterThanOrEqual(1);
      if (driver !== 'toddler' && driver !== 'wrongWay' && driver !== 'reverser')
        expect(r.worst30, r.label).toBeGreaterThanOrEqual(50);
    }
  });
});

describe('with seven Hard computer drivers and their items', () => {
  it.each(TRACK_IDS)('on %s the stand-ins get round all the same, and so do the computer drivers', (track) => {
    for (const driver of ['left', 'weave', 'toddler', 'phone', 'idleMid']) {
      const run = beginnerRun({ track, driver, cpu: 'hard', seed: 2 });
      const r = run.report;
      clean(r);
      expect(r.finished, r.label).toBe(true);
      expect(run.cpuFinished, r.label).toBe(7);
    }
  });
});

describe('nobody at the controls', () => {
  it.each(TRACK_IDS)('on %s an idle kart on the grid holds nobody up, and the race ends without it', (track) => {
    const run = beginnerRun({ track, driver: 'idle', cpu: 'normal', seed: 3, limit: 480 });
    const r = run.report;
    clean(r);
    expect(run.cpuFinished).toBe(7);
    const last = Math.max(...run.world.karts.filter((k) => k.finished).map((k) => k.finishTime));
    // the seven are not slowed by more than a few seconds by the parked kart (they lap in 40-50 s)
    expect(last).toBeLessThan(200);
    // design 6.4 ends a race when the people have finished; nobody being there must end it too
    expect(run.world.phase).toBe('over');
    expect(run.world.time).toBeLessThan(last + RACE.abandonTime + 2);
    const results = run.world.results();
    expect(results[7]!.human).toBe(true);
    expect(results[7]!.finished).toBe(false);
  });

  it('a slow player who is still getting on is never cut off', () => {
    // the toddler takes about five minutes on Neon Heights; the computer drivers are home in two and a half
    const run = beginnerRun({ track: 'megacity', driver: 'toddler', cpu: 'easy', seed: 1 });
    expect(run.report.finished, run.report.label).toBe(true);
    expect(run.report.time).toBeGreaterThan(200);
  });

  it('a race with only people in it, none of them driving, ends too', () => {
    const run = beginnerRun({ track: 'megacity', driver: 'idle', limit: 200 });
    expect(run.world.phase).toBe('over');
    expect(run.world.time).toBeLessThan(RACE.abandonTime + 1);
  });
});

describe('falling off at the same place again', () => {
  const frame = makeFrame();

  it.each(TRACK_IDS)('%s: however long the driver dithers in between, the second fall is carried past the open stretch', (id) => {
    const track = trackOf(id);
    // the first place on the main road with an open edge
    let open = -1;
    for (let s = 0; s < track.length && open < 0; s += 2) {
      const f = track.frameAt(0, s, frame);
      if (f.edgeL === EDGE_OPEN || f.edgeR === EDGE_OPEN) open = s;
    }
    expect(open).toBeGreaterThan(0);
    const side = track.frameAt(0, open + 8, frame).edgeR === EDGE_OPEN ? 1 : -1;
    const world = skipCountdown(makeWorld(track, { karts: 1 }));
    const k = placeKart(world, 0, { s: open - 30, d: 0, speed: 10 });
    k.lastSafe.s = open - 30;
    k.lastSafe.d = 0;
    const setDowns: number[] = [];
    const out = input();
    let waitUntil = 0;
    for (let i = 0; i < seconds(120) && setDowns.length < 2; i++) {
      out.throttle = 0;
      out.steer = 0;
      if (world.time >= waitUntil) {
        // drive up to the open stretch, then straight over the side
        out.throttle = 1;
        const f = track.frameAt(k.at.ribbon, k.at.s, frame);
        const onOpen = (side > 0 ? f.edgeR : f.edgeL) === EDGE_OPEN;
        out.steer = onOpen ? side : Math.max(-1, Math.min(1, -k.at.d * 0.3));
      }
      world.setInput(0, out);
      const carried = k.respawnT > 0;
      world.step();
      world.drainEvents();
      if (carried && k.respawnT <= 0) {
        setDowns.push(k.at.s);
        // puts the device down for twenty seconds before trying again
        waitUntil = world.time + 20;
      }
    }
    expect(setDowns.length).toBe(2);
    const f = track.frameAt(0, setDowns[1]!, frame);
    expect(f.edgeL, `set down at ${setDowns[1]!.toFixed(0)}`).not.toBe(EDGE_OPEN);
    expect(f.edgeR, `set down at ${setDowns[1]!.toFixed(0)}`).not.toBe(EDGE_OPEN);
    expect(setDowns[1]!).toBeGreaterThan(setDowns[0]! + 20);
  });
});
