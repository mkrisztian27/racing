import {
  AdditiveBlending,
  InstancedMesh,
  LineSegments,
  Mesh,
  PerspectiveCamera,
  Points,
  ShaderMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { describe, expect, it } from 'vitest';
import { SURF_TUNNEL, type TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import { roadClearance } from '@/render/scenery/common/placement';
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

/**
 * findRoadIntrusions() only tests vertices, so a wall whose corners stand either side of the road
 * would pass. This walks the surface of every static triangle near a road instead. It stops at
 * 6.4 m: the renderer's own tunnel roof is at 6.5 m and the building over it starts there.
 */
function surfaceIntrusions(track: TrackRuntime, root: Object3D): string[] {
  // a coarse map of where road is, so only points that could matter are measured properly
  const CELL = 8;
  const cells = new Set<number>();
  const key = (x: number, z: number): number => Math.floor(x / CELL) * 100_003 + Math.floor(z / CELL);
  for (const rb of track.ribbons)
    for (let i = 0; i < rb.n; i++) cells.add(key(rb.pos[i * 3]!, rb.pos[i * 3 + 2]!));
  const roadWithin = (x: number, z: number, reach: number): boolean => {
    for (let dx = -reach; dx <= reach; dx += CELL)
      for (let dz = -reach; dz <= reach; dz += CELL) if (cells.has(key(x + dx, z + dz))) return true;
    return false;
  };
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const p = new Vector3();
  const out = new Set<string>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof Mesh) || o instanceof InstancedMesh || o.userData.ignoreRoadCheck === true) return;
    const position = o.geometry.getAttribute('position');
    const index = o.geometry.getIndex();
    if (!index) return;
    for (let t = 0; t < index.count; t += 3) {
      a.fromBufferAttribute(position, index.getX(t)).applyMatrix4(o.matrixWorld);
      b.fromBufferAttribute(position, index.getX(t + 1)).applyMatrix4(o.matrixWorld);
      c.fromBufferAttribute(position, index.getX(t + 2)).applyMatrix4(o.matrixWorld);
      const edge = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
      if (!roadWithin((a.x + b.x + c.x) / 3, (a.z + b.z + c.z) / 3, Math.ceil((edge + 16) / CELL) * CELL))
        continue;
      const n = Math.min(60, Math.ceil(edge / 1.5));
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          p.set(
            a.x + ((b.x - a.x) * i + (c.x - a.x) * j) / n,
            a.y + ((b.y - a.y) * i + (c.y - a.y) * j) / n,
            a.z + ((b.z - a.z) * i + (c.z - a.z) * j) / n,
          );
          if (!roadWithin(p.x, p.z, CELL)) continue;
          if (roadClearance(track, p.x, p.y, p.z, 6.4, -0.4) < -0.7)
            out.add(`${o.name} near ${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}`);
        }
      }
    }
  });
  return [...out];
}

function firstInstances(root: Object3D): number[] {
  const out: number[] = [];
  root.traverse((o) => {
    if (o instanceof InstancedMesh)
      out.push(...Array.from(o.instanceMatrix.array as Float32Array).slice(0, 64));
    else if (o instanceof Mesh)
      out.push(...Array.from(o.geometry.getAttribute('position').array as Float32Array).slice(0, 30));
  });
  return out;
}

function shaderMaterials(root: Object3D): ShaderMaterial[] {
  const out = new Set<ShaderMaterial>();
  root.traverse((o) => {
    const material = (o as Partial<Mesh>).material;
    if (material instanceof ShaderMaterial) out.add(material);
  });
  return [...out];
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
      expect(m.triangles).toBeGreaterThan(BUDGET[quality].triangles * 0.12);
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      scenery.dispose();
    });
  }

  it('has no wall, deck or beam passing through the driving corridor', () => {
    const scenery = buildMegacityScenery({ track, quality: 'high' });
    expect(surfaceIntrusions(track, scenery.group)).toEqual([]);
    scenery.dispose();
  });

  it('is denser at higher quality', () => {
    const [low, medium, high] = QUALITIES.map(
      (quality) => measure(buildMegacityScenery({ track, quality }).group).triangles,
    );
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

  it('shares one wrapped clock between all its shaders and advances it in update()', () => {
    const scenery = buildMegacityScenery({ track, quality: 'high' });
    const shaders = shaderMaterials(scenery.group);
    expect(shaders.length).toBeGreaterThanOrEqual(5);
    const clock = shaders[0]!.uniforms.uTime!;
    for (const m of shaders) expect(m.uniforms.uTime).toBe(clock);
    const camera = new PerspectiveCamera();
    scenery.update(12.5, 1 / 60, camera);
    expect(clock.value).toBeCloseTo(12.5, 5);
    // after an hour the clock the shaders see is still small: precision holds
    scenery.update(3600.25, 1 / 60, camera);
    expect(clock.value).toBeGreaterThanOrEqual(0);
    expect(clock.value).toBeLessThan(1000);
    expect(clock.value).toBeCloseTo(600.25, 3);
    // before the start the race clock is negative; the shaders never see that
    scenery.update(-3, 1 / 60, camera);
    expect(clock.value).toBeGreaterThanOrEqual(0);
    scenery.dispose();
  });

  it('gives every shader a cheaper path on Low and extras on High', () => {
    for (const quality of QUALITIES) {
      const scenery = buildMegacityScenery({ track, quality });
      for (const m of shaderMaterials(scenery.group)) {
        expect(m.defines.LOW === 1).toBe(quality === 'low');
        expect(m.defines.HIGH === 1).toBe(quality === 'high');
        expect(m.fragmentShader).toMatch(/#ifn?def LOW/);
        expect(m.toneMapped).toBe(false);
      }
      scenery.dispose();
    }
  });

  it('never lets a see-through surface write depth, and keeps them few on Low', () => {
    const scenery = buildMegacityScenery({ track, quality: 'low' });
    let layers = 0;
    scenery.group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const material = o.material as Material;
      if (!material.transparent) return;
      layers++;
      expect(material.depthWrite).toBe(false);
      expect(material.blending).toBe(AdditiveBlending);
      expect(o.userData.ignoreRoadCheck === true || o.parent?.userData.ignoreRoadCheck === true).toBe(true);
    });
    // signs, soft light, the glow round the horizon, light trails, searchlights, the airship's
    // ticker, the koi and the rain: only the glow and the rain can cover much of the screen
    expect(layers).toBeLessThanOrEqual(8);
    scenery.dispose();
  });

  it('has its cast: landmarks ahead, things that move, and the pieces that move them', () => {
    const scenery = buildMegacityScenery({ track, quality: 'medium' });
    for (const name of [
      'megacity-traffic',
      'megacity-traffic-trails',
      'megacity-searchlights',
      'megacity-beacons',
      'megacity-airship',
      'megacity-airship-sign',
      'megacity-koi',
      'megacity-glow-dome',
      'megacity-rain',
      'megacity-planet',
      'megacity-movers-0',
      'megacity-signs-0',
      'megacity-fx-0',
    ])
      expect(scenery.group.getObjectByName(name), name).toBeDefined();
    // every kind of shader-driven motion is present in the built geometry
    const modes = { body: new Set<number>(), sign: new Set<number>(), fx: new Set<number>() };
    scenery.group.traverse((o) => {
      if (!(o instanceof Mesh) || !(o.material instanceof ShaderMaterial)) return;
      const aux = o.geometry.getAttribute('aux');
      if (!aux) return;
      const key = o.material.name.replace('megacity-', '') as keyof typeof modes;
      if (!(key in modes)) return;
      for (let i = 0; i < aux.count; i += 4) modes[key].add(aux.getY(i));
    });
    // neon that blinks in sequence, buzzes and pulses; lifts, the train, swaying lanterns, drones
    for (const mode of [1, 2, 3, 10, 11, 12, 13])
      expect(modes.body.has(mode), `body mode ${mode}`).toBe(true);
    // tickers, hologram lettering, the eye, the drink, the arrows, the backdrop, the tunnel's fans
    for (const mode of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
      expect(modes.sign.has(mode), `sign mode ${mode}`).toBe(true);
    // beams, steam, light pools, the horizon glow, ribbons of light, drips off the tunnel's lintel
    for (const mode of [1, 2, 3, 4, 5, 6]) expect(modes.fx.has(mode), `fx mode ${mode}`).toBe(true);
    // the airship and the koi travel
    const camera = new PerspectiveCamera();
    const ship = scenery.group.getObjectByName('megacity-airship-group')!;
    const koi = scenery.group.getObjectByName('megacity-koi')!;
    scenery.update(0, 1 / 60, camera);
    const before = [ship.position.clone(), koi.position.clone()];
    scenery.update(8, 1 / 60, camera);
    expect(ship.position.distanceTo(before[0]!)).toBeGreaterThan(20);
    expect(koi.position.distanceTo(before[1]!)).toBeGreaterThan(5);
    scenery.dispose();
  });

  it('makes the underpass a place: parts on its walls, arches at its mouths, light on its ceiling', () => {
    const rb = track.main;
    const roofed: number[] = [];
    for (let i = 0; i < rb.n; i++) if ((rb.surface[i]! & SURF_TUNNEL) !== 0) roofed.push(i);
    expect(roofed.length).toBeGreaterThan(10);
    const first = roofed[0]!;
    const last = roofed[roofed.length - 1]!;
    // where a point is in the road's own frame at the nearest sample of the roofed stretch (and a little beyond)
    const local = (x: number, y: number, z: number): { i: number; lat: number; h: number } | null => {
      let best = -1;
      let bestD = 36;
      for (let i = first - 3; i <= last + 3; i++) {
        const d = (x - rb.pos[i * 3]!) ** 2 + (y - rb.pos[i * 3 + 1]!) ** 2 + (z - rb.pos[i * 3 + 2]!) ** 2;
        if (d < bestD * bestD) {
          bestD = Math.sqrt(d);
          best = i;
        }
      }
      if (best < 0) return null;
      const px = x - rb.pos[best * 3]!;
      const py = y - rb.pos[best * 3 + 1]!;
      const pz = z - rb.pos[best * 3 + 2]!;
      return {
        i: best,
        lat: px * rb.right[best * 3]! + py * rb.right[best * 3 + 1]! + pz * rb.right[best * 3 + 2]!,
        h: px * rb.up[best * 3]! + py * rb.up[best * 3 + 1]! + pz * rb.up[best * 3 + 2]!,
      };
    };
    for (const quality of QUALITIES) {
      const scenery = buildMegacityScenery({ track, quality });
      let onWalls = 0;
      let inCorners = 0;
      let overMouths = 0;
      let ceilingLight = 0;
      let wallLight = 0;
      const p = new Vector3();
      scenery.group.traverse((o) => {
        if (!(o instanceof Mesh) || o instanceof InstancedMesh) return;
        const solid = o.name.startsWith('megacity-city');
        const light = o.name.startsWith('megacity-signs');
        if (!solid && !light) return;
        const position = o.geometry.getAttribute('position');
        for (let v = 0; v < position.count; v++) {
          p.fromBufferAttribute(position, v);
          if (Math.abs(p.y - rb.pos[first * 3 + 1]!) > 20) continue;
          const q = local(p.x, p.y, p.z);
          if (!q) continue;
          const edge = rb.halfWidth[q.i]! + (q.lat < 0 ? rb.shoulderL[q.i]! : rb.shoulderR[q.i]!);
          const off = edge - Math.abs(q.lat);
          const inside = q.i > first + 1 && q.i < last - 1;
          if (solid && inside && off > 0.02 && off < 0.3 && q.h > 0 && q.h < 5) onWalls++;
          if (solid && inside && off > 0.02 && off < 0.75 && q.h > 5 && q.h < 6.5) inCorners++;
          if (solid && !inside && q.h > 7.9 && q.h < 12 && Math.abs(q.lat) < edge) overMouths++;
          if (light && inside && q.h > 6.3 && q.h < 6.5 && Math.abs(q.lat) < 3) ceilingLight++;
          if (light && inside && off > 0 && off < 0.2 && q.h > 1 && q.h < 5) wallLight++;
        }
      });
      expect(onWalls, `${quality}: pilasters, lamps and posters`).toBeGreaterThan(200);
      expect(inCorners, `${quality}: haunches and cable trunks`).toBeGreaterThan(200);
      expect(overMouths, `${quality}: lintels of the arches`).toBeGreaterThan(16);
      expect(ceilingLight, `${quality}: fans`).toBeGreaterThanOrEqual(8);
      expect(wallLight, `${quality}: chevrons and posters`).toBeGreaterThan(100);
      scenery.dispose();
    }
  });

  it('wraps the spiral tower in a band of running letters that climbs with the ramp', () => {
    const prop = track.props.find((q) => q.kind === 'spiralTower')!;
    const radius = typeof prop.params.radius === 'number' ? prop.params.radius : 18;
    for (const quality of QUALITIES) {
      const scenery = buildMegacityScenery({ track, quality });
      const signs = scenery.group.getObjectByName('megacity-signs-0') as Mesh;
      const position = signs.geometry.getAttribute('position');
      const aux = signs.geometry.getAttribute('aux');
      let lowest = Infinity;
      let highest = -Infinity;
      let letters = 0;
      for (let v = 0; v < position.count; v++) {
        if (aux.getY(v) !== 3) continue;
        const r = Math.hypot(position.getX(v) - prop.pos.x, position.getZ(v) - prop.pos.z);
        if (r < radius || r > radius + 0.5) continue;
        letters++;
        lowest = Math.min(lowest, position.getY(v));
        highest = Math.max(highest, position.getY(v));
      }
      // three quarters of a turn of letters, rising about as far as the ramp does
      expect(letters, quality).toBeGreaterThan(100);
      expect(highest - lowest, quality).toBeGreaterThan(10);
      // and it stays beside the road: nothing of the band is over it
      expect(findRoadIntrusions(track, scenery.group)).toEqual([]);
      scenery.dispose();
    }
  });

  it('keeps window walls steady: one seed per face, and a calm average far away', () => {
    const scenery = buildMegacityScenery({ track, quality: 'high' });
    const glass = shaderMaterials(scenery.group).find((m) => m.name === 'megacity-glass')!;
    // an interpolated seed wobbles from pixel to pixel and turns windows near a threshold into static
    expect(glass.vertexShader).toMatch(/flat out vec3 vAux/);
    expect(glass.fragmentShader).toMatch(/flat in vec3 vAux/);
    expect(glass.fragmentShader).toMatch(/fwidth/);
    scenery.dispose();
  });

  it('keeps swaying lantern strings and halo cards on Low, which has no bloom', () => {
    const scenery = buildMegacityScenery({ track, quality: 'low' });
    let swaying = 0;
    let halos = 0;
    scenery.group.traverse((o) => {
      if (!(o instanceof Mesh) || !(o.material instanceof ShaderMaterial)) return;
      const aux = o.geometry.getAttribute('aux');
      if (!aux) return;
      for (let i = 0; i < aux.count; i += 4) {
        if (o.material.name === 'megacity-body' && aux.getY(i) === 12) swaying++;
        if (o.material.name === 'megacity-fx' && aux.getY(i) === 0) halos++;
      }
    });
    expect(swaying).toBeGreaterThan(20);
    expect(halos).toBeGreaterThan(20);
    scenery.dispose();
  });

  it('frees every geometry, material and texture on dispose()', () => {
    const scenery = buildMegacityScenery({ track, quality: 'high' });
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    scenery.group.traverse((o) => {
      const mesh = o as Partial<Mesh>;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material && !Array.isArray(mesh.material)) materials.add(mesh.material);
    });
    let freedGeometries = 0;
    let freedMaterials = 0;
    let freedTextures = 0;
    for (const g of geometries) g.addEventListener('dispose', () => freedGeometries++);
    const textures = new Set<{ addEventListener(type: 'dispose', f: () => void): void }>();
    for (const m of materials) {
      m.addEventListener('dispose', () => freedMaterials++);
      const map = (m as { map?: unknown }).map;
      if (map) textures.add(map as never);
      if (m instanceof ShaderMaterial)
        for (const u of Object.values(m.uniforms))
          if (u.value && (u.value as { isTexture?: boolean }).isTexture) textures.add(u.value as never);
    }
    for (const t of textures) t.addEventListener('dispose', () => freedTextures++);
    expect(textures.size).toBeGreaterThanOrEqual(2);
    // The places of repeated things (traffic, drones) are a buffer of their own on the graphics card.
    const repeated: InstancedMesh[] = [];
    scenery.group.traverse((o) => {
      if (o instanceof InstancedMesh) repeated.push(o);
    });
    let freedRepeated = 0;
    for (const mesh of repeated) mesh.addEventListener('dispose', () => freedRepeated++);
    expect(repeated.length).toBeGreaterThan(0);
    scenery.dispose();
    expect(freedGeometries).toBe(geometries.size);
    expect(freedMaterials).toBeGreaterThanOrEqual(materials.size);
    expect(freedTextures).toBe(textures.size);
    expect(freedRepeated).toBe(repeated.length);
    expect(scenery.group.children.length).toBe(0);
  });

  it('hangs a set piece on every prop kind the track author placed', () => {
    const known = [
      'hologramGantry',
      'tunnelPortal',
      'spiralTower',
      'rooftopTower',
      'jumpArch',
      'trafficLights',
      'crossStreet',
      'arcadeSign',
      'hologramBillboard',
    ];
    for (const prop of track.props) expect(known).toContain(prop.kind);
  });

  it('also dresses a track with no props at all', () => {
    const oval: TrackRuntime = buildTrack(
      makeOvalDef('megacity', 'Oval', 'megacity', { straight: 180, radius: 48, halfWidth: 9 }),
    );
    const scenery = buildMegacityScenery({ track: oval, quality: 'low' });
    const m = measure(scenery.group);
    expect(m.objects).toBeLessThanOrEqual(BUDGET.low.objects);
    expect(m.triangles).toBeLessThanOrEqual(BUDGET.low.triangles);
    expect(findRoadIntrusions(oval, scenery.group)).toEqual([]);
    scenery.dispose();
  });
});
