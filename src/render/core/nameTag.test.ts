import { describe, expect, it } from 'vitest';
import { TAG_MAX_SCREEN, TAG_MIN_SCREEN, tagOpacityAt, tagScale } from './nameTag';

/** Share of the screen height a 0.8 m tag takes at this distance once scaled. */
function onScreen(distance: number, fov: number): number {
  return (0.8 * tagScale(distance, fov)) / (2 * distance * Math.tan((fov * Math.PI) / 360));
}

describe('name tag size', () => {
  it('is left alone in the middle distance', () => {
    expect(tagScale(15, 70)).toBe(1);
  });

  it('never fills the screen when a kart is right in front of the camera', () => {
    for (const d of [0, 0.3, 1, 2, 4, 6]) {
      expect(onScreen(Math.max(d, 0.05), 70)).toBeLessThanOrEqual(TAG_MAX_SCREEN + 1e-9);
      expect(tagScale(d, 70)).toBeLessThan(1);
    }
  });

  it('stays readable far away, and on the wide field of view of an upright phone', () => {
    for (const fov of [70, 82, 110]) {
      for (const d of [40, 80, 110]) expect(onScreen(d, fov)).toBeGreaterThanOrEqual(TAG_MIN_SCREEN - 1e-9);
    }
  });

  it('grows and shrinks without a jump', () => {
    let last = onScreen(0.5, 70);
    for (let d = 0.6; d < 110; d += 0.1) {
      const now = onScreen(d, 70);
      expect(now).toBeLessThanOrEqual(last + 1e-9);
      last = now;
    }
  });

  it('is at least 24 px tall on a laptop and 11 px on a sideways phone at 40 m', () => {
    for (const fov of [62, 74]) {
      expect(onScreen(40, fov) * 720).toBeGreaterThanOrEqual(24);
      expect(onScreen(40, fov) * 340).toBeGreaterThanOrEqual(11);
    }
  });

  it('fades out under the HUD: the corners and the clock at the top, the bar at the bottom', () => {
    expect(tagOpacityAt(0, 0)).toBe(1);
    expect(tagOpacityAt(0.4, 0.5)).toBe(1);
    expect(tagOpacityAt(-0.9, 0.85)).toBe(0); // place and lap
    expect(tagOpacityAt(0.9, 0.85)).toBe(0); // map
    expect(tagOpacityAt(0, 0.9)).toBe(0); // clock
    expect(tagOpacityAt(0.45, 0.9)).toBe(1); // between them
    expect(tagOpacityAt(0, -0.95)).toBe(0); // boost bar
  });
});
