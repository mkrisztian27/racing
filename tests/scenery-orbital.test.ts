import { InstancedMesh, LineSegments, Mesh, PerspectiveCamera, Points, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '@/core/types';
import { roadClearance } from '@/render/scenery/common/placement';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildOrbitalScenery } from '@/render/scenery/orbital';
import { buildTrack } from '@/sim/track/build';
import { orbital } from '@/tracks/orbital';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(orbital);
const BUDGET: Record<Quality, { calls: number; triangles: number }> = {
  low: { calls: 25, triangles: 60_000 },
  medium: { calls: 45, triangles: 120_000 },
  high: { calls: 80, triangles: 220_000 },
};

function measure(root: Object3D): { calls: number; triangles: number } {
  let calls = 0;
  let triangles = 0;
  root.traverse((o) => {
    if (!o.visible) return;
    if (o instanceof Mesh) {
      calls++;
      const index = o.geometry.getIndex();
      const per = (index ? index.count : o.geometry.getAttribute('position').count) / 3;
      triangles += per * (o instanceof InstancedMesh ? o.count : 1);
    } else if (o instanceof Points || o instanceof LineSegments) {
      calls++;
    }
  });
  return { calls, triangles };
}

function firstInstances(root: Object3D): number[] {
  const out: number[] = [];
  root.traverse((o) => {
    if (o instanceof InstancedMesh) out.push(...Array.from(o.instanceMatrix.array as Float32Array).slice(0, 48));
    else if (o instanceof Mesh) out.push(...Array.from(o.geometry.getAttribute('position').array as Float32Array).slice(0, 30));
  });
  return out;
}

/**
 * A denser corridor check than findRoadIntrusions, which only looks at vertices: every triangle of
 * the static meshes is sampled every two metres or so, so a long girder or a big plate crossing
 * the road is caught even when none of its corners is inside. Checks the full 7 m of headroom.
 */
function denseIntrusions(root: Object3D): string[] {
  const out: string[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const p = new Vector3();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof Mesh) || o instanceof InstancedMesh || o.userData.ignoreRoadCheck === true || !o.name.startsWith('station')) return;
    const position = o.geometry.getAttribute('position');
    const index = o.geometry.getIndex()!;
    for (let t = 0; t < index.count && out.length < 12; t += 3) {
      a.fromBufferAttribute(position, index.getX(t));
      b.fromBufferAttribute(position, index.getX(t + 1));
      c.fromBufferAttribute(position, index.getX(t + 2));
      const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 2));
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          p.set(0, 0, 0).addScaledVector(a, i / n).addScaledVector(b, j / n).addScaledVector(c, (n - i - j) / n);
          if (roadClearance(track, p.x, p.y, p.z, 7, -0.5) < -0.3) out.push(`${o.name} at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
        }
      }
    }
  });
  return out;
}

describe('Halo Station scenery', () => {
  it('leaves the whole corridor empty: no plate or girder crosses the road within 7 m of it', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    expect(denseIntrusions(scenery.group)).toEqual([]);
    scenery.dispose();
  });

  for (const quality of ['low', 'medium', 'high'] as const) {
    it(`stays inside the ${quality} budget and out of the driving corridor`, () => {
      const scenery = buildOrbitalScenery({ track, quality });
      expect(scenery.group.children.length).toBeGreaterThan(5);
      const { calls, triangles } = measure(scenery.group);
      const parts = scenery.group.children.map((o) => `${o.name || o.type} ${Math.round(measure(o).triangles)}`).join(', ');
      console.log(`${quality}: ${calls} objects, ${Math.round(triangles)} triangles (${parts})`);
      expect(calls).toBeLessThanOrEqual(BUDGET[quality].calls);
      expect(triangles).toBeLessThanOrEqual(BUDGET[quality].triangles);
      expect(triangles).toBeGreaterThan(8_000);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      scenery.dispose();
    });
  }

  it('keeps the tumbling debris out of the corridor at any time', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    const camera = new PerspectiveCamera();
    for (const time of [0, 7.3, 31, 64.5, 120]) {
      scenery.update(time, 1 / 60, camera);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
    }
    scenery.dispose();
  });

  it('is deterministic: the same seed gives the same objects in the same places', () => {
    const a = buildOrbitalScenery({ track, quality: 'medium' });
    const b = buildOrbitalScenery({ track, quality: 'medium' });
    expect(measure(a.group)).toEqual(measure(b.group));
    expect(firstInstances(a.group)).toEqual(firstInstances(b.group));
    a.dispose();
    b.dispose();
  });

  it('scales its density with the quality tier', () => {
    const low = buildOrbitalScenery({ track, quality: 'low' });
    const high = buildOrbitalScenery({ track, quality: 'high' });
    expect(measure(low.group).triangles).toBeLessThan(measure(high.group).triangles * 0.85);
    low.dispose();
    high.dispose();
  });

  it('animates for 300 frames and disposes cleanly', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    const camera = new PerspectiveCamera(70, 16 / 9, 0.1, 2000);
    const ships = scenery.group.getObjectByName('ships') as InstancedMesh;
    const before = Array.from(ships.instanceMatrix.array as Float32Array).slice(12, 15);
    for (let frame = 0; frame < 300; frame++) {
      camera.position.set(frame * 0.5, 3, -frame);
      camera.updateMatrixWorld();
      scenery.update(frame / 60, 1 / 60, camera);
    }
    expect(Array.from(ships.instanceMatrix.array as Float32Array).slice(12, 15)).not.toEqual(before);
    for (const v of ships.instanceMatrix.array) expect(Number.isFinite(v)).toBe(true);
    expect(() => scenery.dispose()).not.toThrow();
    expect(scenery.group.children.length).toBe(0);
  });

  it('also dresses a layout with none of the set-piece tags or props', () => {
    const oval = buildTrack(makeOvalDef('orbital', 'Oval', 'orbital', { straight: 150, radius: 42, bank: 12 }));
    const scenery = buildOrbitalScenery({ track: oval, quality: 'medium' });
    expect(scenery.group.children.length).toBeGreaterThan(5);
    expect(findRoadIntrusions(oval, scenery.group)).toEqual([]);
    scenery.update(1, 1 / 60, new PerspectiveCamera());
    scenery.dispose();
  });
});
