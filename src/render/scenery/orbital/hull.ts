/** The hull breach under the low-gravity jump, its tumbling debris, and the big hull fittings. */
import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, InstancedMesh, Matrix4, MeshLambertMaterial, Points, Quaternion, Vector3, type Group } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { add, at, mad, mul, norm, shade, sub, type Basis, type RGB, type V } from './geo';
import { C, N, basisOf, clearance, deckBasis, halo, placeAt, standAt, withFx, type Kit, type Place } from './kit';
import type { Deck } from './deck';
import { beacon, robot, sparks } from './parts';
import { glitterMaterial } from './shaders';

export interface Debris {
  update(time: number): void;
}

/** Furthest a point of the debris model lies from its centre, and how far a piece drifts, metres. */
const CHUNK_REACH = 3;
const DRIFT = 0.9;
const m4 = new Matrix4();
const q = new Quaternion();
const p3 = new Vector3();
const s3 = new Vector3();

function chunkModel(): BufferGeometry {
  const paint = (g: BufferGeometry, c: RGB): BufferGeometry => {
    const n = g.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) colors.set(c, i * 3);
    g.setAttribute('color', new BufferAttribute(colors, 3));
    return g;
  };
  const plate = paint(new BoxGeometry(2.6, 0.16, 1.8), C.steel);
  const bent = paint(new BoxGeometry(1.5, 0.16, 1.7), C.mid);
  bent.rotateZ(0.7);
  bent.translate(1.75, 0.5, 0.1);
  const spar = paint(new BoxGeometry(0.25, 0.25, 3.0), C.orange);
  spar.rotateY(0.5);
  spar.translate(-0.4, -0.25, 0.2);
  const parts = [plate, bent, spar];
  const g = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return g;
}

/**
 * The breach: the deck is torn open under the jump, jagged plates curl round the hole, broken
 * girders show inside it and loose plating tumbles slowly around. `place` is the middle of the gap.
 */
export function hullBreach(kit: Kit, place: Place, halfWidth: number, length: number, deck: Deck, group: Group, ribbon: number, sGap: number): Debris {
  const { lit, neon, rng: base } = kit;
  const rng = base.fork();
  const b = deckBasis(kit, place);
  const road = basisOf(place);
  const HOLE = Math.max(18, length * 1.9);
  deck.addHole(b.o, HOLE);
  kit.reserved.push({ c: b.o, r: HOLE + 8 });

  // torn plates round the rim of the hole, pointing inward; beside the road they may curl up,
  // under it they only hang down
  const plates = Math.round(26 * (0.6 + 0.4 * kit.density));
  for (let i = 0; i < plates; i++) {
    const a = (i / plates) * Math.PI * 2 + rng.range(-0.08, 0.08);
    const dir: V = [Math.sin(a), 0, Math.cos(a)];
    const root = at(b, dir[0] * (HOLE + 1.5), 0, dir[2] * (HOLE + 1.5));
    const reach = rng.range(4, 9.5);
    const underRoad = Math.abs(dir[0]) * HOLE < halfWidth + 5;
    const curl = underRoad ? rng.range(-4, -1) : rng.range(-2.5, 4.2);
    const tip = at(b, dir[0] * (HOLE - reach), curl, dir[2] * (HOLE - reach));
    if (clearance(kit, tip, 9, 2) < 1.5) continue;
    const w = rng.range(2.2, 4.2);
    const sideDir: V = [b.x[0] * dir[2] - b.z[0] * dir[0], b.x[1] * dir[2] - b.z[1] * dir[0], b.x[2] * dir[2] - b.z[2] * dir[0]];
    const l = mad(root, sideDir, -w);
    const r = mad(root, sideDir, w);
    lit.tri(l, r, tip, rng.chance(0.5) ? C.dark : C.mid);
    // the hot torn edge
    const e0 = mad(l, sub(tip, l), 0.04);
    withFx(neon, [7, 0, i * 0.17, 0], () => neon.quad(l, tip, mad(tip, b.y, 0.16), mad(e0, b.y, 0.16), N.orange));
  }
  // broken girders inside the hole, below the deck
  for (let i = 0; i < 5; i++) {
    const a = rng.range(0, Math.PI);
    const depth = -rng.range(5, 12);
    const r = HOLE + 4;
    lit.truss(at(b, Math.cos(a) * r, depth, Math.sin(a) * r), at(b, -Math.cos(a) * r * rng.range(0.2, 1), depth - rng.range(0, 3), -Math.sin(a) * r * rng.range(0.2, 1)), 1.8, 6, C.hot, b.y, 2);
  }
  // warning strobes on the rim, away from the road: two quick flashes, out of step with each other
  for (const a of [0.9, 2.2, -0.9, -2.2]) {
    const post: Basis = { o: at(b, Math.sin(a) * (HOLE + 3), 0, Math.cos(a) * (HOLE + 3)), x: b.x, y: b.y, z: b.z };
    if (clearance(kit, at(post, 0, 2, 0)) < 3) continue;
    lit.lathe(post, [[0.5, 0], [0.55, 0.25], [0.2, 0.5], [0.18, 3.3], [0.32, 3.4]], 6, C.steel, { foot: 0.7 });
    withFx(neon, [3, 0.8, a * 0.13 + 0.5, 0], () => neon.ball(standAt(post, 0, 3.75, 0), 0.45, 6, N.red, 0.4, 1));
    halo(kit, at(post, 0, 3.75, 0), 3.4, N.red, { always: true, rate: 0.8, phase: a * 0.13 + 0.5 });
  }
  // chevrons beside the ramp: up and over (placed along the road as built, before the hole)
  for (let k = 0; k < 3; k++) {
    for (const side of [-1, 1]) {
      const c = basisOf(placeAt(kit.track, ribbon, sGap - 24 + k * 8), side * (halfWidth + 2.6), 2.2 + k * 0.5);
      if (clearance(kit, c.o) < 1.5) continue;
      withFx(neon, [2, 1, -k * 0.16, 0.45], () => {
        for (const half of [-1, 1]) neon.quad(at(c, 0, 0, half * 1.5), at(c, 0, 1.5, 0), at(c, 0, 2.2, 0), at(c, 0, 0.7, half * 1.5), N.orange);
      });
      lit.cyl(at(c, 0, -2.2 - k * 0.5 - 1.5, 0), at(c, 0, 0.7, 0), 0.12, 0.09, 5, C.steel, false);
    }
  }
  // the repair crew: robots on the rim, one of them welding; a beacon turning over them
  let crew = 0;
  for (const a of [1.45, -1.55, 1.9, -1.15, 2.6]) {
    if (crew >= (kit.quality === 'low' ? 2 : 4)) break;
    const o = at(b, Math.sin(a) * (HOLE + 2.6), 0, Math.cos(a) * (HOLE + 2.6));
    if (clearance(kit, mad(o, b.y, 1.5)) < 2.5) continue;
    const z = norm(sub(b.o, o));
    const x = norm([b.y[1] * z[2] - b.y[2] * z[1], b.y[2] * z[0] - b.y[0] * z[2], b.y[0] * z[1] - b.y[1] * z[0]]);
    robot(kit, { o, x, y: b.y, z }, crew % 2 === 0 ? C.orange : C.teal, 0.13 + crew * 0.29, crew === 0);
    if (crew === 1) beacon(kit, { o: mad(mad(o, x, 2.4), b.y, 0), x, y: b.y, z }, N.orange, 0.3, 5);
    crew++;
  }
  // torn cables hang into the hole and spark at their ends
  const cables = kit.quality === 'low' ? 2 : 4;
  for (let i = 0; i < cables; i++) {
    const a = (i % 2 === 0 ? 1 : -1) * (0.75 + 0.5 * Math.floor(i / 2) + rng.range(0, 0.25));
    const dir: V = [Math.sin(a), 0, Math.cos(a)];
    const root = at(b, dir[0] * (HOLE + 0.5), -0.3, dir[2] * (HOLE + 0.5));
    const reach = rng.range(3.5, 6.5);
    const tip = at(b, dir[0] * (HOLE - reach), -rng.range(2.5, 5), dir[2] * (HOLE - reach));
    if (clearance(kit, tip, 9, 8) < 2 || clearance(kit, root, 9, 8) < 1.5) continue;
    const belly = mad(mad(root, sub(tip, root), 0.55), b.y, -1.6);
    lit.tube([root, mad(root, sub(belly, root), 0.5), belly, mad(belly, sub(tip, belly), 0.6), tip], 0.11, 5, C.shadow);
    withFx(neon, [8, 0.45, i * 0.31, 0], () => neon.ball({ o: tip, x: b.x, y: b.y, z: b.z }, 0.16, 5, [2.2, 2.8, 3.6]));
    halo(kit, tip, 2.6, [1.4, 2, 3.2], { always: true, phase: i * 0.31, flicker: 0.45 });
    sparks(kit, tip, mul(b.y, -1), 6, i * 0.31);
  }
  // ice: the air that escaped froze, and the crystals catch the sun as they turn
  {
    const n = Math.round(260 * kit.density);
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const aux = new Float32Array(n * 4);
    const drift = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = at(road, rng.range(-34, 34), rng.range(-14, 20), rng.range(-30, 30));
      pos.set(p, i * 3);
      const tint = rng.chance(0.3) ? [0.7, 1.1, 1.6] : [1.3, 1.45, 1.6];
      col.set(tint, i * 3);
      aux.set([rng.next(), Math.round(rng.range(0.15, 0.6) * 1000) / 1000, rng.range(0.07, 0.2), rng.range(0.4, 1.6)], i * 4);
      drift.set(norm([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]), i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setAttribute('aux', new BufferAttribute(aux, 4));
    g.setAttribute('drift', new BufferAttribute(drift, 3));
    g.computeBoundingSphere();
    const ice = new Points(g, glitterMaterial(kit.fx));
    ice.name = 'breach-ice';
    ice.renderOrder = 5;
    group.add(ice);
  }

  // loose plating, tumbling slowly where it can never reach the road
  const count = Math.round(40 * kit.density);
  const bits: Array<{ pos: Vector3; drift: Vector3; axis: Vector3; rate: number; phase: number; scale: number }> = [];
  for (let i = 0; i < count * 4 && bits.length < count; i++) {
    const under = rng.chance(0.25);
    const scale = rng.range(0.5, 1.9);
    // a piece may swing CHUNK_REACH x scale round its centre and drift DRIFT either way
    const room = scale * CHUNK_REACH + DRIFT + 0.6;
    const d = under ? rng.range(-halfWidth, halfWidth) : (rng.chance(0.5) ? -1 : 1) * (halfWidth + room + rng.range(0.5, 26));
    const h = under ? rng.range(-16, -3 - room) : rng.range(-7, 17);
    // placed in the deck's level frame: the road over the hole slopes, and its frame would tip the field
    const p = at(b, d, h + (under ? 0 : 1.5), rng.range(-26, 26));
    if (under ? clearance(kit, p, room + 1.5, room + 1.5) < room : clearance(kit, p, 26, 12) < room) continue;
    const drift = norm([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]);
    bits.push({ pos: new Vector3(p[0], p[1], p[2]), drift: new Vector3(drift[0], drift[1], drift[2]), axis: new Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(), rate: rng.range(0.12, 0.5), phase: rng.range(0, 6.28), scale });
  }
  const mesh = new InstancedMesh(chunkModel(), new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), Math.max(1, bits.length));
  mesh.name = 'breach-debris';
  mesh.count = bits.length;
  mesh.frustumCulled = false;
  group.add(mesh);
  const update = (time: number): void => {
    for (let i = 0; i < bits.length; i++) {
      const bit = bits[i]!;
      q.setFromAxisAngle(bit.axis, bit.phase + time * bit.rate);
      // a slow drift to and fro, well inside the room each piece was given
      p3.copy(bit.pos).addScaledVector(bit.drift, Math.sin(time * 0.21 + bit.phase) * DRIFT);
      m4.compose(p3, q, s3.setScalar(bit.scale));
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { update };
}

const moved2 = (b: Basis, x: number, y: number, z: number): Basis => ({ o: at(b, x, y, z), x: b.x, y: b.y, z: b.z });

/** One solar panel: a dark blue sheet with a white frame and glowing cell lines. */
export function solarPanel(kit: Kit, b: Basis, w: number, h: number): void {
  const { lit, neon } = kit;
  lit.box(b, 0, w, 0, h, -0.12, 0.12, C.solar);
  lit.box(b, -0.2, w + 0.2, -0.25, 0, -0.2, 0.2, C.white);
  lit.box(b, -0.2, w + 0.2, h, h + 0.25, -0.2, 0.2, C.white);
  // the cells glint: a streak of reflected sun slides over the sheet, and it brightens edge-on as you pass
  withFx(kit.field, [6, 0, 0, 0], () => {
    for (const z of [-0.16, 0.16]) kit.field.quad(at(b, 0, 0, z), at(b, w, 0, z), at(b, w, h, z), at(b, 0, h, z), [0.35, 0.6, 1.5], [0, 0, w / 12, h / 12]);
  });
  const lines = kit.quality === 'low' ? 1 : 3;
  for (let k = 1; k <= lines; k++) {
    const y = (k / (lines + 1)) * h;
    for (const z of [-0.14, 0.14]) neon.quad(at(b, 0.3, y - 0.07, z), at(b, w - 0.3, y - 0.07, z), at(b, w - 0.3, y + 0.07, z), at(b, 0.3, y + 0.07, z), N.blue);
  }
}

/**
 * A solar array: a boom along the place's right axis with panels standing up and hanging down
 * from it, facing along the place's forward axis, on a lattice leg that runs down into the hull.
 */
export function solarArray(kit: Kit, place: Place, scale = 1): void {
  const { lit, neon } = kit;
  const b = basisOf(place);
  const L = 26 * scale;
  lit.truss(at(b, 0, -26, 0), at(b, 0, 6, 0), 2.2, 8, C.steel, b.z, 2);
  lit.truss(at(b, -L, 6, 0), at(b, L, 6, 0), 1.6, 12, C.white, b.y, kit.quality === 'low' ? 2 : 4);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const x = -L + 2 + (i / n) * (2 * L - 2);
    const w = (2 * L) / n - 3;
    solarPanel(kit, { o: at(b, x, 7.4, 0), x: b.x, y: b.y, z: b.z }, w, 13 * scale);
    solarPanel(kit, { o: at(b, x, 4.6, 0), x: b.x, y: mul(b.y, -1), z: b.z }, w, 10 * scale);
  }
  for (const end of [-1, 1]) neon.box(moved2(b, end * (L + 0.6), 6, 0), -0.5, 0.5, -0.5, 0.5, -0.5, 0.5, N.red);
}

/** A thin lattice mast with dishes and a beacon: tall, but easy to see through. */
export function antennaMast(kit: Kit, place: Place, height = 30): void {
  const { lit, neon } = kit;
  const b = basisOf(place);
  lit.truss(at(b, 0, -16, 0), at(b, 0, height, 0), 1.3, Math.round(height / 2.4), C.white, b.z, 2);
  for (const [y, side, r] of [[height * 0.55, 1, 2.2], [height * 0.75, -1, 1.6]] as const) {
    const c = at(b, side * 1.2, y, 0);
    const aim = norm(add(mul(b.x, side), mul(b.y, 0.5)));
    lit.cyl(c, mad(c, aim, 1.4), 0.3, r, 10, C.steel, false);
    lit.beam(mad(c, aim, 0.2), mad(c, aim, 2.2), 0.15, C.mid);
    neon.box(moved2(b, side * 1.2 + aim[0] * 0, y, 0), -0.2, 0.2, -0.2, 0.2, -0.2, 0.2, N.cyan);
  }
  lit.box(b, -0.12, 0.12, height, height + 5, -0.12, 0.12, C.steel);
  neon.box(moved2(b, 0, height + 5, 0), -0.45, 0.45, 0, 0.9, -0.45, 0.45, N.red);
  for (let k = 0; k < 3; k++) neon.box(moved2(b, 0, height * (0.25 + k * 0.25), 0.72), -0.25, 0.25, -0.25, 0.25, -0.05, 0.05, N.orange);
}

/** A bank of radiator fins on a lattice arm: white blades with a hot glowing edge. */
export function radiatorBank(kit: Kit, b: Basis, fins: number, length: number, tall: number): void {
  const { lit, neon } = kit;
  lit.truss(at(b, 0, 0, 0), at(b, 0, 0, length), 1.8, Math.round(length / 4), C.steel, b.y, 2);
  for (let i = 0; i < fins; i++) {
    const z = 3 + (i / fins) * (length - 4);
    for (const dir of [-1, 1]) {
      lit.box(b, -0.12, 0.12, dir > 0 ? 1 : -tall, dir > 0 ? tall : -1, z, z + (length / fins) * 0.72, shade(C.white, i % 2 === 0 ? 1 : 0.86));
      withFx(neon, [7, 0, i * 0.21, 0], () => {
        neon.quad(at(b, -0.16, dir * tall, z), at(b, 0.16, dir * tall, z), at(b, 0.16, dir * tall, z + (length / fins) * 0.72), at(b, -0.16, dir * tall, z + (length / fins) * 0.72), N.orange);
        // the blade itself glows dull red towards its root
        for (const x of [-0.14, 0.14]) neon.quad(at(b, x, dir * 1.2, z + 0.1), at(b, x, dir * 1.2, z + (length / fins) * 0.72 - 0.1), at(b, x, dir * tall * 0.55, z + (length / fins) * 0.72 - 0.1), at(b, x, dir * tall * 0.55, z + 0.1), [0.5, 0.07, 0.03], undefined, [1, 1, 0.15, 0.15]);
      });
    }
  }
}
