import { describe, expect, it } from 'vitest';
import type { TrackDef } from '@/core/track';
import { bakedTrack, sampleAt } from '@/sim/ai/line';
import { cornerSpeed, speedProfiles } from '@/sim/ai/profile';
import { buildTrack } from '@/sim/track/build';
import { KART, TOP_SPEED } from '@/sim/tuning';
import { AI } from '@/sim/tuning-ai';
import { TRACK_DEFS } from '@/tracks';
import { makeOvalDef } from '@/tracks/placeholder';

/** A tight stadium with no features: corners sharp enough to need the brake and a drift. */
function tightOval(): TrackDef {
  const def = makeOvalDef('megacity', 'Tight', 'megacity', {
    straight: 200,
    radius: 24,
    halfWidth: 8,
    bank: 0,
    rise: 0,
  });
  return { ...def, features: [], main: { points: def.main.points } };
}

const tracks = [
  ['oval', buildTrack(makeOvalDef('megacity', 'Oval', 'megacity'))] as const,
  ['tight', buildTrack(tightOval())] as const,
  ...Object.values(TRACK_DEFS).map((def) => [def.id as string, buildTrack(def)] as const),
];

describe.each(tracks)('racing line on %s', (_name, track) => {
  const baked = bakedTrack(track);

  it('is baked once per track', () => {
    expect(bakedTrack(track)).toBe(baked);
    expect(baked.ribbons).toHaveLength(track.ribbons.length);
  });

  it('stays inside the road with a margin', () => {
    for (const rb of baked.ribbons) {
      const rt = track.ribbons[rb.index]!;
      for (let i = 0; i < rb.n; i++) {
        const room = Math.max(0, rt.halfWidth[i]! - KART.radius - AI.wallMargin);
        expect(Math.abs(rb.d[i]!)).toBeLessThanOrEqual(room + 1e-4);
        expect(Number.isFinite(rb.curv[i]!)).toBe(true);
      }
    }
  });

  it('is smooth: it crosses the road gently and never kinks', () => {
    // Through an S-bend the line runs from one wall to the other. On the real layouts that
    // crossing reaches 1.08 m per 2 m sample (megacity chicane, s = 1122) and 1.04 m (Halo
    // Station glass tube, s = 344): a diagonal, each step within 0.2 m of the one before, not a
    // jump. What must not happen is a kink, a step that differs sharply from its neighbours.
    for (const rb of baked.ribbons) {
      const last = rb.closed ? rb.n : rb.n - 1;
      for (let i = 0; i < last; i++) {
        const before = rb.d[(i - 1 + rb.n) % rb.n]!;
        const here = rb.d[i]!;
        const after = rb.d[(i + 1) % rb.n]!;
        expect(Math.abs(after - here)).toBeLessThan(0.65 * rb.step);
        if (rb.closed || i > 0) expect(Math.abs(before - 2 * here + after)).toBeLessThan(0.17 * rb.step);
      }
    }
  });

  it('keeps clear of pillars', () => {
    for (const f of track.features) {
      if (f.type !== 'pillar') continue;
      const rb = baked.ribbons[f.ribbon]!;
      const gap = Math.abs(sampleAt(rb.d, rb, f.s) - f.d);
      expect(gap).toBeGreaterThanOrEqual(f.radius + KART.radius + AI.hazardMargin - 0.05);
    }
  });

  it('never plans a speed above the corner limit, and brakes in time', () => {
    const vmax = TOP_SPEED.race;
    const profiles = speedProfiles(track, vmax);
    expect(speedProfiles(track, vmax)).toBe(profiles);
    baked.ribbons.forEach((rb, r) => {
      const p = profiles[r]!;
      const last = rb.closed ? rb.n : rb.n - 1;
      for (let i = 0; i < rb.n; i++) {
        const radius = 1 / Math.max(1e-6, Math.abs(rb.curv[i]!));
        const physical = Math.min(vmax * AI.profileCap, cornerSpeed(radius, vmax));
        expect(p.grip[i]!).toBeLessThanOrEqual(p.limit[i]! + 1e-3);
        expect(p.grip[i]!).toBeLessThanOrEqual(physical + 1e-3);
        expect(p.drift[i]!).toBeLessThanOrEqual(p.limit[i]! * AI.driftCornerGain + 1e-3);
        expect(p.grip[i]!).toBeGreaterThan(3);
      }
      for (let i = 0; i < last; i++) {
        // Slowing from one sample to the next never needs more than the planned braking.
        for (const v of [p.grip, p.drift]) {
          const a = v[i]!;
          const b = v[(i + 1) % rb.n]!;
          expect((a * a - b * b) / (2 * rb.step)).toBeLessThanOrEqual(AI.brakeDecel + 0.01);
        }
      }
    });
  });
});

describe('racing line shape', () => {
  const track = buildTrack(tightOval());
  const baked = bakedTrack(track);
  const main = baked.ribbons[0]!;
  const rt = track.main;

  it('cuts to the inside at the apex and runs wide on the way in and out', () => {
    // Both ends turn right, so the apex is where the ribbon's own curvature peaks.
    let apex = 0;
    for (let i = 0; i < rt.n; i++) if (rt.curvature[i]! > rt.curvature[apex]!) apex = i;
    expect(main.d[apex]!).toBeGreaterThan(2);
    let widest = Infinity;
    for (let i = 0; i < main.n; i++) widest = Math.min(widest, main.d[i]!);
    expect(widest).toBeLessThan(-2);
  });

  it('is shorter than the centre line without tightening the corners much', () => {
    let lineMax = 0;
    let centreMax = 0;
    let length = 0;
    for (let i = 0; i < main.n; i++) {
      lineMax = Math.max(lineMax, Math.abs(main.curv[i]!));
      centreMax = Math.max(centreMax, Math.abs(rt.curvature[i]!));
      length += rt.step * (1 - rt.curvature[i]! * main.d[i]!);
    }
    expect(length).toBeLessThan(rt.length - 20);
    expect(lineMax).toBeLessThan(centreMax * 1.3);
  });

  it('marks the corners as drift zones in the direction of the turn and leaves the straights alone', () => {
    const zones = speedProfiles(track, TOP_SPEED.race)[0]!.zones;
    let zone = 0;
    for (let i = 0; i < main.n; i++) {
      if (zones[i] !== 0) {
        zone++;
        expect(zones[i]).toBe(1);
        // Inside a zone the line needs more turning than the least a drift can give.
        expect(main.curv[i]!).toBeGreaterThan(1 / 70);
      }
    }
    expect(zone * main.step).toBeGreaterThan(50);
    expect(zone).toBeLessThan(main.n / 2);
  });

  it('plans slower corners than straights, and a higher limit for drifting', () => {
    const p = speedProfiles(track, TOP_SPEED.race)[0]!;
    let slowest = Infinity;
    let fastest = 0;
    let driftGain = 0;
    for (let i = 0; i < main.n; i++) {
      slowest = Math.min(slowest, p.grip[i]!);
      fastest = Math.max(fastest, p.grip[i]!);
      driftGain = Math.max(driftGain, p.drift[i]! - p.grip[i]!);
    }
    expect(fastest).toBeGreaterThan(TOP_SPEED.race);
    expect(slowest).toBeLessThan(fastest);
    expect(driftGain).toBeGreaterThan(0.5);
  });
});
