import { describe, expect, it } from 'vitest';
import { Mesh, type BufferGeometry, type Material, type Object3D } from 'three';
import type { KartState } from '@/core/sim';
import { Item, PILOT_IDS, ROLLABLE_ITEMS, type Quality } from '@/core/types';
import {
  DRIFT_TIER_COLORS,
  createKartVisual,
  createPilotBust,
  disposePilotBust,
  getKartLayout,
} from './index';
import { sampleKartState } from './sample-state';

function meshes(root: Object3D): Mesh[] {
  const found: Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof Mesh) found.push(o);
  });
  return found;
}

function visibleMeshes(root: Object3D): Mesh[] {
  return meshes(root).filter((m) => {
    for (let o: Object3D | null = m; o; o = o.parent) if (!o.visible) return false;
    return true;
  });
}

function trianglesOf(mesh: Mesh): number {
  const geo = mesh.geometry as BufferGeometry;
  return (geo.getIndex()?.count ?? geo.getAttribute('position').count) / 3;
}

function allFinite(root: Object3D): boolean {
  let ok = true;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.matrixWorld.elements.every(Number.isFinite)) ok = false;
  });
  return ok;
}

/** Everything switched on at once: the worst case for draw calls and triangles. */
function busy(k: KartState): KartState {
  k.speed = 30;
  k.steer = 0.8;
  k.driftDir = 1;
  k.driftTier = 3;
  k.boostT = 1;
  k.boostMul = 1.3;
  k.shieldT = 5;
  k.item = Item.Seeker;
  k.input.brake = 1;
  return k;
}

describe('kart visuals', () => {
  const budgets: [Quality, number][] = [
    ['low', 2500],
    ['medium', 4000],
    ['high', 6000],
  ];

  for (const [quality, budget] of budgets) {
    it(`keeps every pilot within ${budget} triangles and 6 draw calls on ${quality}`, () => {
      for (const pilot of PILOT_IDS) {
        const visual = createKartVisual(pilot, 3, quality);
        const all = meshes(visual.object);
        expect(all.length, pilot).toBeLessThanOrEqual(6);
        const t = visual.triangles;
        expect(t).toBeDefined();
        if (t) expect(t.solid + t.glow + t.shards + t.shield + t.icon, pilot).toBeLessThanOrEqual(budget);
        // What the report says must be what the meshes hold.
        const held = all.reduce((sum, m) => sum + trianglesOf(m), 0);
        if (t) expect(held).toBeLessThanOrEqual(t.solid + t.glow + t.shards + t.shield + t.icon);
        visual.dispose();
      }
    });
  }

  it('draws two meshes when idle and at most five with everything on', () => {
    const visual = createKartVisual('nova', 0, 'low');
    const k = sampleKartState(0, 'nova', 0);
    visual.update(k, 1 / 60, 0);
    expect(visibleMeshes(visual.object)).toHaveLength(2);
    busy(k);
    for (let i = 0; i < 30; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object)).toHaveLength(5);
    visual.dispose();
  });

  it('shares two materials across all karts', () => {
    const visuals = PILOT_IDS.map((pilot, seat) => createKartVisual(pilot, seat, 'low'));
    const materials = new Set<Material>();
    for (const v of visuals) for (const m of meshes(v.object)) materials.add(m.material as Material);
    expect(materials.size).toBe(2);
    for (const v of visuals) v.dispose();
  });

  it('gives every pilot a different outline', () => {
    const outlines = new Set<string>();
    for (const pilot of PILOT_IDS) {
      const bust = createPilotBust(pilot);
      const geo = (meshes(bust)[0] as Mesh).geometry;
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      outlines.add(
        box ? [box.min.x, box.max.x, box.max.y, box.min.z, box.max.z].map((n) => n.toFixed(2)).join() : pilot,
      );
      expect(meshes(bust).length).toBeLessThanOrEqual(2);
      disposePilotBust(bust);
    }
    expect(outlines.size).toBe(PILOT_IDS.length);
  });

  it('stays finite through every state, odd time steps included', () => {
    for (const pilot of PILOT_IDS) {
      const visual = createKartVisual(pilot, 1, 'low');
      const k = sampleKartState(1, pilot, 1);
      const steps: ((k: KartState) => void)[] = [
        (s) => busy(s),
        (s) => ((s.hopT = 0.2), (s.grounded = false)),
        (s) => ((s.hopT = 0), (s.grounded = true), (s.spinT = 1), (s.invulnT = 1)),
        (s) => ((s.spinT = 0), (s.warpT = 2), (s.rouletteT = 1)),
        (s) => ((s.warpT = 0), (s.stallT = 1), (s.driftDir = 0), (s.speed = 0)),
        (s) => ((s.stallT = 0), (s.respawnT = 1)),
        (s) => ((s.respawnT = 0), (s.finished = true), (s.input.lookBack = true)),
      ];
      let time = -3;
      for (const step of steps) {
        step(k);
        for (const dt of [0, 1 / 60, 1 / 30, 0.5, 1 / 60, 1 / 60]) {
          time += dt;
          visual.update(k, dt, time);
          expect(allFinite(visual.object), `${pilot} at ${time}`).toBe(true);
        }
      }
      for (const item of ROLLABLE_ITEMS) {
        k.rouletteT = 0;
        k.item = item;
        visual.update(k, 1 / 60, time);
        expect(visibleMeshes(visual.object).length).toBeGreaterThanOrEqual(3);
      }
      visual.dispose();
    }
  });

  it('shows state through visibility: blink, shield, icon, sparks', () => {
    const visual = createKartVisual('rook', 2, 'low');
    const k = sampleKartState(2, 'rook', 2);
    visual.update(k, 1 / 60, 0);
    const idle = visibleMeshes(visual.object).length;

    k.shieldT = 3;
    visual.update(k, 1 / 60, 0);
    expect(visibleMeshes(visual.object).length).toBe(idle + 1);
    k.shieldT = 0;

    k.rouletteT = 1;
    visual.update(k, 1 / 60, 0);
    expect(visibleMeshes(visual.object).length).toBe(idle + 1);
    k.rouletteT = 0;

    k.driftDir = -1;
    k.driftTier = 2;
    k.speed = 20;
    for (let i = 0; i < 20; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object).length).toBe(idle + 1);
    k.driftDir = 0;
    for (let i = 0; i < 90; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object).length).toBe(idle);

    // Blinking: over a second of invulnerability the body is sometimes hidden, mostly shown.
    k.invulnT = 1;
    let hidden = 0;
    for (let i = 0; i < 60; i++) {
      visual.update(k, 1 / 60, i / 60);
      if (visibleMeshes(visual.object).length < idle) hidden++;
    }
    expect(hidden).toBeGreaterThan(5);
    expect(hidden).toBeLessThan(40);
    visual.dispose();
  });

  it('leans into the turn by about 12 degrees and no further', () => {
    const visual = createKartVisual('pix', 0, 'low');
    const k = sampleKartState(0, 'pix', 0);
    k.steer = 1;
    for (let i = 0; i < 120; i++) visual.update(k, 1 / 60, i / 60);
    const body = visual.object.children[0] as Object3D;
    // Steering right rolls the body to the right: a negative turn about the forward (-Z) axis' opposite.
    expect(body.rotation.z).toBeLessThan(-0.18);
    expect(body.rotation.z).toBeGreaterThan(-0.23);
    visual.dispose();
  });

  it('frees its geometry, and the shared materials with the last kart', () => {
    const a = createKartVisual('mimi', 0, 'low');
    const b = createKartVisual('blip', 1, 'low');
    const own = meshes(a.object)
      .slice(0, 2)
      .map((m) => m.geometry as BufferGeometry);
    const material = (meshes(a.object)[0] as Mesh).material as Material;
    let geometriesFreed = 0;
    let materialFreed = false;
    for (const geo of own) geo.addEventListener('dispose', () => geometriesFreed++);
    material.addEventListener('dispose', () => (materialFreed = true));
    a.dispose();
    expect(geometriesFreed).toBe(2);
    expect(materialFreed).toBe(false);
    b.dispose();
    expect(materialFreed).toBe(true);
    // A new kart after a full release gets fresh materials, not disposed ones.
    const c = createKartVisual('pix', 0, 'low');
    expect((meshes(c.object)[0] as Mesh).material).not.toBe(material);
    c.dispose();
  });

  it('exposes three distinct tier colours and a layout per pilot', () => {
    expect(new Set(DRIFT_TIER_COLORS.slice(1)).size).toBe(3);
    for (const pilot of PILOT_IDS) {
      const layout = getKartLayout(pilot);
      expect(layout.halfWidth).toBeLessThanOrEqual(0.95);
      expect(layout.halfLength).toBeLessThanOrEqual(1.35);
    }
  });
});
