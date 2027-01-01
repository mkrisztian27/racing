import { InstancedMesh, LineSegments, Mesh, PerspectiveCamera, Points, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildMegacityScenery } from '@/render/scenery/megacity';
import { buildTrack } from '@/sim/track/build';
import { megacity } from '@/tracks/megacity';
import { makeOvalDef } from '@/tracks/placeholder';

const track = buildTrack(megacity);
const BUDGET: Record<Quality, { objects: number; triangles: number }> = {
  low: { objects: 25, triangles: 60_000 },
  medium: { objects: 45, triangles: 120_000 },
  high: { objects: 80, triangles: 220_000 },
};
const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];

/** What the renderer would draw: visible meshes, points and lines, and their triangles. */
function measure(root: Object3D): { objects: number; triangles: number } {
  let objects = 0;
  let triangles = 0;
  root.traverse((o) => {
    if (!o.visible || !(o instanceof Mesh || o instanceof Points || o instanceof LineSegments)) return;
    objects++;
    if (!(o instanceof Mesh)) return;
    const index = o.geometry.getIndex();
    const perInstance = (index ? index.count : o.geometry.getAttribute('position').count) / 3;
    triangles += perInstance * (o instanceof InstancedMesh ? o.count : 1);
  });
  return { objects, triangles };
}

function firstInstances(root: Object3D): number[] {
  const out: number[] = [];
  root.traverse((o) => {
    if (o instanceof InstancedMesh) out.push(...Array.from(o.instanceMatrix.array as Float32Array).slice(0, 64));
    else if (o instanceof Mesh) out.push(...Array.from(o.geometry.getAttribute('position').array as Float32Array).slice(0, 30));
  });
  return out;
}

function count(root: Object3D): number {
  let n = 0;
  root.traverse(() => n++);
  return n;
}

describe('megacity scenery', () => {
  for (const quality of QUALITIES) {
    it(`builds within the ${quality} budget and stays out of the road`, () => {
      const scenery = buildMegacityScenery({ track, quality });
      expect(scenery.group.children.length).toBeGreaterThan(5);
      const m = measure(scenery.group);
      expect(m.objects).toBeLessThanOrEqual(BUDGET[quality].objects);
      expect(m.triangles).toBeLessThanOrEqual(BUDGET[quality].triangles);
      // rich, not empty: every tier uses a good part of what it is allowed
      expect(m.triangles).toBeGreaterThan(BUDGET[quality].triangles * 0.15);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      scenery.dispose();
    });
  }

  it('is denser at higher quality', () => {
    const [low, medium, high] = QUALITIES.map((quality) => measure(buildMegacityScenery({ track, quality }).group).triangles);
    expect(medium!).toBeGreaterThan(low!);
    expect(high!).toBeGreaterThan(medium!);
  });

  it('is the same city every time for the same seed', () => {
    const a = buildMegacityScenery({ track, quality: 'medium' });
    const b = buildMegacityScenery({ track, quality: 'medium' });
    expect(count(a.group)).toBe(count(b.group));
    expect(firstInstances(a.group)).toEqual(firstInstances(b.group));
    expect(measure(a.group)).toEqual(measure(b.group));
  });

  it('animates for 300 frames without touching the road, then disposes', () => {
    const scenery = buildMegacityScenery({ track, quality: 'high' });
    const camera = new PerspectiveCamera();
    const traffic = scenery.group.getObjectByName('megacity-traffic') as InstancedMesh;
    const before = Array.from(traffic.instanceMatrix.array as Float32Array).slice(0, 16);
    for (let frame = 0; frame < 300; frame++) {
      camera.position.set(frame, 5, -frame);
      scenery.update(-3 + frame / 60, 1 / 60, camera);
    }
    expect(Array.from(traffic.instanceMatrix.array as Float32Array).slice(0, 16)).not.toEqual(before);
    expect((traffic.instanceMatrix.array as Float32Array).every((v) => Number.isFinite(v))).toBe(true);
    const planet = scenery.group.getObjectByName('megacity-planet')!;
    expect(planet.position.distanceTo(camera.position)).toBeGreaterThan(500);
    expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
    expect(() => scenery.dispose()).not.toThrow();
    expect(scenery.group.children.length).toBe(0);
  });

  it('hangs a set piece on every prop kind the track author placed', () => {
    const known = ['hologramGantry', 'tunnelPortal', 'spiralTower', 'rooftopTower', 'jumpArch', 'trafficLights', 'crossStreet', 'arcadeSign', 'hologramBillboard'];
    for (const prop of track.props) expect(known).toContain(prop.kind);
  });

  it('also dresses a track with no props at all', () => {
    const oval: TrackRuntime = buildTrack(makeOvalDef('megacity', 'Oval', 'megacity', { straight: 180, radius: 48, halfWidth: 9 }));
    const scenery = buildMegacityScenery({ track: oval, quality: 'low' });
    const m = measure(scenery.group);
    expect(m.objects).toBeLessThanOrEqual(BUDGET.low.objects);
    expect(m.triangles).toBeLessThanOrEqual(BUDGET.low.triangles);
    expect(findRoadIntrusions(oval, scenery.group)).toEqual([]);
    scenery.dispose();
  });
});
