import { describe, expect, it } from 'vitest';
import { PostAnimator, TIME_WRAP } from './state';

function run(a: PostAnimator, seconds: number, dt = 1 / 60): void {
  for (let t = 0; t < seconds; t += dt) a.update(dt);
}

describe('PostAnimator', () => {
  it('eases towards its targets and settles exactly', () => {
    const a = new PostAnimator();
    a.setTargets({ boost: 1 });
    a.update(1 / 60);
    expect(a.value.boost).toBeGreaterThan(0);
    expect(a.value.boost).toBeLessThan(1);
    run(a, 3);
    expect(a.value.boost).toBe(1);
    expect(a.settled).toBe(true);
    a.setTargets({ boost: 0 });
    run(a, 5);
    expect(a.value.boost).toBe(0);
  });

  it('rises faster than it falls', () => {
    const up = new PostAnimator();
    up.setTargets({ boost: 1 });
    run(up, 0.1);
    const down = new PostAnimator();
    down.setTargets({ boost: 1 });
    down.snap();
    down.setTargets({ boost: 0 });
    run(down, 0.1);
    expect(up.value.boost).toBeGreaterThan(1 - down.value.boost);
  });

  it('gives the same result whatever the frame rate', () => {
    const a = new PostAnimator();
    const b = new PostAnimator();
    a.setTargets({ warp: 1 });
    b.setTargets({ warp: 1 });
    for (let i = 0; i < 12; i++) a.update(1 / 120);
    for (let i = 0; i < 3; i++) b.update(1 / 30);
    expect(a.value.warp).toBeCloseTo(b.value.warp, 6);
  });

  it('clamps targets and ignores keys that are not given', () => {
    const a = new PostAnimator();
    a.setTargets({ boost: 4, speed: -1, hit: Number.NaN });
    expect(a.target).toMatchObject({ boost: 1, speed: 0, hit: 0, flash: 0, warp: 0 });
    a.setTargets({ speed: 0.5 });
    expect(a.target.boost).toBe(1);
  });

  it('a pulse jumps up at once and fades by itself', () => {
    const a = new PostAnimator();
    a.pulse('flash');
    a.update(0);
    expect(a.drive.flash).toBe(1);
    run(a, 0.2);
    expect(a.drive.flash).toBeLessThan(0.5);
    run(a, 3);
    expect(a.drive.flash).toBe(0);
  });

  it('drives blur, colour split and lines from boost, and keeps the middle of the range bounded', () => {
    const a = new PostAnimator();
    a.setTargets({ boost: 1, speed: 1, warp: 1, hit: 1, flash: 1 });
    a.snap();
    expect(a.drive.blur).toBeGreaterThan(0);
    expect(a.drive.blur).toBeLessThanOrEqual(0.09);
    expect(a.drive.aberration).toBeLessThanOrEqual(0.02);
    expect(a.drive.lines).toBe(1);
    expect(a.drive.stretch).toBe(1);
    const idle = new PostAnimator();
    idle.update(1 / 60);
    expect(idle.drive).toMatchObject({ blur: 0, aberration: 0, lines: 0, desaturate: 0, flash: 0, stretch: 0, tunnel: 0, glow: 0 });
  });

  it('reduced motion: no blur, no colour split, no flash, no lines, no stretch', () => {
    const a = new PostAnimator();
    a.reducedMotion = true;
    a.setTargets({ boost: 1, speed: 1, warp: 1, hit: 1, flash: 1 });
    a.snap();
    expect(a.drive).toMatchObject({ blur: 0, aberration: 0, lines: 0, flash: 0, stretch: 0 });
    // what stays is gentle: a partial loss of colour, a darker rim, a little more glow
    expect(a.drive.desaturate).toBeGreaterThan(0);
    expect(a.drive.desaturate).toBeLessThan(0.5);
    expect(a.drive.tunnel).toBeGreaterThan(0);
    expect(a.drive.glow).toBeGreaterThan(0);
    a.pulse('flash');
    a.update(0);
    expect(a.drive.flash).toBe(0);
  });

  it('keeps the clock small enough for a shader after an hour', () => {
    const a = new PostAnimator();
    for (let i = 0; i < 3600 * 10; i++) a.update(0.1);
    expect(a.time).toBeGreaterThanOrEqual(0);
    expect(a.time).toBeLessThan(TIME_WRAP);
  });

  it('survives bad frame times', () => {
    const a = new PostAnimator();
    a.setTargets({ boost: 1 });
    a.update(Number.NaN);
    a.update(-1);
    expect(a.value.boost).toBe(0);
    a.update(30); // a tab that was hidden: one capped step, not a jump through time
    expect(a.time).toBeCloseTo(0.1, 6);
    expect(Number.isFinite(a.value.boost)).toBe(true);
  });
});
