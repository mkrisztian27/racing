import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Geo, splitByPlace, type Basis } from './geo';

const basis = (x: number, y: number, z: number): Basis => ({ o: [x, y, z], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });

describe('splitByPlace', () => {
  it('shares out every triangle once, with bounds that hold it', () => {
    const geo = new Geo();
    for (let i = 0; i < 40; i++) geo.box(basis((i * 37) % 200, (i * 13) % 30, (i * 71) % 300), -1, 1, 0, 3, -2, 2, [1, 1, 1]);
    const whole = geo.toGeometry();
    const key = (a: ArrayLike<number>, t: number): string => `${a[t]},${a[t + 1]},${a[t + 2]}`;
    const keys = (a: ArrayLike<number>): string[] => Array.from({ length: a.length / 3 }, (_, t) => key(a, t * 3));
    const parts = splitByPlace(whole, 3);
    expect(parts.length).toBe(8);
    expect(parts.flatMap((p) => keys(p.getIndex()!.array)).sort()).toEqual(keys(whole.getIndex()!.array).sort());
    const p = new Vector3();
    for (const part of parts) {
      expect(part.getAttribute('position')).toBe(whole.getAttribute('position'));
      const s = part.boundingSphere!;
      expect(s.radius).toBeLessThan(whole.boundingSphere!.radius * 0.8);
      for (const i of part.getIndex()!.array) expect(p.fromBufferAttribute(part.getAttribute('position'), i).distanceTo(s.center)).toBeLessThanOrEqual(s.radius + 1e-3);
    }
  });

  it('copes with a single triangle', () => {
    const geo = new Geo();
    geo.tri([0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 1]);
    expect(splitByPlace(geo.toGeometry(), 3).length).toBe(1);
  });
});
