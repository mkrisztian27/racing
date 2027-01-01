import {
  InstancedMesh,
  LineSegments,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Points,
  Vector3,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '@/core/types';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildAlienScenery } from '@/render/scenery/alien';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(TRACK_DEFS.alien);

/** Draw calls and triangles rule 3 allows for the scenery alone. */
const BUDGET: Record<Quality, { objects: number; triangles: number }> = {
  low: { objects: 25, triangles: 60_000 },
  medium: { objects: 45, triangles: 120_000 },
  high: { objects: 80, triangles: 220_000 },
};

function measure(root: Object3D): { objects: number; triangles: number } {
  let objects = 0;
  let triangles = 0;
  root.traverse((o) => {
    if (!o.visible) return;
    if (o instanceof Mesh) {
      objects++;
      const g = o.geometry;
      const per = (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      triangles += per * (o instanceof InstancedMesh ? o.count : 1);
    } else if (o instanceof Points || o instanceof LineSegments) {
      objects++;
    }
  });
  return { objects, triangles };
}

function firstInstances(root: Object3D): number[] {
  const out: number[] = [];
  const m = new Matrix4();
  const v = new Vector3();
  root.traverse((o) => {
    if (!(o instanceof InstancedMesh)) return;
    for (let i = 0; i < Math.min(3, o.count); i++) {
      o.getMatrixAt(i, m);
      v.setFromMatrixPosition(m);
      out.push(v.x, v.y, v.z);
    }
  });
  return out;
}

describe('Glowmoss Canyon scenery', () => {
  for (const quality of ['low', 'medium', 'high'] as const) {
    it(`stays within the ${quality} budget and out of the road`, () => {
      const scenery = buildAlienScenery({ track, quality });
      expect(scenery.group.children.length).toBeGreaterThan(5);
      const { objects, triangles } = measure(scenery.group);
      console.log(`${quality}: ${objects} objects, ${Math.round(triangles)} triangles`);
      expect(objects).toBeLessThanOrEqual(BUDGET[quality].objects);
      expect(triangles).toBeLessThanOrEqual(BUDGET[quality].triangles);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      scenery.dispose();
    });
  }

  it('scales its density with quality', () => {
    const count = (quality: Quality): number => {
      const scenery = buildAlienScenery({ track, quality });
      const n = measure(scenery.group).triangles;
      scenery.dispose();
      return n;
    };
    const low = count('low');
    const high = count('high');
    expect(high).toBeGreaterThan(low * 1.3);
  });

  it('is the same for the same seed', () => {
    const a = buildAlienScenery({ track, quality: 'medium' });
    const b = buildAlienScenery({ track, quality: 'medium' });
    expect(measure(a.group)).toEqual(measure(b.group));
    const pa = firstInstances(a.group);
    expect(pa.length).toBeGreaterThan(9);
    expect(firstInstances(b.group)).toEqual(pa);
    a.dispose();
    b.dispose();
  });

  it('animates for 300 frames and disposes cleanly', () => {
    const scenery = buildAlienScenery({ track, quality: 'high' });
    const camera = new PerspectiveCamera();
    const tail = scenery.group.getObjectByName('colossusTail') as InstancedMesh;
    const before = new Matrix4();
    const after = new Matrix4();
    tail.getMatrixAt(tail.count - 1, before);
    for (let f = 0; f < 300; f++) {
      camera.position.set(f, 40, -f);
      scenery.update(f / 60, 1 / 60, camera);
    }
    tail.getMatrixAt(tail.count - 1, after);
    expect(after.equals(before)).toBe(false);
    expect(Number.isFinite(after.elements[12])).toBe(true);
    expect(scenery.group.getObjectByName('skyObjects')!.position.x).toBe(299);
    expect(() => scenery.dispose()).not.toThrow();
    expect(() => scenery.dispose()).not.toThrow();
  });

  it('every named set piece of the layout is present', () => {
    const scenery = buildAlienScenery({ track, quality: 'low' });
    for (const name of [
      'terrain',
      'rock',
      'lights',
      'hazardStems',
      'mushrooms0',
      'crystals',
      'ferns',
      'colossus',
      'colossusTail',
      'waterfall',
      'waterfallVeil',
      'river',
      'skyObjects',
      'fireflies',
      'mist',
      'steam',
    ]) {
      expect(scenery.group.getObjectByName(name), name).toBeDefined();
    }
    scenery.dispose();
  });

  it('also builds on a layout with none of the tags or props (general jungle only)', () => {
    const oval = buildTrack(
      makeOvalDef('alien', 'Oval', 'alien', {
        straight: 130,
        radius: 36,
        halfWidth: 6.5,
        bank: 14,
        rise: 10,
      }),
    );
    const scenery = buildAlienScenery({ track: oval, quality: 'medium' });
    expect(scenery.group.children.length).toBeGreaterThan(5);
    expect(findRoadIntrusions(oval, scenery.group)).toEqual([]);
    const { objects, triangles } = measure(scenery.group);
    expect(objects).toBeLessThanOrEqual(BUDGET.medium.objects);
    expect(triangles).toBeLessThanOrEqual(BUDGET.medium.triangles);
    scenery.update(1, 1 / 60, new PerspectiveCamera());
    scenery.dispose();
  });
});
