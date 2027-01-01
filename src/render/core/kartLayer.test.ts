import { describe, expect, it } from 'vitest';
import { COVER_LEVEL, NEAR_FULL, NEAR_HIDE, NEAR_LEVEL, NEAR_THIN, coverFade, nearFade } from './kartLayer';

describe('rivals in the way of the chase camera', () => {
  it('draws a rival in full at the depth of the followed kart, thins it out nearer and hides it at the lens', () => {
    expect(nearFade(4.1)).toBe(1);
    expect(nearFade(NEAR_FULL)).toBe(1);
    expect(nearFade(NEAR_THIN)).toBeCloseTo(NEAR_LEVEL, 6);
    expect(nearFade((NEAR_THIN + NEAR_HIDE) / 2)).toBeCloseTo(NEAR_LEVEL, 6);
    expect(nearFade(NEAR_HIDE - 0.01)).toBe(0);
    expect(nearFade(-3)).toBe(0);
    expect(nearFade(Number.NaN)).toBe(0);
    // never a jump between the two ends
    let last = nearFade(NEAR_THIN);
    for (let d = NEAR_THIN; d <= NEAR_FULL; d += 0.05) {
      const f = nearFade(d);
      expect(f).toBeGreaterThanOrEqual(last);
      expect(f - last).toBeLessThan(0.05);
      last = f;
    }
  });

  it('thins out a rival that stands in front of the followed kart on the screen, and only then', () => {
    const kx = 1.07;
    const ky = 0.6;
    // dead ahead of the lens, between it and the hero
    expect(coverFade(0, -1.2, 3.8, 0, -1.2, 4.1, kx, ky)).toBeCloseTo(COVER_LEVEL, 6);
    // beside the hero at the same depth, or beyond it: untouched
    expect(coverFade(2.2, -1.2, 4.1, 0, -1.2, 4.1, kx, ky)).toBe(1);
    expect(coverFade(0, -1.2, 9, 0, -1.2, 4.1, kx, ky)).toBe(1);
    // nearer but well off to one side: untouched
    expect(coverFade(3, -1.2, 3.5, 0, -1.2, 4.1, kx, ky)).toBe(1);
    // overlapping a little: somewhere in between
    const part = coverFade(1.55, -1.2, 3.6, 0, -1.2, 4.1, kx, ky);
    expect(part).toBeGreaterThan(COVER_LEVEL);
    expect(part).toBeLessThan(1);
    // behind the camera: nothing to decide
    expect(coverFade(0, 0, -1, 0, -1.2, 4.1, kx, ky)).toBe(1);
  });
});
