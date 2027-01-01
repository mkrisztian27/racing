import { describe, expect, it } from 'vitest';
import { MIN_SCALE, QualityGovernor, initialQuality, pixelRatioFor } from './quality';

function run(g: QualityGovernor, seconds: number, frameSeconds: number): void {
  for (let t = 0; t < seconds; t += frameSeconds) g.frame(frameSeconds);
}

describe('quality', () => {
  it('auto starts at medium on desktop and low on touch devices', () => {
    expect(initialQuality('auto', false)).toBe('medium');
    expect(initialQuality('auto', true)).toBe('low');
    expect(initialQuality('high', true)).toBe('high');
  });

  it('caps the pixel ratio at 2 and the scale to 0.5..1', () => {
    expect(pixelRatioFor(3, 1)).toBe(2);
    expect(pixelRatioFor(3, 0.2)).toBe(1);
    expect(pixelRatioFor(1, 5)).toBe(1);
    expect(pixelRatioFor(Number.NaN, 1)).toBe(1);
  });

  it('lowers the resolution when frames are slow, never below half', () => {
    const g = new QualityGovernor('low', true);
    run(g, 30, 1 / 25);
    expect(g.scale).toBeCloseTo(MIN_SCALE, 5);
    expect(g.quality).toBe('low');
  });

  it('raises the resolution again when there is headroom', () => {
    const g = new QualityGovernor('low', true);
    run(g, 20, 1 / 25);
    run(g, 40, 1 / 60);
    expect(g.scale).toBe(1);
  });

  it('keeps an explicitly chosen medium or high tier at full resolution', () => {
    const g = new QualityGovernor('high', false);
    run(g, 30, 1 / 15);
    expect(g.scale).toBe(1);
    expect(g.quality).toBe('high');
  });

  it('auto drops a tier when half resolution is still too slow, and only then', () => {
    const g = new QualityGovernor('auto', false);
    expect(g.quality).toBe('medium');
    run(g, 2, 1 / 20);
    expect(g.quality).toBe('medium');
    run(g, 30, 1 / 20);
    expect(g.quality).toBe('low');
  });

  it('ignores pauses and tab switches', () => {
    const g = new QualityGovernor('auto', false);
    for (let i = 0; i < 50; i++) g.frame(2);
    g.frame(0);
    g.frame(Number.NaN);
    expect(g.scale).toBe(1);
    expect(g.quality).toBe('medium');
  });
});
