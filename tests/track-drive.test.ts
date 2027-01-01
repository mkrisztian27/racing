/**
 * The jumps and the open edges of the three tracks, driven on the real physics: every gap is
 * cleared with margin, nobody overshoots, a fall never locks a kart out, and the rescue puts a
 * kart back on its own road, facing forward, a few seconds poorer.
 */
import { describe, expect, it } from 'vitest';
import { hitKart } from '@/sim/actions';
import { BOOST, TOP_SPEED } from '@/sim/tuning';
import { botInput, input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { EDGE_OPEN, makeFrame, SURF_LAUNCH } from '@/core/track';
import type { TrackId } from '@/core/types';
import {
  edgeFall,
  fallThenRetry,
  PILOT_BY_WEIGHT,
  trackOf,
  tryJump,
  WEIGHTS,
  type JumpSpec,
} from './track-drive-kit';

const mega = trackOf('megacity');
const orb = trackOf('orbital');
const canyon = trackOf('alien');

const rooftop: JumpSpec = {
  id: 'megacity',
  from: mega.sOf({ tag: 'ramp', m: -4 }),
  until: mega.sOf({ tag: 'sBend', m: 40 }),
  gapFrom: mega.sOf({ tag: 'lip' }),
  gapTo: mega.sOf({ tag: 'landing' }),
};
const hull: JumpSpec = {
  id: 'orbital',
  from: orb.sOf({ tag: 'jumpRamp', m: -4 }),
  until: orb.sOf({ tag: 'cargo' }),
  gapFrom: orb.sOf({ tag: 'jumpLip', m: 2.6 }),
  gapTo: orb.sOf({ tag: 'jumpLand', m: -0.5 }),
};
const crest: JumpSpec = {
  id: 'alien',
  from: canyon.sOf({ tag: 'valleyCrest', m: -12 }),
  until: canyon.sOf({ tag: 'valleyOut' }),
  gapFrom: canyon.sOf({ tag: 'valleyCrest', m: -3 }),
  gapTo: canyon.sOf({ tag: 'valleyCrest', m: -3 }),
};

/** Slowest plain top speed in the game: a light pilot in the cruise class (24 × 0.98). */
const SLOWEST_TOP = 23.5;
/** Fastest boosted speed: a heavy pilot with Overclock on a turbo in the hyper class (34 × 1.02 × 1.03 × 1.3). */
const FASTEST = 46;

describe.each([
  { name: 'Neon Heights rooftop jump', spec: rooftop, lanes: [0, -6.5, 6.5] },
  { name: 'Halo Station hull jump', spec: hull, lanes: [0, -5.5, 5.5] },
])('$name', ({ spec, lanes }) => {
  it('drops a kart that crawls into the gap', () => {
    expect(tryJump(spec, { speed: 8 }).fell).toBe(true);
  });

  it('is cleared well below the slowest top speed, in every lane, by every weight', () => {
    for (const weight of WEIGHTS)
      for (const d of lanes) {
        const r = tryJump(spec, { speed: SLOWEST_TOP - 4, d, pilot: PILOT_BY_WEIGHT[weight] });
        expect(r.fell, `${weight} d ${d}`).toBe(false);
        expect(r.landS, `${weight} d ${d}`).toBeGreaterThan(spec.gapTo);
      }
  });

  it('is a clean landing at the slowest top speed, not a rescue by the capture rule', () => {
    for (const d of lanes) {
      const r = tryJump(spec, { speed: SLOWEST_TOP, d, pilot: 'pix' });
      expect(r.fell).toBe(false);
      expect(r.captured).toBe(false);
      expect(r.landS - spec.gapTo).toBeGreaterThan(4);
    }
  });

  it('lets go of the kart at the lip, so a trick pays out on landing', () => {
    const r = tryJump(spec, { speed: SLOWEST_TOP, trick: true });
    expect(r.jumped).toBe(true);
    expect(r.tricked).toBe(true);
  });

  it('survives a driver who holds the steering over in the air', () => {
    for (const airSteer of [-1, 1])
      for (const speed of [SLOWEST_TOP, 30])
        expect(tryJump(spec, { speed, airSteer, speedClass: 'race' }).fell, `steer ${airSteer} at ${speed}`).toBe(false);
  });
});

describe('the fastest kart over each jump', () => {
  const frame = makeFrame();

  it('lands on the walled landing roof of Neon Heights, short of the S-bend', () => {
    for (const d of [0, -6.5, 6.5]) {
      const r = tryJump(rooftop, { speed: FASTEST, d, pilot: 'rook', speedClass: 'hyper' });
      expect(r.fell).toBe(false);
      expect(r.landS).toBeLessThan(mega.sOf({ tag: 'sBend' }) + 4);
      mega.frameAt(0, r.landS, frame);
      expect(frame.edgeL === EDGE_OPEN || frame.edgeR === EDGE_OPEN).toBe(false);
    }
  });

  it('comes down on Halo Station before the open-edged sweep begins', () => {
    const hullS = orb.sOf({ tag: 'hull' });
    for (const speed of [40, 44, FASTEST])
      for (const d of [0, -5.5, 5.5]) {
        const r = tryJump(hull, { speed, d, pilot: 'rook', speedClass: 'hyper' });
        expect(r.landS, `v ${speed} d ${d}`).toBeLessThan(hullS + 6);
        orb.frameAt(0, r.landS, frame);
        expect(frame.edgeL === EDGE_OPEN || frame.edgeR === EDGE_OPEN, `v ${speed} d ${d}`).toBe(false);
      }
    // the sweep after the landing is makeable at the pad speed of the fastest class, and the rail
    // on its outside keeps even a kart held at turbo speed all the way round on the road
    for (const speed of [42, 44, 45, FASTEST])
      for (const pilot of ['rook', 'nova', 'pix'] as const)
        for (const d of [0, -5.5, 5.5]) {
          const r = tryJump(hull, { speed, d, pilot, speedClass: 'hyper' });
          expect(r.fell, `v ${speed} d ${d} ${pilot}`).toBe(false);
        }
  });

  it('never leaves the road off the Glowmoss crest: a hop at most, with walls either side', () => {
    for (const speed of [6, 16, SLOWEST_TOP, 30, 38, FASTEST])
      for (const d of [0, -4.5, 4.5]) {
        const r = tryJump(crest, { speed, d, speedClass: speed > 31 ? 'hyper' : 'race' });
        expect(r.fell, `v ${speed} d ${d}`).toBe(false);
      }
  });
});

describe('no soft-lock: fall, rescue, pedal down', () => {
  it.each([
    { name: 'Neon Heights', spec: { ...rooftop, from: rooftop.from - 10 } },
    { name: 'Halo Station', spec: { ...hull, from: hull.from - 10 } },
  ])('$name: the first retry clears the gap for every weight and class', ({ spec }) => {
    for (const weight of WEIGHTS)
      for (const speedClass of ['cruise', 'hyper'] as const)
        for (const crawl of [3, 10]) {
          const r = fallThenRetry(spec, crawl, PILOT_BY_WEIGHT[weight], speedClass);
          const label = `${weight} ${speedClass} crawl ${crawl}`;
          expect(r.falls, label).toBe(1);
          expect(r.cleared, label).toBe(true);
          // the drone sets the kart down before the whole ramp, never on it
          expect(spec.gapFrom - r.respawnS, label).toBeGreaterThan(15);
          expect(r.lost, label).toBeGreaterThan(2);
          expect(r.lost, label).toBeLessThan(6);
        }
  });

  it('never remembers a safe place on a launch ramp', () => {
    const frame = makeFrame();
    for (const spec of [rooftop, hull]) {
      const track = trackOf(spec.id);
      // the launch span reaches back far enough that a standing start from before it clears the gap
      track.frameAt(0, spec.gapFrom - 12, frame);
      expect(frame.surface & SURF_LAUNCH).not.toBe(0);
    }
  });
});

describe('rescue from the open edges', () => {
  const frame = makeFrame();

  function openStretch(id: TrackId): { from: number; to: number } {
    const track = trackOf(id);
    let from = NaN;
    let to = NaN;
    for (let s = 0; s < track.length; s += 2) {
      track.frameAt(0, s, frame);
      if (frame.edgeL !== EDGE_OPEN && frame.edgeR !== EDGE_OPEN) continue;
      if (Number.isNaN(from)) from = s;
      to = s;
    }
    return { from, to };
  }

  it.each(['megacity', 'orbital', 'alien'] as const)('%s: back on the road, facing forward, 2 to 5 s poorer', (id) => {
    const track = trackOf(id);
    const { from, to } = openStretch(id);
    let falls = 0;
    for (let s = from - 8; s + 12 < to - 4; s += 15) {
      track.frameAt(0, s, frame);
      if (frame.surface & SURF_LAUNCH) continue;
      for (const side of [-1, 1] as const)
        for (const wrongWay of [false, true]) {
          const r = edgeFall(id, s, side, wrongWay);
          if (!r.fell) continue;
          falls++;
          const label = `${id} s ${s.toFixed(0)} side ${side} wrongWay ${wrongWay}`;
          const half = track.frameAt(0, r.s, frame).halfWidth;
          expect(r.ribbon, label).toBe(0);
          expect(Math.abs(r.d), label).toBeLessThanOrEqual(half - 2);
          expect(r.facing, label).toBeGreaterThan(0.95);
          // never set down further on than where the kart left the road
          expect(r.s, label).toBeLessThan(s + 12 + 5);
          expect(r.lost, label).toBeGreaterThan(1.8);
          expect(r.lost, label).toBeLessThan(5.5);
          expect(r.hazard, label).toBeGreaterThan(8);
        }
    }
    // (Halo Station is open on one side only: half as many ways to fall)
    expect(falls).toBeGreaterThan(id === 'orbital' ? 3 : 5);
  });
});

describe('a kart spun on the run-up to the Neon Heights jump', () => {
  const lip = mega.sOf({ tag: 'lip' });

  /** Drives from `back` metres before the lip, pedal down; `spin` hits the kart with an item first. */
  function attempt(speedClass: 'cruise' | 'race' | 'hyper', back: number, speed: number, spin: boolean): boolean {
    const world = makeWorld(mega, { karts: 1, speed: speedClass });
    skipCountdown(world);
    const k = placeKart(world, 0, { s: lip - back, d: 0, speed });
    k.lastSafe.s = lip - 90;
    if (spin) expect(hitKart(world, k, 'comet', -1)).toBe(true);
    const out = input();
    for (let i = 0; i < seconds(8) && k.at.s < lip + 30; i++) {
      botInput(world, 0, out);
      out.brake = 0;
      out.throttle = 1;
      world.setInput(0, out);
      world.step();
      if (world.drainEvents().some((e) => e.type === 'fall')) return false;
    }
    return k.at.s > lip + 30;
  }

  it('is carried over the gap wherever it was hit: a hit is not also a fall', () => {
    // hit 12 to 28 m before the lip, a kart used to reach the gap at 8 to 15 m/s and drop into it
    for (const speedClass of ['cruise', 'race', 'hyper'] as const)
      for (let back = 2; back <= 44; back += 2) {
        const pad = TOP_SPEED[speedClass] * BOOST.pad;
        expect(attempt(speedClass, back, pad, true), `${speedClass}, hit ${back} m before the lip`).toBe(true);
      }
  });

  it('clears the gap from a standstill anywhere on the ramp up to 4 m from the lip', () => {
    for (const speedClass of ['cruise', 'hyper'] as const)
      for (let back = 4; back <= 18; back += 2)
        expect(attempt(speedClass, back, 0, false), `${speedClass}, stopped ${back} m before the lip`).toBe(true);
  });
});

