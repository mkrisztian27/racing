import { describe, expect, it } from 'vitest';
import { GRADES, LOW_GLOW_PLAN, TIER_PLANS, bufferSize, layoutChain, planFor } from './config';

describe('tier plans', () => {
  it('Low has no chain by default, only the overlay quad', () => {
    const plan = planFor('low');
    expect(plan.chain).toBe(false);
    expect(plan.overlay).toBe(true);
    expect(layoutChain(plan, 1280, 720, 1)).toMatchObject({ bloom: [], streak: null, passes: 1 });
  });

  it('Low can drop the overlay too, or opt into the small glow chain', () => {
    expect(layoutChain(planFor('low', { lowOverlay: false }), 1280, 720, 1).passes).toBe(0);
    const glow = planFor('low', { lowGlow: true });
    expect(glow).toBe(LOW_GLOW_PLAN);
    expect(glow.blurTaps).toBe(0);
    const layout = layoutChain(glow, 1280, 720, 1);
    expect(layout.bloom).toEqual([
      { width: 320, height: 180 },
      { width: 160, height: 90 },
    ]);
    expect(layout.passes).toBe(4);
  });

  it('Medium: quarter-resolution bloom with three levels inside its budget', () => {
    const layout = layoutChain(planFor('medium'), 1280, 720, 1);
    expect(layout.bloom).toEqual([
      { width: 320, height: 180 },
      { width: 160, height: 90 },
      { width: 80, height: 45 },
    ]);
    expect(layout.streak).toBeNull();
    expect(layout.passes).toBe(6);
    // the budget: one pass over the screen plus four over a quarter-resolution buffer
    expect(layout.screenAreas).toBeLessThanOrEqual(1 + 4 / 16);
  });

  it('High: half-resolution bloom with five levels, streaks and multisampling', () => {
    const plan = planFor('high');
    const layout = layoutChain(plan, 1280, 720, 1);
    expect(layout.bloom).toEqual([
      { width: 640, height: 360 },
      { width: 320, height: 180 },
      { width: 160, height: 90 },
      { width: 80, height: 45 },
      { width: 40, height: 23 },
    ]);
    expect(layout.streak).toEqual({ width: 160, height: 180 });
    expect(layout.passes).toBe(12);
    expect(plan.samples).toBeGreaterThan(0);
    expect(layout.screenAreas).toBeLessThan(2);
  });

  it('every tier is cheaper than the one above it', () => {
    const cost = (q: 'low' | 'medium' | 'high'): number => layoutChain(planFor(q), 1280, 720, 1).screenAreas;
    expect(cost('low')).toBeLessThanOrEqual(cost('medium'));
    expect(cost('medium')).toBeLessThan(cost('high'));
    expect(TIER_PLANS.medium.blurTaps).toBeLessThan(TIER_PLANS.high.blurTaps);
  });

  it('can leave the speed lines to another module', () => {
    expect(planFor('high').speedLines).toBe(true);
    expect(planFor('high', { speedLines: false }).speedLines).toBe(false);
    expect(planFor('low', { speedLines: false })).toBe(TIER_PLANS.low);
  });

  it('overrides the multisampling only where there is a buffer to multisample', () => {
    expect(planFor('medium', { samples: 2 }).samples).toBe(2);
    expect(planFor('low', { samples: 4 }).samples).toBe(0);
    expect(planFor('medium', { samples: -3 }).samples).toBe(0);
    expect(planFor('medium', { samples: { medium: 2 } }).samples).toBe(2);
    expect(planFor('high', { samples: { medium: 2 } }).samples).toBe(TIER_PLANS.high.samples);
  });
});

describe('buffer sizes', () => {
  it('rounds the drawing buffer like WebGLRenderer.setSize', () => {
    expect(bufferSize(375, 667, 1.5)).toEqual({ width: 562, height: 1000 });
    expect(bufferSize(0, 0, 1)).toEqual({ width: 1, height: 1 });
    expect(bufferSize(100, 50, Number.NaN)).toEqual({ width: 100, height: 50 });
  });

  it('follows the pixel ratio', () => {
    const layout = layoutChain(planFor('medium'), 640, 360, 1.5);
    expect(layout.screen).toEqual({ width: 960, height: 540 });
    expect(layout.bloom[0]).toEqual({ width: 240, height: 135 });
  });

  it('stops adding levels when they would get too small, and never makes an empty buffer', () => {
    const tiny = layoutChain(planFor('high'), 40, 30, 1);
    expect(tiny.bloom.length).toBeLessThan(5);
    expect(tiny.bloom.length).toBeGreaterThanOrEqual(1);
    for (const size of tiny.bloom) expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(1);
    expect(tiny.passes).toBe(1 + 2 * (tiny.bloom.length - 1) + (tiny.streak ? 2 : 0) + 1);
    const one = layoutChain(planFor('high'), 1, 1, 1);
    expect(one.bloom).toEqual([{ width: 1, height: 1 }]);
    expect(one.streak).toBeNull();
    expect(one.passes).toBe(2);
  });

  it('portrait screens get portrait buffers', () => {
    const layout = layoutChain(planFor('high'), 390, 844, 2);
    expect(layout.bloom[0]).toEqual({ width: 390, height: 844 });
    expect(layout.bloom[0]!.height).toBeGreaterThan(layout.bloom[0]!.width);
  });
});

describe('grades', () => {
  it('has one for every world and the menu, with sane numbers', () => {
    for (const theme of ['megacity', 'orbital', 'alien', 'menu'] as const) {
      const g = GRADES[theme];
      for (const v of [...g.shadows, ...g.highlights, ...g.bloomTint]) {
        expect(v).toBeGreaterThan(0.5);
        expect(v).toBeLessThan(1.5);
      }
      expect(g.contrast).toBeGreaterThanOrEqual(0);
      expect(g.contrast).toBeLessThanOrEqual(1);
      expect(g.bloomSpread).toBeGreaterThan(0);
      expect(g.bloomSpread).toBeLessThan(1);
      expect(g.vignette).toBeLessThan(1);
    }
  });
});
