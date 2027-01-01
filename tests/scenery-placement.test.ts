import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { vec3 } from '@/core/math';
import { Rng } from '@/core/rng';
import { SURF_LOWGRAV } from '@/core/track';
import { clearOfRoad, roadClearance, scatterAlongRoad } from '@/render/scenery/common/placement';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildTrack } from '@/sim/track/build';
import { makeOvalDef } from '@/tracks/placeholder';

// Clockwise oval: west straight along x = 0 (half-width 8, no shoulder), east straight along x = 90.
const track = buildTrack(makeOvalDef('megacity', 'Scenery test', 'megacity', { rise: 0, bank: 0 }));

describe('roadClearance', () => {
  it('is negative over the road, zero at its edge and positive beside it', () => {
    expect(roadClearance(track, 0, 0, 0)).toBeCloseTo(-8, 1);
    expect(roadClearance(track, 8, 0, 0)).toBeCloseTo(0, 1);
    expect(roadClearance(track, -20, 0, 0)).toBeCloseTo(12, 1);
    // the middle of the infield: 37 m from the west straight, a little less from the east one,
    // which has a shoulder there
    const infield = roadClearance(track, 45, 0, 0);
    expect(infield).toBeGreaterThan(32);
    expect(infield).toBeLessThanOrEqual(37);
  });

  it('ignores road far above or below the point', () => {
    expect(roadClearance(track, 0, 20, 0)).toBe(Infinity);
    expect(roadClearance(track, 0, -20, 0)).toBe(Infinity);
    expect(roadClearance(track, 0, 5, 0)).toBeLessThan(0);
  });

  it('answers clearOfRoad with a margin', () => {
    expect(clearOfRoad(track, vec3(-20, 0, 0), 10)).toBe(true);
    expect(clearOfRoad(track, vec3(-20, 0, 0), 15)).toBe(false);
  });
});

describe('scatterAlongRoad', () => {
  it('places spots on both sides, clear of every road, deterministically', () => {
    const options = { spacing: 20, minOffset: 6, maxOffset: 30 };
    const a = scatterAlongRoad(track, new Rng(5), options);
    const b = scatterAlongRoad(track, new Rng(5), options);
    expect(a.length).toBeGreaterThan(30);
    expect(a.map((p) => [p.pos.x, p.pos.z])).toEqual(b.map((p) => [p.pos.x, p.pos.z]));
    expect(a.some((p) => p.side === -1)).toBe(true);
    expect(a.some((p) => p.side === 1)).toBe(true);
    for (const p of a) {
      expect(roadClearance(track, p.pos.x, p.pos.y, p.pos.z)).toBeGreaterThanOrEqual(6 * 0.8 - 1e-6);
      expect(p.up.y).toBeGreaterThan(0.9);
    }
  });

  it('honours sides, margin and the filter', () => {
    const left = scatterAlongRoad(track, new Rng(1), {
      spacing: 15,
      minOffset: 4,
      maxOffset: 8,
      sides: 'left',
    });
    expect(left.every((p) => p.side === -1)).toBe(true);
    // The infield is 90 m across: nothing on the right can be 50 m from both straights.
    const far = scatterAlongRoad(track, new Rng(1), {
      spacing: 15,
      minOffset: 30,
      maxOffset: 40,
      sides: 'right',
      margin: 50,
    });
    expect(far.length).toBe(0);
    const noLowGrav = scatterAlongRoad(track, new Rng(1), {
      spacing: 5,
      minOffset: 4,
      maxOffset: 8,
      filter: (_r, _s, _side, surface) => (surface & SURF_LOWGRAV) === 0,
    });
    expect(noLowGrav.length).toBeGreaterThan(50);
    expect(noLowGrav.every((p) => (p.surface & SURF_LOWGRAV) === 0)).toBe(true);
  });
});

describe('findRoadIntrusions', () => {
  const material = new MeshBasicMaterial();
  const box = (x: number, y: number, z: number, name: string) => {
    const mesh = new Mesh(new BoxGeometry(2, 2, 2), material);
    mesh.position.set(x, y, z);
    mesh.name = name;
    return mesh;
  };

  it('reports geometry standing in the driving corridor and nothing else', () => {
    const group = new Group();
    group.add(box(-20, 1, 0, 'beside'));
    group.add(box(0, 30, 0, 'high above'));
    group.add(box(0, -5, 0, 'under the road'));
    expect(findRoadIntrusions(track, group)).toEqual([]);
    group.add(box(2, 1.5, 10, 'on the road'));
    const found = findRoadIntrusions(track, group);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.object === 'on the road')).toBe(true);
  });

  it('checks instances and honours ignoreRoadCheck', () => {
    const group = new Group();
    const instanced = new InstancedMesh(new BoxGeometry(2, 2, 2), material, 2);
    instanced.name = 'crates';
    instanced.setMatrixAt(0, new Matrix4().makeTranslation(-30, 1, 0));
    instanced.setMatrixAt(1, new Matrix4().makeTranslation(90, 1.5, 0));
    group.add(instanced);
    const found = findRoadIntrusions(track, group);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.object === 'crates[1]')).toBe(true);
    instanced.userData.ignoreRoadCheck = true;
    expect(findRoadIntrusions(track, group)).toEqual([]);
  });
});
