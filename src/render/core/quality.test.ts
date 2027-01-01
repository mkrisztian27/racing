import { describe, expect, it } from 'vitest';
import { DROPPED_SCALE, MIN_SCALE, QualityGovernor, initialQuality, pixelRatioFor } from './quality';

/** Feeds frames of one length for a while; returns how often the renderer was told to resize. */
function run(g: QualityGovernor, seconds: number, frameSeconds: number, busyMs?: number): number {
  let changes = 0;
  for (let t = 0; t < seconds; t += frameSeconds) if (g.frame(frameSeconds, busyMs)) changes++;
  return changes;
}

/** A governor with a race on screen, as after loadRace. */
function racing(choice: 'auto' | 'low' | 'medium' | 'high', touch: boolean): QualityGovernor {
  const g = new QualityGovernor(choice, touch);
  g.setMeasuring(true);
  return g;
}

/** Seconds of frames of this length until the tier is no longer `from` (or `limit`). */
function secondsUntilTierLeaves(g: QualityGovernor, from: string, frameSeconds: number, limit = 60): number {
  let t = 0;
  while (g.quality === from && t < limit) {
    g.frame(frameSeconds);
    t += frameSeconds;
  }
  return t;
}

describe('quality', () => {
  it('auto starts at medium on desktops and on touch devices alike', () => {
    expect(initialQuality('auto', false)).toBe('medium');
    expect(initialQuality('auto', true)).toBe('medium');
    expect(initialQuality('high', true)).toBe('high');
    expect(new QualityGovernor('auto', true).quality).toBe('medium');
    expect(new QualityGovernor('auto', true).scale).toBe(1);
  });

  it('caps the pixel ratio at 2 and the scale to 0.5..1', () => {
    expect(pixelRatioFor(3, 1)).toBe(2);
    expect(pixelRatioFor(3, 0.2)).toBe(1);
    expect(pixelRatioFor(1, 5)).toBe(1);
    expect(pixelRatioFor(Number.NaN, 1)).toBe(1);
  });

  it('lowers the resolution when frames are slow, never below half', () => {
    const g = racing('low', true);
    run(g, 30, 1 / 25);
    expect(g.scale).toBeCloseTo(MIN_SCALE, 5);
    expect(g.quality).toBe('low');
  });

  it('raises the resolution again when there is headroom', () => {
    const g = racing('low', true);
    run(g, 20, 1 / 25);
    run(g, 40, 1 / 60);
    expect(g.scale).toBe(1);
  });

  it('sizes the step to the shortfall: a little slow gives a little, very slow gives a lot', () => {
    const slight = racing('auto', true);
    run(slight, 2, 1 / 44);
    expect(slight.scale).toBeGreaterThan(0.8);
    expect(slight.scale).toBeLessThan(1);
    const heavy = racing('auto', true);
    run(heavy, 2, 1 / 15);
    expect(heavy.scale).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  it('never changes a tier chosen by hand; only low lets its scale move', () => {
    for (const touch of [false, true]) {
      const high = racing('high', touch);
      expect(run(high, 30, 1 / 15)).toBe(0);
      expect(high.scale).toBe(1);
      expect(high.renderScale).toBe(1);
      expect(high.quality).toBe('high');
      const medium = racing('medium', touch);
      expect(run(medium, 30, 1 / 15)).toBe(0);
      expect(run(medium, 30, 1 / 120, 1)).toBe(0);
      expect(medium.quality).toBe('medium');
      expect(medium.renderScale).toBe(1);
      const low = racing('low', touch);
      run(low, 30, 1 / 15);
      run(low, 60, 1 / 120, 1);
      expect(low.quality).toBe('low');
      expect(low.scale).toBe(1);
    }
  });

  it('auto gives resolution first and drops to low only when half resolution is still too slow', () => {
    const g = racing('auto', true);
    run(g, 1, 1 / 20);
    expect(g.quality).toBe('medium');
    expect(g.scale).toBe(1); // one bad second changes nothing yet beyond the first decision
    run(g, 1.2, 1 / 20);
    expect(g.quality).toBe('medium');
    expect(g.scale).toBeLessThan(1);
    run(g, 30, 1 / 20);
    expect(g.quality).toBe('low');
  });

  it('a device that cannot hold medium is on low within six seconds, and low starts modestly', () => {
    for (const fps of [8, 15, 24, 40]) {
      const g = racing('auto', true);
      const t = secondsUntilTierLeaves(g, 'medium', 1 / fps);
      expect(g.quality).toBe('low');
      expect(t).toBeLessThanOrEqual(6);
      expect(g.scale).toBe(DROPPED_SCALE);
    }
    // three frames a second: every frame is longer than a hitch, and it still gets there
    const crawl = racing('auto', true);
    expect(secondsUntilTierLeaves(crawl, 'medium', 0.3)).toBeLessThanOrEqual(8);
    expect(crawl.quality).toBe('low');
  });

  it('a device that holds medium at a lower scale stays on medium', () => {
    const g = racing('auto', true);
    // slow at full resolution, fine once the scale has given
    for (let t = 0; t < 40; t += 1 / 60) g.frame(g.scale > 0.8 ? 1 / 40 : 1 / 60);
    expect(g.quality).toBe('medium');
    expect(g.scale).toBeLessThanOrEqual(0.86);
  });

  it('auto never climbs back from low', () => {
    const g = racing('auto', false);
    run(g, 10, 1 / 15);
    expect(g.quality).toBe('low');
    run(g, 120, 1 / 120, 1);
    expect(g.quality).toBe('low');
    expect(g.scale).toBe(1);
  });

  it('a desktop with clear headroom steps up to high once, after ten seconds', () => {
    const g = racing('auto', false);
    run(g, 9, 1 / 60, 3);
    expect(g.quality).toBe('medium');
    expect(run(g, 3, 1 / 60, 3)).toBe(1);
    expect(g.quality).toBe('high');
    expect(g.scale).toBe(1);
  });

  it('no step up on a touch device, below full resolution, with dropped frames or a busy main thread', () => {
    const phone = racing('auto', true);
    run(phone, 60, 1 / 120, 1);
    expect(phone.quality).toBe('medium');

    const busy = racing('auto', false);
    run(busy, 60, 1 / 60, 12);
    expect(busy.quality).toBe('medium');

    const stutter = racing('auto', false);
    for (let i = 0; i < 60 * 60; i++) stutter.frame(i % 20 === 0 ? 1 / 30 : 1 / 61, 2);
    expect(stutter.quality).toBe('medium');

    const scaled = racing('auto', false);
    for (let t = 0; t < 60; t += 1 / 60) scaled.frame(scaled.scale > 0.8 ? 1 / 40 : 1 / 60, 2);
    expect(scaled.quality).toBe('medium');
  });

  it('a high that does not hold goes straight back to medium and is never tried again', () => {
    const g = racing('auto', false);
    run(g, 12, 1 / 60, 3);
    expect(g.quality).toBe('high');
    const t = secondsUntilTierLeaves(g, 'high', 1 / 30);
    expect(g.quality).toBe('medium');
    expect(g.scale).toBe(1);
    expect(t).toBeLessThanOrEqual(3);
    run(g, 120, 1 / 60, 3);
    expect(g.quality).toBe('medium');
    // not in the next race either, nor after a trip through Settings
    g.setMeasuring(false);
    g.setMeasuring(true);
    run(g, 60, 1 / 60, 3);
    expect(g.quality).toBe('medium');
    g.setChoice('high', false);
    g.setChoice('auto', false);
    g.setMeasuring(true);
    run(g, 60, 1 / 60, 3);
    expect(g.quality).toBe('medium');
  });

  it('what a device settled on carries over to the next race; the home screen is not measured', () => {
    const g = racing('auto', true);
    for (let t = 0; t < 20; t += 1 / 60) g.frame(g.scale > 0.8 ? 1 / 40 : 1 / 60);
    const settled = g.scale;
    expect(settled).toBeLessThan(0.9);
    g.setMeasuring(false); // the home screen: light and fast, and slow frames while it loads
    expect(run(g, 30, 1 / 120, 1)).toBe(0);
    expect(run(g, 5, 1 / 10)).toBe(0);
    expect(g.scale).toBe(settled);
    expect(g.quality).toBe('medium');
    g.setMeasuring(true);
    expect(g.scale).toBe(settled);

    const slow = racing('auto', true);
    run(slow, 10, 1 / 15);
    expect(slow.quality).toBe('low');
    slow.setMeasuring(false);
    run(slow, 30, 1 / 60);
    slow.setMeasuring(true);
    expect(slow.quality).toBe('low');
    run(slow, 30, 1 / 60);
    expect(slow.quality).toBe('low');
  });

  it('measures nothing before the first race and ignores the first frames of one', () => {
    const idle = new QualityGovernor('auto', false);
    expect(run(idle, 30, 1 / 10)).toBe(0);
    expect(idle.quality).toBe('medium');
    const g = racing('auto', false);
    expect(run(g, 0.7, 1 / 5)).toBe(0); // shaders compiling in the first frames
    expect(g.scale).toBe(1);
  });

  it('ignores pauses, tab switches and single hitches', () => {
    const g = racing('auto', false);
    for (let i = 0; i < 50; i++) g.frame(2);
    g.frame(0);
    g.frame(Number.NaN);
    for (let i = 0; i < 600; i++) g.frame(i % 40 === 0 ? 0.4 : 1 / 60, 12);
    expect(g.scale).toBe(1);
    expect(g.quality).toBe('medium');
  });

  it('a browser that holds the page at 30 frames a second costs neither the tier nor the resolution', () => {
    for (const touch of [true, false]) {
      const g = racing('auto', touch);
      // the timer is not perfectly even, and something hitches now and then
      const frame = (i: number) => (i % 97 === 50 ? 0.25 : i % 41 === 7 ? 1 / 15 : 1 / 30 + (i % 2 ? 0.001 : -0.001));
      for (let i = 0; i < 30 * 8; i++) g.frame(frame(i));
      expect(g.quality).toBe('medium');
      expect(g.scale).toBe(1);
      // and it stays there, in this race and the next
      for (let i = 0; i < 30 * 60; i++) expect(g.frame(frame(i))).toBe(false);
      g.setMeasuring(false);
      g.setMeasuring(true);
      expect(run(g, 60, 1 / 30)).toBe(0);
      expect(g.quality).toBe('medium');
      expect(g.scale).toBe(1);
    }
    const low = racing('low', true);
    run(low, 30, 1 / 30);
    expect(low.quality).toBe('low');
    expect(low.scale).toBe(1);
  });

  it('a slow GPU under or near 30 frames a second still steps down', () => {
    // frame time = a fixed part plus a part that goes with the pixels
    const gpu = (fixed: number, pixels: number) => {
      const g = racing('auto', true);
      for (let t = 0; t < 12; ) {
        const dt = (fixed + pixels * (g.quality === 'low' ? 0.5 : 1) * g.scale * g.scale) / 1000;
        g.frame(dt);
        t += dt;
      }
      return g;
    };
    expect(gpu(24, 30).quality).toBe('low'); // 54 ms at full size, 31.5 ms at half
    expect(gpu(25, 8).quality).toBe('low'); // 33 ms at full size, 27 ms at half
    expect(gpu(60, 60).quality).toBe('low');
    const fits = gpu(5, 28); // 33 ms at full size, 12 ms at half: the resolution is enough
    expect(fits.quality).toBe('medium');
    expect(fits.scale).toBeLessThan(0.9);
  });

  it('a page held at 30 that then really becomes slow still gives way', () => {
    const g = racing('auto', true);
    run(g, 10, 1 / 30);
    expect(g.scale).toBe(1);
    run(g, 10, 1 / 15);
    expect(g.quality).toBe('low');
  });

  it('a stall is a hitch even when the loop cuts it to a quarter of a second', () => {
    const g = racing('auto', true);
    for (let i = 0; i < 1200; i++) g.frame(i % 30 === 29 ? 0.25 : 1 / 60, 12);
    expect(g.scale).toBe(1);
    expect(g.quality).toBe('medium');
  });

  it('reports a change exactly when the scale or the tier moved', () => {
    const g = racing('auto', true);
    let scale = g.scale;
    let tier = g.quality;
    for (let t = 0; t < 12; t += 1 / 15) {
      const changed = g.frame(1 / 15);
      expect(changed).toBe(g.scale !== scale || g.quality !== tier);
      scale = g.scale;
      tier = g.quality;
    }
  });
});

describe('neon colours', () => {
  it('never go far over the luma where the bloom starts, whatever the hue', async () => {
    const { NEON_LUMA, PALETTES, luma, neon, linear } = await import('./palette');
    for (const pal of Object.values(PALETTES)) {
      for (const hex of [pal.glowL, pal.glowR]) {
        const c = neon(hex);
        expect(luma(c)).toBeLessThanOrEqual(NEON_LUMA + 1e-9);
        // and stays the same hue, at least as bright as the plain colour
        const plain = linear(hex);
        expect(c[0] / Math.max(c[1], 1e-6)).toBeCloseTo(plain[0] / Math.max(plain[1], 1e-6), 6);
        expect(c[1]).toBeGreaterThanOrEqual(plain[1] - 1e-9);
      }
    }
  });
});
