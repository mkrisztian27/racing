import { describe, expect, it, vi } from 'vitest';
import { cross, dot, length, sub, vec3 } from '@/core/math';
import { makeFrame, makeTrackPos } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { makeOvalDef } from '@/tracks/placeholder';

const oval = buildTrack(makeOvalDef('megacity', 'Test Oval', 'megacity'));

describe('buildTrack', () => {
  it('builds every registered track', () => {
    for (const def of Object.values(TRACK_DEFS)) {
      const t = buildTrack(def);
      expect(t.length).toBeGreaterThan(300);
      expect(t.grid).toHaveLength(8);
      expect(t.itemBoxes.length).toBeGreaterThan(0);
    }
  });

  it('gives an orthonormal, right-handed frame everywhere (r = t × n)', () => {
    const f = makeFrame();
    const c = vec3();
    for (let s = 0; s < oval.length; s += 7.3) {
      oval.frameAt(0, s, f);
      expect(length(f.t)).toBeCloseTo(1, 3);
      expect(length(f.n)).toBeCloseTo(1, 3);
      expect(length(f.r)).toBeCloseTo(1, 3);
      expect(Math.abs(dot(f.t, f.n))).toBeLessThan(1e-3);
      cross(c, f.t, f.n);
      expect(length(sub(c, c, f.r))).toBeLessThan(1e-3);
    }
  });

  it('closes the loop without a jump', () => {
    const a = makeFrame();
    const b = makeFrame();
    oval.frameAt(0, oval.length - 0.01, a);
    oval.frameAt(0, 0.01, b);
    expect(length(sub(vec3(), a.p, b.p))).toBeLessThan(0.1);
    expect(dot(a.t, b.t)).toBeGreaterThan(0.999);
  });

  it('round-trips world ↔ track coordinates', () => {
    const p = vec3();
    const at = makeTrackPos();
    for (const [s, d, h] of [
      [10, 0, 0],
      [123.4, 3.5, 0],
      [250, -4, 1.5],
      [oval.length - 3, 2, 0],
    ] as const) {
      oval.toWorld(0, s, d, h, p);
      oval.locate(0, s + 5, p, at);
      expect(at.s).toBeCloseTo(s, 1);
      expect(at.d).toBeCloseTo(d, 1);
      expect(at.h).toBeCloseTo(h, 1);
      oval.locateGlobal(p, at);
      expect(at.ribbon).toBe(0);
      expect(at.s).toBeCloseTo(s, 1);
    }
  });

  it('reports positive curvature for right-hand turns', () => {
    // The placeholder oval runs clockwise seen from above: both ends turn right.
    const f = makeFrame();
    let max = 0;
    let min = 0;
    for (let s = 0; s < oval.length; s += 2) {
      const c = oval.frameAt(0, s, f).curvature;
      max = Math.max(max, c);
      min = Math.min(min, c);
    }
    expect(max).toBeGreaterThan(1 / 60);
    expect(min).toBeGreaterThan(-1 / 200);
  });

  it('puts d > 0 on the right-hand side of the direction of travel', () => {
    const f = oval.frameAt(0, 20, makeFrame());
    const right = oval.toWorld(0, 20, 3, 0, vec3());
    expect(dot(sub(vec3(), right, f.p), f.r)).toBeCloseTo(3, 2);
  });

  it('places the grid behind the start line, pole first', () => {
    const slots = oval.grid;
    expect(slots).toHaveLength(8);
    for (let i = 0; i < slots.length; i++) {
      const behind = (((oval.startS - slots[i]!.s) % oval.length) + oval.length) % oval.length;
      expect(behind).toBeGreaterThan(0);
      expect(behind).toBeLessThan(60);
      if (i > 0) {
        const prev = (((oval.startS - slots[i - 1]!.s) % oval.length) + oval.length) % oval.length;
        expect(behind).toBeGreaterThanOrEqual(prev);
      }
    }
  });

  it('resolves features and item boxes onto the ribbon', () => {
    const kinds = oval.features.map((f) => f.type).sort();
    expect(kinds).toEqual(['boostPad', 'boostPad', 'gate', 'geyser', 'pillar', 'sweeper']);
    expect(oval.itemBoxes).toHaveLength(9);
    for (const f of oval.features) {
      expect(f.s).toBeGreaterThanOrEqual(0);
      expect(f.s).toBeLessThan(oval.length);
    }
  });

  it('draws a minimap inside the unit square', () => {
    const outline = oval.minimap.outlines[0]!;
    expect(outline.length).toBeGreaterThan(20);
    for (const v of outline) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    const [x, y] = oval.minimap.project(0, 50, 0, [0, 0]);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(1);
  });

  it('maps lap progress for the main ribbon onto itself', () => {
    expect(oval.mainS(0, 42)).toBeCloseTo(42, 5);
  });
});

describe('frameAt, the hottest call of the tick', () => {
  it('does not go through Math.hypot, which allocates on every call on V8', () => {
    const spy = vi.spyOn(Math, 'hypot');
    try {
      const f = makeFrame();
      for (let s = 0; s < oval.length; s += 7.3) oval.frameAt(0, s, f);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('tags and props', () => {
  it('exposes tagged control points and resolves set-piece props', () => {
    const def = makeOvalDef('megacity', 'Props', 'megacity');
    def.scenery = {
      seed: 7,
      props: [
        { kind: 'tower', at: { tag: 'turn1mid' }, d: 30, h: 2, scale: 2, params: { floors: 12 } },
        { kind: 'sign', at: { tag: 'start', m: 10 }, rot: 90 },
        { kind: 'moon', pos: [100, 300, -200] },
      ],
    };
    const track = buildTrack(def);
    expect(track.tags.get('start')).toEqual({ ribbon: 0, s: track.sOf({ tag: 'start' }) });
    expect(track.sOf({ tag: 'start', m: 30 })).toBeCloseTo(track.startS, 6);
    expect(track.tags.get('turn1mid')!.s).toBeGreaterThan(track.tags.get('turn1in')!.s);
    expect(track.tags.has('nope')).toBe(false);

    expect(track.props.length).toBe(3);
    const [tower, sign, moon] = track.props;
    const expected = track.toWorld(0, track.sOf({ tag: 'turn1mid' }), 30, 2, vec3());
    expect(tower!.pos.x).toBeCloseTo(expected.x, 6);
    expect(tower!.pos.y).toBeCloseTo(expected.y, 6);
    expect(tower!.pos.z).toBeCloseTo(expected.z, 6);
    expect(tower!.scale).toBe(2);
    expect(tower!.params.floors).toBe(12);
    // a quarter turn clockwise (seen from above) faces the road's right-hand side
    const F = track.frameAt(0, track.sOf({ tag: 'start', m: 10 }), makeFrame());
    expect(sign!.fwd.x).toBeCloseTo(F.r.x, 6);
    expect(sign!.fwd.z).toBeCloseTo(F.r.z, 6);
    expect(sign!.right.x).toBeCloseTo(-F.t.x, 6);
    expect(sign!.right.z).toBeCloseTo(-F.t.z, 6);
    expect(F.r.x).toBeGreaterThan(0.99);
    expect(moon!.ribbon).toBe(-1);
    expect(moon!.pos.y).toBe(300);
  });
});
