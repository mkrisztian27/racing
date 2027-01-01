import {
  InstancedMesh,
  LineSegments,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Points,
  ShaderMaterial,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '@/core/types';
import { roadClearance } from '@/render/scenery/common/placement';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { CAVE_CLEAR } from '@/render/scenery/alien/cave';
import { samplePlace } from '@/render/scenery/alien/setpieces';
import { TIME_WRAP } from '@/render/scenery/alien/shaders';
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

/**
 * A closer look than findRoadIntrusions: many more vertices of every mesh and every instance, and
 * a taller corridor (7 m above the road, the height the chase camera and a jumping kart need).
 */
function corridorIntrusions(root: Object3D, top = 7): string[] {
  const out: string[] = [];
  const v = new Vector3();
  const m = new Matrix4();
  root.updateMatrixWorld(true);
  const test = (name: string): void => {
    if (out.length < 12 && roadClearance(track, v.x, v.y, v.z, top, -0.4) < -0.3)
      out.push(`${name} at ${v.x.toFixed(1)}, ${v.y.toFixed(1)}, ${v.z.toFixed(1)}`);
  };
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    for (let p: Object3D | null = o; p; p = p.parent) if (p.userData.ignoreRoadCheck === true) return;
    const position = o.geometry.getAttribute('position');
    if (o instanceof InstancedMesh) {
      const stride = Math.max(1, Math.ceil(position.count / 60));
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        m.premultiply(o.matrixWorld);
        for (let k = 0; k < position.count; k += stride) {
          v.fromBufferAttribute(position, k).applyMatrix4(m);
          test(`${o.name}[${i}]`);
        }
      }
      return;
    }
    const stride = Math.max(1, Math.ceil(position.count / 60_000));
    for (let k = 0; k < position.count; k += stride) {
      v.fromBufferAttribute(position, k).applyMatrix4(o.matrixWorld);
      test(o.name);
    }
  });
  return out;
}

function shaderMaterials(root: Object3D): ShaderMaterial[] {
  const set = new Set<ShaderMaterial>();
  root.traverse((o) => {
    const material = (o as Mesh).material as Material | Material[] | undefined;
    if (!material) return;
    for (const one of Array.isArray(material) ? material : [material])
      if (one instanceof ShaderMaterial) set.add(one);
  });
  return [...set];
}

describe('Glowmoss Canyon scenery', () => {
  for (const quality of ['low', 'medium', 'high'] as const) {
    it(`stays within the ${quality} budget and out of the road`, () => {
      const scenery = buildAlienScenery({ track, quality });
      expect(scenery.group.children.length).toBeGreaterThan(5);
      const { objects, triangles } = measure(scenery.group);
      expect(objects).toBeLessThanOrEqual(BUDGET[quality].objects);
      expect(triangles).toBeLessThanOrEqual(BUDGET[quality].triangles);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      expect(corridorIntrusions(scenery.group)).toEqual([]);
      scenery.dispose();
    });

    it(`${quality}: one clock for every material, and see-through layers leave depth alone`, () => {
      const scenery = buildAlienScenery({ track, quality });
      const materials = shaderMaterials(scenery.group);
      expect(materials.length).toBeGreaterThanOrEqual(8);
      expect(materials.length).toBeLessThanOrEqual(10);
      const clock = materials[0]!.uniforms.uTime;
      expect(clock).toBeDefined();
      for (const material of materials) {
        // the same uniform OBJECT, so one write a frame moves the whole world
        expect(material.uniforms.uTime).toBe(clock);
        if (material.transparent) expect(material.depthWrite).toBe(false);
        expect('LOW' in material.defines!).toBe(quality === 'low');
        for (const source of [material.vertexShader, material.fragmentShader]) {
          expect(source).not.toMatch(/sampler2D|texture\(/);
          for (const loop of source.matchAll(/for\s*\(int \w+ = 0; \w+ < (\d+)/g))
            expect(Number(loop[1])).toBeLessThanOrEqual(8);
        }
      }
      // the clock wraps, so that after an hour the waves are as crisp as in the first minute
      const camera = new PerspectiveCamera();
      scenery.update(TIME_WRAP * 3 + 12.5, 1 / 60, camera);
      expect(clock!.value).toBeCloseTo(12.5, 3);
      scenery.update(3599.25, 1 / 60, camera);
      expect(clock!.value).toBeGreaterThanOrEqual(0);
      expect(clock!.value).toBeLessThan(TIME_WRAP);
      // nothing in the whole group still uses a stock lit or textured material
      scenery.group.traverse((o) => {
        const material = (o as Mesh).material as Material | undefined;
        if (material) expect(material instanceof ShaderMaterial, o.name).toBe(true);
      });
      scenery.dispose();
    });
  }

  it('on Low the see-through surfaces are few: one vapour mesh, one fall mesh, one river', () => {
    const scenery = buildAlienScenery({ track, quality: 'low' });
    const layers: string[] = [];
    scenery.group.traverse((o) => {
      const material = (o as Mesh).material as Material | undefined;
      if (o instanceof Mesh && material?.transparent) layers.push(o.name);
    });
    expect(layers).toContain('vapour');
    expect(layers).toContain('waterfall');
    for (const name of layers) expect(['river', 'skyObjects', 'vapour', 'waterfall', 'fireflies']).toContain(name);
    expect(layers.length).toBeLessThanOrEqual(5);
    scenery.dispose();
  });

  it('the sleeper lies on the side its tail arches to (the right of the road)', () => {
    const sweeper = track.features.find((f) => f.type === 'sweeper' && f.look === 'colossusTail');
    expect(sweeper).toBeDefined();
    const scenery = buildAlienScenery({ track, quality: 'medium' });
    scenery.group.updateMatrixWorld(true);
    const body = scenery.group.getObjectByName('colossus') as Mesh;
    const centre = (body.userData.torso as Vector3).clone();
    const here = samplePlace(track.main, Math.round(sweeper!.s / track.main.step) % track.main.n);
    const across = centre.sub(here.pos).dot(here.right);
    expect(across).toBeGreaterThan(here.halfWidth + 8);
    expect(across).toBeLessThan(90);
    // the eye is a mesh of its own, so that its lid can open when a kart comes near
    expect(scenery.group.getObjectByName('colossusEye')).toBeDefined();
    scenery.dispose();
  });

  it('the cave lining keeps the tunnel clear: walls within 0.3 m of the edge, nothing lower than 4.7 m over the road', () => {
    for (const quality of ['low', 'high'] as const) {
      const scenery = buildAlienScenery({ track, quality });
      scenery.group.updateMatrixWorld(true);
      const v = new Vector3();
      let checked = 0;
      const exempt: string[] = [];
      scenery.group.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        if (o.userData.ignoreRoadCheck === true) exempt.push(o.name);
        if (o.userData.tunnelLining !== true) return;
        const position = o.geometry.getAttribute('position');
        let worst = Infinity;
        for (let k = 0; k < position.count; k++) {
          v.fromBufferAttribute(position, k).applyMatrix4(o.matrixWorld);
          worst = Math.min(worst, roadClearance(track, v.x, v.y, v.z, CAVE_CLEAR, -0.4));
          checked++;
        }
        expect(worst, `${quality} ${o.name}`).toBeGreaterThanOrEqual(-0.3);
      });
      expect(checked).toBeGreaterThan(2000);
      // only these are let off the open-road check: things driven through or under a roof
      for (const name of exempt) expect(['cave', 'caveLights', 'hazardStems', 'colossusTail', 'waterfall', 'vapour']).toContain(name);
      scenery.dispose();
    }
  });

  it('the canyon walls are terraced and dressed: moss on the ledges, and the geode at the drop', () => {
    const scenery = buildAlienScenery({ track, quality: 'high' });
    const rock = scenery.group.getObjectByName('rock') as Mesh;
    const fx = rock.geometry.getAttribute('aFx');
    const position = rock.geometry.getAttribute('position');
    const drop = track.tags.get('canyonDrop')!;
    const here = samplePlace(track.main, Math.round(drop.s / track.main.step) % track.main.n);
    let mossy = 0;
    for (let k = 0; k < fx.count; k += 3) {
      if (fx.getY(k) < 0.5) continue;
      const d = Math.hypot(position.getX(k) - here.pos.x, position.getZ(k) - here.pos.z);
      if (d < 150) mossy++;
    }
    // every second row of the walls carries at least three mossy treads
    expect(mossy).toBeGreaterThan(300);
    scenery.dispose();
  });

  it('the sleeper lays its head across the road from its body and breathes out rings (not on Low)', () => {
    const sweeper = track.features.find((f) => f.type === 'sweeper' && f.look === 'colossusTail')!;
    const here = samplePlace(track.main, Math.round(sweeper.s / track.main.step) % track.main.n);
    const scenery = buildAlienScenery({ track, quality: 'medium' });
    scenery.group.updateMatrixWorld(true);
    const body = scenery.group.getObjectByName('colossus') as Mesh;
    body.geometry.computeBoundingBox();
    const box = body.geometry.boundingBox!.clone().applyMatrix4(body.matrixWorld);
    const corners = [box.min, box.max, new Vector3(box.min.x, 0, box.max.z), new Vector3(box.max.x, 0, box.min.z)];
    const across = corners.map((c) => c.clone().sub(here.pos).dot(here.right));
    expect(Math.min(...across)).toBeLessThan(-here.halfWidth - 6);
    expect(Math.max(...across)).toBeGreaterThan(here.halfWidth + 30);
    const puffs = scenery.group.getObjectByName('colossusPuffs') as InstancedMesh;
    expect(puffs).toBeDefined();
    const camera = new PerspectiveCamera();
    const a = new Matrix4();
    const b = new Matrix4();
    scenery.update(1, 1 / 60, camera);
    puffs.getMatrixAt(0, a);
    scenery.update(2.5, 1 / 60, camera);
    puffs.getMatrixAt(0, b);
    expect(a.equals(b)).toBe(false);
    scenery.dispose();
    const low = buildAlienScenery({ track, quality: 'low' });
    expect(low.group.getObjectByName('colossusPuffs')).toBeUndefined();
    low.dispose();
  });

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
      'cave',
      'caveLights',
      'mushrooms0',
      'crystals',
      'colossus',
      'colossusTail',
      'colossusEye',
      'groundcover',
      'bulbTrees',
      'trumpets',
      'grazers',
      'fliers',
      'jellies',
      'waterfall',
      'river',
      'skyObjects',
      'fireflies',
      'vapour',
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
