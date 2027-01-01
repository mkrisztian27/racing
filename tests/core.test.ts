import { describe, expect, it } from 'vitest';
import { parseFlags } from '@/core/flags';
import { geyserPhase, gateBlockedSide, sweeperActive, sweeperD } from '@/core/hazards';
import { cross, damp, rotateAround, vec3, wrap, wrapDelta } from '@/core/math';
import { cleanName } from '@/core/catalog';
import { Rng } from '@/core/rng';
import type { GateRuntime, GeyserRuntime, SweeperRuntime } from '@/core/track';

describe('math', () => {
  it('uses a right-handed cross product', () => {
    expect(cross(vec3(), vec3(1, 0, 0), vec3(0, 1, 0))).toEqual({ x: 0, y: 0, z: 1 });
  });
  it('rotates counter-clockwise about the axis for positive angles', () => {
    const out = rotateAround(vec3(), vec3(1, 0, 0), vec3(0, 1, 0), Math.PI / 2);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.z).toBeCloseTo(-1, 6);
  });
  it('wraps and finds the shortest signed difference', () => {
    expect(wrap(-1, 10)).toBeCloseTo(9);
    expect(wrapDelta(9, 10)).toBeCloseTo(-1);
    expect(wrapDelta(-9, 10)).toBeCloseTo(1);
  });
  it('damps toward the target without overshooting', () => {
    const v = damp(0, 10, 5, 0.1);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(10);
  });
});

describe('Rng', () => {
  it('repeats for a seed and differs between seeds', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    const c = new Rng(43);
    const xs = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(xs);
    expect([c.next(), c.next(), c.next()]).not.toEqual(xs);
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('hazard timing', () => {
  const sweeper: SweeperRuntime = { type: 'sweeper', id: 0, ribbon: 0, s: 0, radius: 1, period: 4, motion: 'pingpong', phase: 0, duty: 0.35, from: -5, to: 5, look: '' };
  it('moves a pingpong sweeper between its ends', () => {
    expect(sweeperD(sweeper, 0)).toBeCloseTo(-5);
    expect(sweeperD(sweeper, 2)).toBeCloseTo(5);
    expect(sweeperD(sweeper, 4)).toBeCloseTo(-5);
    expect(sweeperD(sweeper, -2)).toBeCloseTo(5);
    expect(sweeperActive(sweeper, 1)).toBe(true);
  });
  it('shows cross-traffic only during its pass', () => {
    const cross2: SweeperRuntime = { ...sweeper, motion: 'cross' };
    expect(sweeperActive(cross2, 0.5)).toBe(true);
    expect(sweeperActive(cross2, 3)).toBe(false);
    expect(sweeperD(cross2, 0)).toBeCloseTo(-5);
  });
  it('alternates gate sides and cycles geysers', () => {
    const gate: GateRuntime = { type: 'gate', id: 0, ribbon: 0, s: 0, period: 6, phase: 0, look: '' };
    expect(gateBlockedSide(gate, 1)).toBe(-1);
    expect(gateBlockedSide(gate, 4)).toBe(1);
    const geyser: GeyserRuntime = { type: 'geyser', id: 0, ribbon: 0, s: 0, d: 0, radius: 3, period: 5, phase: 0, warn: 1.2, power: 16 };
    expect(geyserPhase(geyser, 1)).toBe(0);
    expect(geyserPhase(geyser, 3.6)).toBe(1);
    expect(geyserPhase(geyser, 4.8)).toBe(2);
  });
});

describe('flags and names', () => {
  it('parses a share link and test hooks', () => {
    const f = parseFlags('?r=abcde&solo=orbital&laps=1&cpu=3&autopilot=1&render=0');
    expect(f.room).toBe('ABCDE');
    expect(f.solo).toBe('orbital');
    expect(f.laps).toBe(1);
    expect(f.cpuCount).toBe(3);
    expect(f.autopilot).toBe(true);
    expect(f.noRender).toBe(true);
    expect(parseFlags('?solo=nowhere&laps=99').solo).toBeNull();
    expect(parseFlags('?solo=nowhere&laps=99').laps).toBeNull();
  });
  it('cleans player names', () => {
    expect(cleanName('  Zed  ')).toBe('Zed');
    expect(cleanName('x'.repeat(40)).length).toBeLessThanOrEqual(14);
    expect(typeof cleanName(undefined)).toBe('string');
    expect(cleanName('<b>hi</b>')).not.toContain('<');
  });
});
