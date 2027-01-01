import { describe, expect, it } from 'vitest';
import { Mesh, type BufferGeometry, type Material, type Object3D, type SkinnedMesh } from 'three';
import type { KartState } from '@/core/sim';
import { Item, PILOT_IDS, ROLLABLE_ITEMS, type Quality } from '@/core/types';
import {
  DRIFT_TIER_COLORS,
  createKartVisual,
  createPilotBust,
  disposePilotBust,
  getKartLayout,
} from './index';
import { Bone } from './chassis';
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
  // A kart with its pilot, as it is always drawn: the solid mesh and the glow mesh.
  const budgets: [Quality, number][] = [
    ['low', 1800],
    ['medium', 3500],
    ['high', 6000],
  ];
  // What can show on top of that for a while: sparks or smoke, the shield bubble, the item icon,
  // the carrier beam.
  const EXTRAS = 800;

  for (const [quality, budget] of budgets) {
    it(`keeps every pilot within ${budget} triangles in 2 draw calls on ${quality}`, () => {
      const report: string[] = [];
      for (const pilot of PILOT_IDS) {
        const visual = createKartVisual(pilot, 3, quality);
        const all = meshes(visual.object);
        expect(all.length, pilot).toBeLessThanOrEqual(7);
        const t = visual.triangles;
        expect(t).toBeDefined();
        if (!t) continue;
        report.push(`${pilot} ${t.solid}+${t.glow}`);
        expect(t.solid + t.glow, pilot).toBeLessThanOrEqual(budget);
        const extras = t.shards + t.shield + t.icon + (t.state ?? 0);
        expect(extras, pilot).toBeLessThanOrEqual(EXTRAS);
        // What the report says must be what the meshes hold (the beam is held even while hidden).
        const held = all.reduce((sum, m) => sum + trianglesOf(m), 0);
        expect(held).toBeLessThanOrEqual(t.solid + t.glow + extras + (t.state ?? 0));
        visual.update(sampleKartState(3, pilot, 3), 1 / 60, 0);
        expect(visibleMeshes(visual.object), pilot).toHaveLength(2);
        visual.dispose();
      }
      console.log(`${quality}: ${report.join(', ')}`);
    });
  }

  it('bakes light into the colours and keeps every normal whole', () => {
    for (const pilot of PILOT_IDS) {
      const visual = createKartVisual(pilot, 0, 'medium');
      const geo = (meshes(visual.object)[0] as Mesh).geometry as BufferGeometry;
      const color = geo.getAttribute('aColor');
      const normal = geo.getAttribute('normal');
      const position = geo.getAttribute('position');
      expect(geo.getAttribute('aGloss').count).toBe(position.count);
      let darkest = Infinity;
      let brightest = 0;
      for (let i = 0; i < position.count; i++) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
        expect(length, `${pilot} normal ${i}`).toBeGreaterThan(0.99);
        expect(length).toBeLessThan(1.01);
        for (const v of [position.getX(i), position.getY(i), position.getZ(i), color.getX(i)]) {
          expect(Number.isFinite(v)).toBe(true);
        }
        const level = Math.max(color.getX(i), color.getY(i), color.getZ(i));
        darkest = Math.min(darkest, level);
        brightest = Math.max(brightest, level);
      }
      // Shadowed creases and bright tops: the colours are not flat.
      expect(brightest).toBeGreaterThan(0.8);
      expect(darkest).toBeLessThan(0.05);
      visual.dispose();
    }
  });

  it('fits the footprint the simulation uses', () => {
    for (const pilot of PILOT_IDS) {
      const visual = createKartVisual(pilot, 0, 'high');
      const geo = (meshes(visual.object)[0] as Mesh).geometry as BufferGeometry;
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      const layout = getKartLayout(pilot);
      expect(box).not.toBeNull();
      if (!box) continue;
      // The body is as wide and long as the layout says (to within a hand), and sits on its pods.
      expect(box.max.x, pilot).toBeLessThanOrEqual(layout.halfWidth + 0.12);
      expect(box.max.x, pilot).toBeGreaterThanOrEqual(layout.halfWidth - 0.12);
      expect(-box.min.z, pilot).toBeLessThanOrEqual(layout.halfLength + 0.12);
      expect(box.max.z, pilot).toBeLessThanOrEqual(layout.halfLength + 0.12);
      expect(box.max.z, pilot).toBeGreaterThanOrEqual(layout.nozzle[2] - 0.02);
      expect(box.min.y, pilot).toBeGreaterThan(0.05);
      expect(box.max.y, pilot).toBeLessThan(layout.iconY - 0.15);
      // The simulation's kart is a disc 1.1 m in radius. The models have always been a little
      // longer than that (nose and nozzles); no corner reaches further out than the old ones did.
      const position = geo.getAttribute('position');
      let reach = 0;
      for (let i = 0; i < position.count; i++)
        reach = Math.max(reach, Math.hypot(position.getX(i), position.getZ(i)));
      expect(reach, pilot).toBeLessThan(1.6);
      visual.dispose();
    }
  });

  it('blinks, steers the yoke, turns the fan and cheers without allocating bones', () => {
    const visual = createKartVisual('zazz', 1, 'low', { reducedMotion: false });
    const skinned = meshes(visual.object)[0] as Mesh & { skeleton: { bones: Object3D[] } };
    const bones = skinned.skeleton.bones;
    const k = sampleKartState(1, 'zazz', 1);
    let shut = 0;
    for (let i = 0; i < 600; i++) {
      visual.update(k, 1 / 60, i / 60);
      if ((bones[7] as Object3D).scale.x > 0.5) shut++;
    }
    // Ten seconds: a few blinks, each a fraction of a second.
    expect(shut).toBeGreaterThan(5);
    expect(shut).toBeLessThan(120);
    k.steer = 1;
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, 10 + i / 60);
    expect((bones[8] as Object3D).rotation.z).toBeLessThan(-0.4);
    expect((bones[9] as Object3D).rotation.y + (bones[9] as Object3D).rotation.z).not.toBe(0);
    k.steer = 0;
    k.finished = true;
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, 11 + i / 60);
    expect((bones[3] as Object3D).rotation.x).toBeGreaterThan(1.5);
    expect((bones[4] as Object3D).rotation.x).toBeGreaterThan(1.5);
    // A hit: eyes shut at once.
    k.finished = false;
    k.spinT = 1;
    visual.update(k, 1 / 60, 12.1);
    expect((bones[7] as Object3D).scale.x).toBe(1);
    visual.dispose();
  });

  it('keeps still what reduced motion asks to keep still', () => {
    const visual = createKartVisual('pix', 0, 'low', { reducedMotion: true });
    const k = sampleKartState(0, 'pix', 0);
    k.invulnT = 1;
    k.stallT = 1;
    for (let i = 0; i < 60; i++) {
      visual.update(k, 1 / 60, i / 60);
      // No flicker and no judder: the body is always drawn and never shaken sideways.
      expect(visibleMeshes(visual.object).length).toBeGreaterThanOrEqual(2);
      expect((visual.object.children[0] as Object3D).position.x).toBe(0);
    }
    visual.dispose();
  });

  it('draws two meshes when idle and at most five with everything on', () => {
    const visual = createKartVisual('nova', 0, 'low');
    const k = sampleKartState(0, 'nova', 0);
    visual.update(k, 1 / 60, 0);
    expect(visibleMeshes(visual.object)).toHaveLength(2);
    // Drifting adds nothing here: drift sparks belong to the effects layer.
    busy(k);
    for (let i = 0; i < 30; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object)).toHaveLength(4);
    // Warp Drive adds nothing to the model: its streaks and hoops belong to the effects layer,
    // and the kart keeps its own colours through it.
    k.warpT = 2;
    for (let i = 0; i < 30; i++) visual.update(k, 1 / 60, 1 + i / 60);
    expect(visibleMeshes(visual.object)).toHaveLength(4);
    // A rival in the way is thinned out, and hidden outright at nothing.
    visual.setFade?.(0.25);
    expect(visual.object.visible).toBe(true);
    visual.setFade?.(0);
    expect(visual.object.visible).toBe(false);
    visual.setFade?.(1);
    expect(visual.object.visible).toBe(true);
    visual.dispose();
  });

  it('burns one flame per nozzle: the boost flame replaces the cruising one', () => {
    const visual = createKartVisual('nova', 0, 'medium');
    const k = sampleKartState(0, 'nova', 0);
    k.speed = 29;
    const bones = (): { flame: Object3D; boost: Object3D } => {
      const skeleton = (meshes(visual.object)[0] as SkinnedMesh).skeleton;
      return { flame: skeleton.bones[Bone.Flame]!, boost: skeleton.bones[Bone.Boost]! };
    };
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, i / 60);
    expect(bones().flame.scale.z).toBeGreaterThan(0.5);
    expect(bones().boost.scale.z).toBeLessThan(0.01);
    k.boostT = 1;
    k.boostMul = 1.5;
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, 1 + i / 60);
    expect(bones().flame.scale.z).toBeLessThan(0.01);
    expect(bones().flame.scale.x).toBeLessThan(0.01);
    // Long, and never wider than the nozzle it comes from.
    expect(bones().boost.scale.z).toBeGreaterThan(1.1);
    expect(bones().boost.scale.z).toBeLessThanOrEqual(1.5 * 1.15);
    expect(bones().boost.scale.x).toBeLessThanOrEqual(1.1);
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

  it('shows state through visibility: blink, shield, icon, stall smoke', () => {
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

    // A drift draws nothing of the kart's own (the effects layer throws the sparks) …
    k.driftDir = -1;
    k.driftTier = 2;
    k.speed = 20;
    for (let i = 0; i < 20; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object).length).toBe(idle);
    k.driftDir = 0;
    // … a stalled engine smokes, and stops.
    k.stallT = 1;
    for (let i = 0; i < 30; i++) visual.update(k, 1 / 60, i / 60);
    expect(visibleMeshes(visual.object).length).toBe(idle + 1);
    k.stallT = 0;
    for (let i = 0; i < 120; i++) visual.update(k, 1 / 60, i / 60);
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

  it('gives every kart its own proportions, never more than a fifth from its class', () => {
    const shapes = new Set<string>();
    for (const pilot of PILOT_IDS) {
      const layout = getKartLayout(pilot);
      shapes.add(`${layout.halfWidth.toFixed(3)} ${layout.halfLength.toFixed(3)}`);
      // The nozzles, spark corners and seat moved with the hull.
      expect(layout.nozzle[2], pilot).toBeLessThanOrEqual(layout.halfLength + 0.12);
      expect(layout.spark[0], pilot).toBeLessThanOrEqual(layout.halfWidth + 0.05);
      expect(Math.abs(layout.seat[0]), pilot).toBeLessThan(1e-6);
    }
    expect(shapes.size).toBe(PILOT_IDS.length);
    const light = ['pix', 'blip', 'sprocket'] as const;
    const lengths = light.map((pilot) => getKartLayout(pilot).halfLength);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeGreaterThan(1.1);
    expect(Math.max(...lengths) / Math.min(...lengths)).toBeLessThan(1.25);
  });

  it('turns the head into a corner, sets the brow on a boost and raises it on a hit', () => {
    const visual = createKartVisual('boulder', 7, 'medium', { reducedMotion: false });
    const skinned = meshes(visual.object)[0] as Mesh & { skeleton: { bones: Object3D[] } };
    const bones = skinned.skeleton.bones;
    expect(bones.length).toBe(15);
    const k = sampleKartState(7, 'boulder', 7);
    for (let i = 0; i < 90; i++) visual.update(k, 1 / 60, i / 60);
    const rest = (bones[13] as Object3D).position.y;
    k.steer = 1;
    for (let i = 0; i < 90; i++) visual.update(k, 1 / 60, 2 + i / 60);
    // Between 30 and 40 degrees: enough for the chase camera to catch a cheek.
    const yaw = Math.abs((bones[2] as Object3D).rotation.y);
    expect(yaw).toBeGreaterThan(0.52);
    expect(yaw).toBeLessThan(0.7);
    k.steer = -1;
    const right = (bones[2] as Object3D).rotation.y;
    for (let i = 0; i < 90; i++) visual.update(k, 1 / 60, 4 + i / 60);
    expect(Math.sign((bones[2] as Object3D).rotation.y)).toBe(-Math.sign(right));
    k.steer = 0;
    k.boostT = 1;
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, 6 + i / 60);
    const set = (bones[13] as Object3D).position.y;
    expect(set).toBeLessThan(rest - 0.01);
    // The crystals on the back light up with the boost.
    expect((bones[14] as Object3D).scale.x).toBeGreaterThan(0.9);
    k.boostT = 0;
    k.spinT = 1;
    for (let i = 0; i < 60; i++) visual.update(k, 1 / 60, 8 + i / 60);
    expect((bones[13] as Object3D).position.y).toBeGreaterThan(rest + 0.01);
    expect((bones[14] as Object3D).scale.x).toBeLessThan(0.1);
    visual.dispose();
  });

  it('flashes the beacon on a pack once a second, and holds it lit when motion is reduced', () => {
    for (const reducedMotion of [false, true]) {
      const visual = createKartVisual('nova', 3, 'low', { reducedMotion });
      const skinned = meshes(visual.object)[0] as Mesh & { skeleton: { bones: Object3D[] } };
      const signal = skinned.skeleton.bones[14] as Object3D;
      const k = sampleKartState(3, 'nova', 3);
      let lit = 0;
      for (let i = 0; i < 330; i++) {
        visual.update(k, 1 / 60, i / 60);
        if (signal.scale.x > 0.5) lit++;
      }
      if (reducedMotion) expect(lit).toBe(330);
      else {
        expect(lit).toBeGreaterThan(60);
        expect(lit).toBeLessThan(170);
      }
      visual.dispose();
    }
  });

  it('knocks a raised shield when something homes in, and leaves it alone under reduced motion', () => {
    for (const reducedMotion of [false, true]) {
      const visual = createKartVisual('mimi', 5, 'medium', { reducedMotion });
      const k = sampleKartState(5, 'mimi', 5);
      k.shieldT = 5;
      for (let i = 0; i < 120; i++) visual.update(k, 1 / 60, i / 60);
      const shield = visibleMeshes(visual.object).find((m) => m.name === 'shield') as Mesh | undefined;
      expect(shield, 'shield mesh').toBeDefined();
      if (!shield) continue;
      const before = shield.scale.y;
      visual.react?.('targeted');
      let lowest = before;
      for (let i = 0; i < 12; i++) {
        visual.update(k, 1 / 60, 2 + i / 60);
        lowest = Math.min(lowest, shield.scale.y);
      }
      if (reducedMotion) expect(lowest).toBeGreaterThan(before * 0.97);
      else expect(lowest).toBeLessThan(before * 0.93);
      visual.dispose();
    }
  });
});
