import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import { idleKart } from './menuScene';
import { kartPose, makePose } from './pose';

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Vec3): number => Math.sqrt(dot(a, a));

function kart(): KartState {
  return idleKart({ pilot: 'pix', seat: 0, name: 'T' }, 0, 0, 0);
}

function expectOrthonormal(p: ReturnType<typeof makePose>): void {
  for (const v of [p.right, p.up, p.fwd]) expect(len(v)).toBeCloseTo(1, 5);
  expect(dot(p.right, p.up)).toBeCloseTo(0, 5);
  expect(dot(p.right, p.fwd)).toBeCloseTo(0, 5);
  expect(dot(p.up, p.fwd)).toBeCloseTo(0, 5);
}

describe('kartPose', () => {
  it('interpolates between the previous and the current tick', () => {
    const k = kart();
    k.prevPos = { x: 0, y: 0, z: 0 };
    k.pos = { x: 0, y: 0, z: -0.5 };
    const p = kartPose(k, 0.5, makePose());
    expect(p.pos.z).toBeCloseTo(-0.25, 6);
    expect(p.right.x).toBeCloseTo(1, 6); // -Z forward, +Y up gives +X right
  });

  it('gives an orthonormal basis even when the state is skewed', () => {
    const k = kart();
    k.prevFwd = { x: 0, y: 0, z: -1 };
    k.fwd = { x: 0.6, y: 0.3, z: -0.8 };
    k.up = { x: 0.1, y: 0.9, z: 0.2 };
    expectOrthonormal(kartPose(k, 0.7, makePose()));
  });

  it('works upside-down: up stays the kart up, right flips with it', () => {
    const k = kart();
    k.up = k.prevUp = { x: 0, y: -1, z: 0 };
    const p = kartPose(k, 0.5, makePose());
    expect(p.up.y).toBeCloseTo(-1, 6);
    expect(p.right.x).toBeCloseTo(-1, 6);
    expectOrthonormal(p);
  });

  it('does not slide a teleported kart across the map', () => {
    const k = kart();
    k.prevPos = { x: 0, y: 0, z: 0 };
    k.pos = { x: 300, y: 0, z: 0 };
    expect(kartPose(k, 0.1, makePose()).pos.x).toBe(300);
  });

  it('survives degenerate and non-finite input', () => {
    const k = kart();
    k.fwd = k.prevFwd = { x: 0, y: 1, z: 0 };
    k.up = k.prevUp = { x: 0, y: 1, z: 0 };
    expectOrthonormal(kartPose(k, 0.5, makePose()));
    k.fwd = { x: Number.NaN, y: 0, z: 0 };
    k.pos = { x: Number.NaN, y: 0, z: 0 };
    const p = kartPose(k, 0.5, makePose());
    for (const v of [p.pos, p.right, p.up, p.fwd]) expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
  });
});
