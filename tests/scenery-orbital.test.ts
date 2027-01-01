import { InstancedMesh, LineSegments, Mesh, PerspectiveCamera, Points, ShaderMaterial, Vector3, type Material, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import type { Quality } from '@/core/types';
import { roadClearance } from '@/render/scenery/common/placement';
import { findRoadIntrusions } from '@/render/scenery/common/roadcheck';
import { buildOrbitalScenery } from '@/render/scenery/orbital';
import { makeFrame, SURF_GAP } from '@/core/track';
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

  const materialsOf = (root: Object3D): Material[] => {
    const out = new Set<Material>();
    root.traverse((o) => {
      if (o instanceof Mesh || o instanceof Points || o instanceof LineSegments) for (const m of Array.isArray(o.material) ? o.material : [o.material]) out.add(m);
    });
    return [...out];
  };

  it('drives every shader from one clock, wrapped so it stays precise after an hour', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    const clocks = new Set<unknown>();
    let shaders = 0;
    for (const m of materialsOf(scenery.group)) {
      if (!(m instanceof ShaderMaterial) || !m.uniforms.uTime) continue;
      shaders++;
      clocks.add(m.uniforms.uTime);
      expect(m.vertexShader + m.fragmentShader).toContain('uniform highp float uTime');
    }
    expect(shaders).toBeGreaterThanOrEqual(4);
    expect(clocks.size).toBe(1);
    const clock = [...clocks][0] as { value: number };
    scenery.update(12.5, 1 / 60, new PerspectiveCamera());
    expect(clock.value).toBeCloseTo(12.5, 5);
    scenery.update(3600 + 7.25, 1 / 60, new PerspectiveCamera());
    expect(clock.value).toBeCloseTo(607.25, 3);
    expect(clock.value).toBeLessThan(1000);
    scenery.dispose();
  });

  it('gives every shader a cheaper path on Low, and a calm one for reduced motion', () => {
    const low = buildOrbitalScenery({ track, quality: 'low' });
    const high = buildOrbitalScenery({ track, quality: 'high' });
    const calm = buildOrbitalScenery({ track, quality: 'high', reducedMotion: true } as Parameters<typeof buildOrbitalScenery>[0]);
    const named = (root: Object3D, name: string): ShaderMaterial => materialsOf(root).find((m): m is ShaderMaterial => m instanceof ShaderMaterial && m.name === name)!;
    for (const name of ['halo-glow', 'halo-fx', 'halo-planet', 'halo-moon', 'halo-ship']) {
      expect(named(low.group, name).fragmentShader, name).toContain('#define LOW');
      expect(named(high.group, name).fragmentShader, name).not.toContain('#define LOW');
      expect(named(high.group, name).fragmentShader, name).not.toContain('#define CALM');
    }
    for (const name of ['halo-glow', 'halo-fx', 'halo-planet', 'halo-ship']) expect(named(calm.group, name).fragmentShader, name).toContain('#define CALM');
    // no loop runs longer than eight turns
    for (const m of materialsOf(high.group)) {
      if (!(m instanceof ShaderMaterial)) continue;
      for (const loop of m.fragmentShader.matchAll(/for \(int i = 0; i < (\w+);/g)) expect(loop[1]).toBe('OCTAVES');
      for (const def of m.fragmentShader.matchAll(/#define OCTAVES (\d+)/g)) expect(Number(def[1])).toBeLessThanOrEqual(8);
    }
    low.dispose();
    high.dispose();
    calm.dispose();
  });

  it('never lets a see-through surface write depth, and uses no texture or asset', () => {
    for (const quality of ['low', 'high'] as const) {
      const scenery = buildOrbitalScenery({ track, quality });
      for (const m of materialsOf(scenery.group)) {
        if (m.transparent) expect(m.depthWrite, m.name).toBe(false);
        expect((m as Material & { map?: unknown }).map ?? null).toBeNull();
        if (m instanceof ShaderMaterial) for (const u of Object.values(m.uniforms)) expect((u.value as { isTexture?: boolean } | null)?.isTexture ?? false).toBe(false);
      }
      scenery.dispose();
    }
  });

  it('has its moving parts, its lights and its life on every tier', () => {
    for (const quality of ['low', 'medium', 'high'] as const) {
      const scenery = buildOrbitalScenery({ track, quality });
      for (const name of ['station', 'station-moving', 'station-glow', 'station-fields', 'planet', 'planet-atmosphere', 'moon', 'sun-flare', 'ships', 'tankers', 'couriers', 'satellites', 'drones', 'breach-debris', 'breach-ice', 'signal-lamps']) {
        expect(scenery.group.getObjectByName(name), `${name} on ${quality}`).toBeDefined();
      }
      const moving = scenery.group.getObjectByName('station-moving') as Mesh;
      const kinds = new Set<number>();
      const axis = moving.geometry.getAttribute('mAxis');
      for (let i = 0; i < axis.count; i++) kinds.add(axis.getW(i));
      // spin (radar), swing (robot heads and arms), slide (cranes), travel (conveyor crates)
      for (const kind of [1, 2, 3, 4]) expect(kinds.has(kind), `motion ${kind} on ${quality}`).toBe(true);
      const glow = scenery.group.getObjectByName('station-glow') as Mesh;
      const effects = new Set<number>();
      const aux = glow.geometry.getAttribute('aux');
      for (let i = 0; i < aux.count; i++) effects.add(aux.getX(i));
      // steady, chase, blink, strobe, windows, screens, flow, heat, welding arc
      for (const effect of [0, 1, 2, 3, 4, 5, 6, 7, 8]) expect(effects.has(effect), `glow effect ${effect} on ${quality}`).toBe(true);
      const light = scenery.group.getObjectByName('station-fields') as Mesh;
      const lights = new Set<number>();
      const lightAux = light.geometry.getAttribute('aux');
      for (let i = 0; i < lightAux.count; i++) lights.add(lightAux.getX(i));
      // halo cards, force field, hologram, beacon cone, comet tail, steam, glass, sparks
      for (const effect of quality === 'low' ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3, 4, 5, 6, 7, 9]) expect(lights.has(effect), `light effect ${effect} on ${quality}`).toBe(true);
      scenery.dispose();
    }
  });

  it('dresses the hull breach where the hole in the road is, read from the surface flags', () => {
    const rb = track.main;
    let first = -1;
    let last = -1;
    for (let k = 0; k < rb.n; k++) {
      if ((rb.surface[k]! & SURF_GAP) === 0) continue;
      if (first < 0) first = k;
      last = k;
    }
    expect(first).toBeGreaterThan(0);
    const mid = Math.round((first + last) / 2);
    const hole = new Vector3(rb.pos[mid * 3]!, rb.pos[mid * 3 + 1]!, rb.pos[mid * 3 + 2]!);
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    const ice = scenery.group.getObjectByName('breach-ice') as Points;
    ice.geometry.computeBoundingSphere();
    expect(ice.geometry.boundingSphere!.center.distanceTo(hole)).toBeLessThan(8);
    // nothing solid hangs in the hole's flight path: the corridor check above covers the road,
    // this covers the air over the hole itself, up to 9 m
    const p = new Vector3();
    scenery.group.traverse((o) => {
      if (!(o instanceof Mesh) || o instanceof InstancedMesh || !o.name.startsWith('station') || o.userData.ignoreRoadCheck === true) return;
      const position = o.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i += 3) {
        p.fromBufferAttribute(position, i);
        const dx = p.x - hole.x;
        const dz = p.z - hole.z;
        if (Math.abs(dx) < 7 && Math.abs(dz) < 6) expect(p.y < hole.y - 0.4 || p.y > hole.y + 9, `${o.name} at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`).toBe(true);
      }
    });
    scenery.dispose();
  });

  it('frees every geometry and material when disposed', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'medium' });
    let live = 0;
    scenery.group.traverse((o) => {
      if (!(o instanceof Mesh || o instanceof Points || o instanceof LineSegments)) return;
      live++;
      o.geometry.addEventListener('dispose', () => live--);
    });
    const materials = materialsOf(scenery.group);
    let liveMaterials = materials.length;
    for (const m of materials) m.addEventListener('dispose', () => liveMaterials--);
    expect(live).toBeGreaterThan(10);
    scenery.dispose();
    expect(live).toBe(0);
    expect(liveMaterials).toBe(0);
  });

  it('keeps the big see-through layers on Low to two: the hangar door field and the airlock curtain', () => {
    const fieldsOf = (quality: 'low' | 'high'): { shields: number; glass: number } => {
      const scenery = buildOrbitalScenery({ track, quality });
      const mesh = scenery.group.getObjectByName('station-fields') as Mesh;
      const position = mesh.geometry.getAttribute('position');
      const aux = mesh.geometry.getAttribute('aux');
      const index = mesh.geometry.getIndex()!;
      const a = new Vector3();
      const b = new Vector3();
      const c = new Vector3();
      let shields = 0;
      let glass = 0;
      for (let i = 0; i < index.count; i += 3) {
        const kind = Math.round(aux.getX(index.getX(i)));
        if (kind !== 1 && kind !== 6) continue;
        a.fromBufferAttribute(position, index.getX(i));
        b.fromBufferAttribute(position, index.getX(i + 1));
        c.fromBufferAttribute(position, index.getX(i + 2));
        const area = b.sub(a).cross(c.sub(a)).length() / 2;
        if (kind === 1 && area > 20) shields++;
        else glass++;
      }
      scenery.dispose();
      return { shields: shields / 2, glass };
    };
    const low = fieldsOf('low');
    expect(low.shields).toBeLessThanOrEqual(2);
    // on Low the only glass is the greenhouse domes and the glint lying on the solar panels, which
    // are solid behind it: the skin round the glass tube is left to the tiers above
    const high = fieldsOf('high');
    expect(high.shields).toBeGreaterThanOrEqual(2);
    expect(low.glass).toBeLessThan(high.glass * 0.6);
  });
  it('spans the open bridge with signal gantries on every tier, all of them above the 7 m of headroom', () => {
    const sAirlock = track.tags.get('airlock')!.s;
    const sGlassIn = track.tags.get('glassIn')!.s;
    const frame = makeFrame();
    const p = new Vector3();
    for (const quality of ['low', 'medium', 'high'] as const) {
      const scenery = buildOrbitalScenery({ track, quality });
      const station = scenery.group.getObjectByName('station') as Mesh;
      const position = station.geometry.getAttribute('position');
      // how much of the station stands over the road (within its width) along the open bridge
      const over = new Set<number>();
      for (let s = sAirlock + 20; s < sGlassIn - 4; s += 1) {
        track.frameAt(0, s, frame);
        for (let i = 0; i < position.count; i++) {
          p.fromBufferAttribute(position, i);
          const dx = p.x - frame.p.x;
          const dy = p.y - frame.p.y;
          const dz = p.z - frame.p.z;
          if (Math.abs(dx * frame.t.x + dy * frame.t.y + dz * frame.t.z) > 0.8) continue;
          const d = dx * frame.r.x + dy * frame.r.y + dz * frame.r.z;
          const h = dx * frame.n.x + dy * frame.n.y + dz * frame.n.z;
          if (Math.abs(d) < frame.halfWidth - 0.5 && h > 0.4 && h < 14) {
            expect(h).toBeGreaterThan(7);
            over.add(Math.round(s / 10));
          }
        }
      }
      expect(over.size).toBeGreaterThanOrEqual(1);
      scenery.dispose();
    }
  });

  it('never lets a warning strobe drop to black, and keeps the glass tube skin clear when looked through', () => {
    const scenery = buildOrbitalScenery({ track, quality: 'high' });
    const glow = (scenery.group.getObjectByName('station-glow') as Mesh).material as ShaderMaterial;
    const fields = (scenery.group.getObjectByName('station-fields') as Mesh).material as ShaderMaterial;
    // the strobe rests at a dark-glass glow and swells smoothly
    expect(glow.fragmentShader).toMatch(/k = 0\.3 \+ 1\.3 \* beat/);
    expect(glow.fragmentShader).not.toMatch(/0\.12 \+ 1\.25/);
    // the shell mode of the glass has no constant term: face-on it adds nothing but the streak
    expect(fields.fragmentShader).toMatch(/vFx\.y > 0\.5 \? edge \* edge \* 0\.32 \+ streak/);
    const aux = (scenery.group.getObjectByName('station-fields') as Mesh).geometry.getAttribute('aux');
    let shell = 0;
    for (let i = 0; i < aux.count; i++) if (Math.round(aux.getX(i)) === 6 && aux.getY(i) > 0.5) shell++;
    expect(shell).toBeGreaterThan(100);
    scenery.dispose();
    // and Low still goes without the skin altogether
    const low = buildOrbitalScenery({ track, quality: 'low' });
    const lowAux = (low.group.getObjectByName('station-fields') as Mesh).geometry.getAttribute('aux');
    for (let i = 0; i < lowAux.count; i++) expect(Math.round(lowAux.getX(i)) === 6 && lowAux.getY(i) > 0.5).toBe(false);
    low.dispose();
  });
});
