/**
 * Dressing: the smaller hero pieces that make each stretch of the lap its own place. The explorer
 * camp at the start, roots round the slalom stems, hanging gardens and lantern ropes in the
 * canyon, scree and watching eyes at the cave, rims round the vents, and the things found every
 * hundred metres or so beside the road: hollow logs, bone arches, nests, floating islands.
 * Everything is built in a place's own frame (right, up, forward).
 */
import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  Matrix4,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from 'three';
import type { Rng } from '@/core/rng';
import { sheet, type MoteSpec, type Vapour } from './ambient';
import { C, GLOW, offsetPlace, tubeGeometry, xf, type Batch, type Place, type RoadPlace } from './kit';
import type { CliffAnchor } from './rocks';

export interface Dress {
  lit: Batch;
  glow: Batch;
  /** Low pieces inside a hazard's own footprint (roots round a stem standing in the road). */
  hazard: Batch;
  vapour: Vapour;
  motes: MoteSpec[];
  falls: BufferGeometry[];
  /** True on Low: lamps that matter get a halo sprite, because there is no bloom. */
  halos: boolean;
  detail: number;
}

const HALF_PI = Math.PI / 2;
const METAL = { c: 0x34506c, c2: 0xcfe4ee, ao: 0.35 };
const BARK = { c: 0x2a2a52, c2: 0x6a5a98, ao: 0.4 };
const BONE = { c: 0x8a86a8, c2: 0xf0ecd8, ao: 0.3 };

function pts(p: Place, local: ReadonlyArray<readonly [number, number, number]>): number[] {
  const out: number[] = [];
  for (const [d, h, a] of local)
    out.push(
      p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
      p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
      p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
    );
  return out;
}

function at(p: Place, d: number, h: number, a: number): { x: number; y: number; z: number } {
  return offsetPlace(p, d, h, a).pos;
}

/** A lamp head: a bright core for the bloom, and on Low a halo sprite in its place. */
export function lamp(o: Dress, p: Place, d: number, h: number, a: number, hue: number, size = 0.35): void {
  o.glow.add(new OctahedronGeometry(size, o.detail === 2 ? 1 : 0), { c: hue, gain: GLOW * 1.15, fx: 1 }, xf(p, d, h, a));
  if (o.halos) o.motes.push({ ...at(p, d, h, a), hue, size: size * 9, kind: 2, gain: 0.5 });
}

/** Roots gripping the road round a slalom stem, and a ring of tiny mushrooms at its foot. */
export function pillarRoots(o: Dress, p: Place, radius: number, hue: number, rng: Rng): void {
  const n = o.detail === 0 ? 4 : 6;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + rng.range(-0.25, 0.25);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const reach = radius * rng.range(1.25, 1.5);
    o.hazard.add(
      tubeGeometry(
        pts(p, [
          [c * radius * 0.8, 1.15, s * radius * 0.8],
          [c * radius * 1.02, 0.42, s * radius * 1.02],
          [c * reach, 0.02, s * reach],
        ]),
        (t) => 0.34 - 0.24 * t,
        o.detail === 0 ? 4 : 5,
      ),
      { c: 0x3a6a64, c2: 0xb8dcc8, facet: 0.6, gain: 0.8 },
    );
    if (k % 2 === 0) {
      const q = offsetPlace(p, Math.cos(a + 0.5) * radius * 1.12, 0, Math.sin(a + 0.5) * radius * 1.12);
      o.hazard.add(new CylinderGeometry(0.05, 0.07, 0.24, 4), { c: 0xb8dcc8 }, xf(q, 0, 0.1));
      o.hazard.add(
        new SphereGeometry(0.17, 6, 3, 0, Math.PI * 2, 0, HALF_PI),
        { c: hue, c2: 0xffffff, gain: GLOW, fx: 1 },
        xf(q, 0, 0.2),
      );
    }
  }
}

/** A low mineral rim round a vent that stands in the road: it grew there. */
export function ventRim(o: Dress, p: Place, radius: number): void {
  for (let k = 0; k < (o.detail === 0 ? 1 : 2); k++) {
    const r = radius * (1.05 + k * 0.22);
    o.hazard.add(
      new TorusGeometry(r, 0.16 - k * 0.05, 3, o.detail === 0 ? 10 : 14),
      { c: 0x7a90a4, c2: C.mineral, facet: 0.5 },
      xf(p, 0, 0.1 - k * 0.04, 0, 1, 1, 1, 0, HALF_PI),
    );
  }
}

/** Chamfered crate: a box with a lid band and a strip of light. */
function crate(o: Dress, p: Place, d: number, h: number, a: number, s: number, yaw: number, hue: number): void {
  o.lit.add(new BoxGeometry(s, s * 0.8, s), METAL, xf(p, d, h + s * 0.4, a, 1, 1, 1, yaw));
  o.lit.add(new BoxGeometry(s * 1.08, s * 0.14, s * 1.08), { c: 0x22344c, c2: 0x5d7688 }, xf(p, d, h + s * 0.78, a, 1, 1, 1, yaw));
  o.glow.add(new BoxGeometry(s * 0.5, s * 0.1, s * 1.02), { c: hue, gain: GLOW, fx: 1 }, xf(p, d, h + s * 0.42, a, 1, 1, 1, yaw));
}

/**
 * The explorer camp at the start: a landing pod on three legs, crates, lamp posts down both sides
 * of the grid and a string of pennants high over the road. `ground` drops a place onto the land.
 */
export function outpostCamp(o: Dress, road: RoadPlace, ground: (p: Place) => Place, rng: Rng): void {
  const edgeL = road.halfWidth + road.shoulderL;
  const edgeR = road.halfWidth + road.shoulderR;
  // the landing pod, right of the grid
  const pod = ground(offsetPlace(road, edgeR + 13, 0, -6));
  const seg = o.detail === 0 ? 8 : 12;
  o.lit.add(
    new LatheGeometry(
      [
        new Vector2(0.001, 0),
        new Vector2(1.6, 0.25),
        new Vector2(2.5, 1.4),
        new Vector2(2.6, 2.8),
        new Vector2(2.0, 4.3),
        new Vector2(1.0, 5.1),
        new Vector2(0.001, 5.3),
      ],
      seg,
    ),
    { c: 0x3c5a78, c2: 0xe8f4f8, ao: 0.4 },
    xf(pod, 0, 2.2),
  );
  o.glow.add(new TorusGeometry(2.62, 0.16, 4, seg), { c: C.amber, gain: GLOW, fx: 1 }, xf(pod, 0, 4.6, 0, 1, 1, 1, 0, HALF_PI));
  o.glow.add(new CapsuleGeometry(0.5, 0.9, 2, 6), { c: C.cyan, gain: GLOW * 0.9, fx: 0.5 }, xf(pod, -2.45, 4.5, 0, 0.5, 1, 1));
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    o.lit.add(
      tubeGeometry(
        pts(pod, [
          [Math.cos(a) * 1.8, 3.0, Math.sin(a) * 1.8],
          [Math.cos(a) * 3.3, 1.6, Math.sin(a) * 3.3],
          [Math.cos(a) * 3.6, -0.6, Math.sin(a) * 3.6],
        ]),
        () => 0.2,
        5,
      ),
      METAL,
    );
    o.lit.add(new CylinderGeometry(0.6, 0.75, 0.3, 7), METAL, xf(pod, Math.cos(a) * 3.6, 0.05, Math.sin(a) * 3.6));
  }
  lamp(o, pod, 0, 8.0, 0, C.pink, 0.4);
  o.lit.add(new CylinderGeometry(0.06, 0.1, 1.2, 4), METAL, xf(pod, 0, 7.5));
  // crates stacked by the pod and by the dome across the road
  crate(o, pod, -5, 0, 2, 1.6, 0.3, C.cyan);
  crate(o, pod, -5.2, 1.28, 2.1, 1.2, 0.7, C.amber);
  crate(o, pod, -6.6, 0, 0.2, 1.3, -0.2, C.green);
  const left = ground(offsetPlace(road, -(edgeL + 8), 0, 10));
  crate(o, left, 0, 0, 0, 1.7, 0.5, C.amber);
  crate(o, left, 1.9, 0, 0.6, 1.3, 0.1, C.cyan);
  crate(o, left, 0.3, 1.36, 0.1, 1.1, 0.9, C.pink);
  // lamp posts with a bent neck down both sides of the grid
  for (let k = 0; k < 5; k++) {
    for (const side of [-1, 1]) {
      const q = offsetPlace(road, side * ((side < 0 ? edgeL : edgeR) + 2.4), 0, 18 - k * 13);
      o.lit.add(
        tubeGeometry(
          pts(q, [
            [0, -1.5, 0],
            [0, 3.4, 0],
            [-side * 0.25, 4.3, 0],
            [-side * 0.9, 4.6, 0],
          ]),
          (t) => 0.17 - 0.07 * t,
          5,
        ),
        METAL,
      );
      o.lit.add(new CylinderGeometry(0.3, 0.38, 0.35, 6), METAL, xf(q, 0, 0.1));
      lamp(o, q, -side * 1.05, 4.5, 0, k % 2 === 0 ? C.amber : C.cyan, 0.3);
    }
  }
  // a string of pennants over the road, well above the clear height, between two masts
  const span = Math.max(edgeL, edgeR) + 3.2;
  const line = offsetPlace(road, 0, 0, -26);
  for (const side of [-1, 1]) {
    o.lit.add(
      tubeGeometry(
        pts(line, [
          [side * span, -1.5, 0],
          [side * span, 11.6, 0],
        ]),
        (t) => 0.24 - 0.1 * t,
        5,
      ),
      METAL,
    );
    lamp(o, line, side * span, 12, 0, C.green, 0.36);
  }
  const rope: Array<[number, number, number]> = [];
  const N = 14;
  for (let k = 0; k <= N; k++) {
    const u = k / N;
    const sag = 11.4 - 2.6 * Math.sin(Math.PI * u);
    rope.push([(u * 2 - 1) * span, sag, 0]);
    if (k > 0 && k < N) {
      const hue = [C.pink, C.amber, C.cyan, C.green][k % 4]!;
      // pennants: hang from the rope and flutter from their tips
      o.glow.add(
        new ConeGeometry(0.42, 1.1, 3, 1, true),
        { c: hue, gain: 1.25, wind: (t) => 0.5 * (1 - t), fx: 0.5 },
        xf(line, (u * 2 - 1) * span, sag - 0.62, 0, 1, 1, 0.25, rng.range(-0.3, 0.3), Math.PI),
      );
    }
  }
  o.lit.add(tubeGeometry(pts(line, rope), () => 0.05, 3), METAL);
}

/** Hanging gardens, vines and ropes of lanterns in the canyon, hung from the brows of its walls. */
export function canyonDressing(o: Dress, anchors: readonly CliffAnchor[], rng: Rng): void {
  const VINE = { c: 0x14503c, c2: 0x4ad890, gain: 1.2 };
  const bySample = new Map<number, CliffAnchor[]>();
  for (const a of anchors) {
    const list = bySample.get(a.sample) ?? [];
    list.push(a);
    bySample.set(a.sample, list);
  }
  let ropes = 0;
  let lastRope = -100;
  let k = 0;
  for (const a of anchors) {
    k++;
    const brow: Place = { pos: a.brow, fwd: a.fwd, up: a.up, right: a.right };
    const face: Place = { pos: a.face, fwd: a.fwd, up: a.up, right: a.right };
    // vines over the brow, hanging down the face and swinging from their tips
    if (k % 2 === 0 || o.detail === 2) {
      const n = o.detail === 0 ? 2 : 3;
      for (let j = 0; j < n; j++) {
        const along = rng.range(-3, 3);
        const len = Math.min(a.height - 5.5, rng.range(3, 8));
        if (len < 1.5) continue;
        const inn = -a.side * rng.range(0.9, 1.5);
        o.glow.add(
          tubeGeometry(
            pts(brow, [
              [a.side * 0.8, 0.1, along],
              [inn * 0.6, -0.2, along],
              [inn, -len * 0.5, along + 0.2],
              [inn, -len, along],
            ]),
            (t) => 0.12 - 0.06 * t,
            4,
          ),
          { ...VINE, wind: (t) => 0.9 * (1 - t) * (1 - t), fx: (t) => 2 + 0.99 * (1 - t) },
        );
        o.glow.add(
          new OctahedronGeometry(0.24, 0),
          { c: j % 2 === 0 ? C.pink : C.cyan, gain: GLOW, wind: 0.9, fx: 1 },
          xf(brow, inn, -len - 0.15, along, 1, 1.5, 1),
        );
      }
    }
    // hanging gardens: mossy ledges bulging from the face, with a glowing fringe
    if (k % 3 === 0) {
      const r = rng.range(1.7, 2.8);
      const ledgeH = rng.range(-1.5, 0.5);
      const ledgeA = rng.range(-2, 2);
      o.lit.add(
        new SphereGeometry(r, o.detail === 0 ? 6 : 8, o.detail === 0 ? 4 : 5),
        { c: 0x2a2c58, c2: 0x2c8a6a, ao: 0.3 },
        xf(face, a.side * 1.7, ledgeH, ledgeA, 1.25, 0.5, 1.4),
      );
      for (let j = 0; j < 3; j++) {
        o.glow.add(
          new ConeGeometry(0.3, rng.range(0.9, 1.7), 4),
          { c: 0x1c6450, c2: j === 1 ? C.pink : C.mossGlow, gain: 1.4, wind: (t) => 0.3 * t, fx: (t) => t },
          xf(face, a.side * 0.9 + rng.range(-0.5, 0.3), ledgeH + r * 0.4 + 0.5, ledgeA + rng.range(-1.6, 1.6), 1, 1, 1, 0, rng.range(-0.3, 0.3), rng.range(-0.3, 0.3)),
        );
      }
    }
    // a rope of lanterns from brow to brow, high over the road
    const other = bySample.get(a.sample)?.find((x) => x.side === -a.side);
    if (a.side < 0 && other && ropes < (o.detail === 0 ? 2 : 5) && a.sample - lastRope > 14 && Math.min(a.height, other.height) > 9.5) {
      lastRope = a.sample;
      ropes++;
      const p0 = a.brow;
      const p1 = other.brow;
      const rope: number[] = [];
      const N = 12;
      for (let j = 0; j <= N; j++) {
        const u = j / N;
        const sag = 1.6 * Math.sin(Math.PI * u);
        const x = p0.x + (p1.x - p0.x) * u - a.up.x * sag;
        const y = p0.y + (p1.y - p0.y) * u - a.up.y * sag;
        const z = p0.z + (p1.z - p0.z) * u - a.up.z * sag;
        rope.push(x, y, z);
        if (j > 0 && j < N && j % 2 === 0) {
          const q: Place = { pos: { x, y, z }, fwd: a.fwd, up: a.up, right: a.right };
          const hue = [C.amber, C.pink, C.cyan][(j / 2) % 3]!;
          o.glow.add(
            new LatheGeometry([new Vector2(0.001, -0.5), new Vector2(0.3, -0.3), new Vector2(0.34, 0.1), new Vector2(0.001, 0.32)], 6),
            { c: hue, c2: 0xffffff, gain: GLOW, wind: 0.25, fx: 1 },
            xf(q, 0, -0.55),
          );
          if (o.halos && j % 4 === 0) o.motes.push({ x, y: y - 0.5, z, hue, size: 3, kind: 2, gain: 0.45 });
        }
      }
      o.lit.add(tubeGeometry(rope, () => 0.07, 3), BARK);
    }
  }
}

/**
 * The cave mouth and its scree: rubble down both sides of the rough stretch, stalagmites and
 * crystal veins at the opening, eyes that blink in the dark, and a shaft of light with pollen in it.
 * `places` are road places along the rough stretch, in driving order; `mouth` is where the roof begins.
 */
export function caveDressing(
  o: Dress,
  places: ReadonlyArray<{ place: RoadPlace; side: number }>,
  mouth: RoadPlace | null,
  rng: Rng,
  clear: (x: number, y: number, z: number) => number = () => Infinity,
): void {
  for (const { place: p, side } of places) {
    const edge = p.halfWidth + (side < 0 ? p.shoulderL : p.shoulderR);
    // scree: a bank of broken stone piled against the outside of the wall, bigger and higher at the back
    const n = o.detail === 0 ? 2 : 4;
    for (let j = 0; j < n; j++) {
      const s = rng.range(0.55, 0.95) * (1 + j * 0.3);
      o.lit.add(
        new IcosahedronGeometry(s, 0),
        { c: 0x24203e, c2: 0x6c6696, mottle: 0.22, ao: 0.3 },
        xf(p, side * (edge + 1.1 + j * 0.85 + rng.range(0, 0.5)), 0.5 + j * 0.42 + s * 0.2, rng.range(-0.9, 0.9), 1, rng.range(0.65, 0.95), 1, rng.range(0, 3), rng.range(-0.4, 0.4)),
      );
    }
    // here and there a shard of crystal has come down with the rock
    if (rng.chance(0.3))
      o.glow.add(
        new ConeGeometry(0.28, 1.5, 5),
        { c: 0x6a4aa8, c2: C.violet, gain: GLOW, facet: 0.5, fx: 1 },
        xf(p, side * (edge + 1.6), 1.5, rng.range(-0.8, 0.8), 1, 1, 1, 0, rng.range(-0.5, 0.5), rng.range(-0.5, 0.5)),
      );
  }
  if (!mouth) return;
  for (const side of [-1, 1]) {
    const edge = mouth.halfWidth + 2.3;
    // another road may pass right beside the mouth: that side stays bare
    const probe = at(mouth, side * (edge + 1.6), 1, -1);
    if (clear(probe.x, probe.y, probe.z) < 2.6) continue;
    // stalagmites flanking the opening, and veins of crystal running up the rock beside it
    for (let j = 0; j < 3; j++) {
      const h = rng.range(1.6, 3.6);
      o.lit.add(
        new ConeGeometry(0.55 + h * 0.1, h, 6),
        { c: 0x3a3450, c2: 0x9a90b8, ao: 0.4 },
        xf(mouth, side * (edge + 0.5 + j * 0.8), h / 2 - 0.3, -2.4 - j * 0.5, 1, 1, 1, 0, rng.range(-0.1, 0.1), rng.range(-0.1, 0.1)),
      );
    }
    o.glow.add(
      tubeGeometry(
        pts(mouth, [
          [side * (edge + 0.5), 0.2, -0.5],
          [side * (edge + 1.5), 3.0, -0.5],
          [side * (edge + 0.7), 6.0, -0.5],
          [side * (edge + 1.8), 8.2, -0.5],
        ]),
        () => 0.12,
        3,
      ),
      { c: C.violet, c2: C.cyan, gain: GLOW, fx: (t) => 2 + 0.99 * t },
    );
    // eyes in the dark either side of the opening: they blink, never together
    for (let j = 0; j < (o.detail === 0 ? 2 : 3); j++) {
      const d = side * (edge + 0.7 + ((j * 0.9) % 1.5));
      const h = 1.7 + j * 1.7 + rng.range(0, 0.5);
      const blink = 4 + rng.range(0.05, 0.9);
      for (const e of [-0.24, 0.24]) {
        o.glow.add(
          new SphereGeometry(0.16, 5, 4),
          { c: j === 1 ? C.green : C.amber, gain: GLOW * 1.2, fx: blink },
          xf(mouth, d + e, h, -0.35, 1, 1.25, 0.5),
        );
      }
    }
  }
  // the shaft of light from a hole in the roof, falling on the scree in front of the mouth
  const shaft = offsetPlace(mouth, 1.5, 0, -9);
  const beam: Place = { ...shaft, up: { x: shaft.up.x * 0.94 + shaft.right.x * 0.34, y: shaft.up.y * 0.94 + shaft.right.y * 0.34, z: shaft.up.z * 0.94 + shaft.right.z * 0.34 } };
  o.vapour.cone(beam, 2.6, 0.9, 24, 0xbfffe0, 0.2);
  for (let j = 0; j < (o.detail === 0 ? 5 : 12); j++) {
    const h = rng.range(1, 12);
    o.motes.push({ ...at(beam, rng.range(-1.4, 1.4), h, rng.range(-1.4, 1.4)), hue: 0xfff0c0, size: 0.35, kind: 0, gain: 0.8 });
  }
}

/** A fallen hollow log with bracket fungi and moss. */
export function hollowLog(o: Dress, p: Place, rng: Rng): void {
  const len = rng.range(5.5, 8);
  const yaw = rng.range(-0.5, 0.5);
  const seg = o.detail === 0 ? 7 : 10;
  const m = xf(p, 0, 0.9, 0, 1, 1, 1, yaw, HALF_PI);
  o.lit.add(new CylinderGeometry(1.25, 1.45, len, seg, 1, true), BARK, m);
  o.lit.add(new CylinderGeometry(0.98, 1.16, len * 0.98, seg, 1, true), { c: 0x14142c, c2: 0x2a2450 }, m);
  for (const end of [-1, 1])
    o.lit.add(
      new TorusGeometry(1.12 + (end > 0 ? 0 : 0.2), 0.2, 4, seg),
      { c: 0x4a4478, c2: 0x8a7ab8 },
      xf(p, 0, 0.9, 0, 1, 1, 1, yaw).multiply(new Matrix4().makeTranslation(0, 0, (end * len) / 2)),
    );
  for (let j = 0; j < 4; j++) {
    const z = rng.range(-len * 0.4, len * 0.4);
    const side = j % 2 === 0 ? 1 : -1;
    o.glow.add(
      new SphereGeometry(rng.range(0.4, 0.75), 7, 3, 0, Math.PI * 2, 0, HALF_PI),
      { c: j % 2 === 0 ? C.amber : C.pink, c2: 0xffffff, gain: 1.45, fx: 1 },
      xf(p, 0, 0.9, 0, 1, 1, 1, yaw).multiply(new Matrix4().makeTranslation(side * 1.15, 0.5 + rng.range(0, 0.6), z)).multiply(new Matrix4().makeScale(1, 0.45, 1)),
    );
  }
  o.glow.add(new SphereGeometry(0.9, 6, 3, 0, Math.PI * 2, 0, HALF_PI), { c: 0x1c6450, c2: C.mossGlow, gain: 1.1, fx: 0.6 }, xf(p, 0, 1.95, 0, 1.4, 0.35, 2.2, yaw));
}

/** The ribs of something that died here long ago, arching beside the road. */
export function boneArch(o: Dress, p: Place, rng: Rng): void {
  const ribs = o.detail === 0 ? 3 : 5;
  const spine: Array<[number, number, number]> = [];
  for (let k = 0; k < ribs; k++) {
    const a = (k - (ribs - 1) / 2) * 2.3;
    const h = 5.2 - Math.abs(k - (ribs - 1) / 2) * 0.55 + rng.range(-0.2, 0.2);
    spine.push([0, h, a]);
    for (const side of [-1, 1]) {
      o.lit.add(
        tubeGeometry(
          pts(p, [
            [side * 0.2, h, a],
            [side * 2.2, h * 0.95, a],
            [side * 3.3, h * 0.5, a + 0.2],
            [side * 2.7, -0.6, a + 0.3],
          ]),
          (t) => 0.34 - 0.16 * Math.abs(t - 0.3),
          5,
        ),
        BONE,
      );
    }
    o.lit.add(new SphereGeometry(0.55, 6, 4), BONE, xf(p, 0, h, a, 1, 0.8, 1.3));
  }
  o.lit.add(tubeGeometry(pts(p, spine), () => 0.3, 5), BONE);
  // moss has taken it: a glowing tuft on the crown and a light inside
  o.glow.add(new ConeGeometry(0.5, 1.4, 4), { c: 0x1c6450, c2: C.mossGlow, gain: 1.4, wind: (t) => 0.3 * t, fx: (t) => t }, xf(p, 0, 5.9, 0));
  lamp(o, p, 0, 1.0, 0, C.violet, 0.4);
}

/** A nest of woven vines with three glowing eggs that pulse out of step. */
export function nest(o: Dress, p: Place, rng: Rng): void {
  const seg = o.detail === 0 ? 8 : 12;
  o.lit.add(new TorusGeometry(1.7, 0.55, 5, seg), BARK, xf(p, 0, 0.35, 0, 1, 1, 1, 0, HALF_PI));
  o.lit.add(new TorusGeometry(1.45, 0.4, 4, seg), { c: 0x3a3068, c2: 0x8a6ab0 }, xf(p, 0, 0.8, 0, 1, 1, 1, 0.4, HALF_PI));
  const hues = [C.cyan, C.amber, C.pink];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + rng.range(0, 1);
    o.glow.add(
      new SphereGeometry(0.55, o.detail === 0 ? 6 : 9, o.detail === 0 ? 4 : 6),
      { c: hues[k]!, c2: 0xffffff, gain: 1.5, facet: 0.2, fx: 1 },
      xf(p, Math.cos(a) * 0.62, 0.95, Math.sin(a) * 0.62, 1, 1.35, 1, 0, rng.range(-0.2, 0.2), rng.range(-0.2, 0.2)),
    );
  }
  if (o.halos) o.motes.push({ ...at(p, 0, 1.2, 0), hue: C.amber, size: 4.5, kind: 2, gain: 0.4 });
}

/**
 * A floating island: a rock turned like a top, mossy above, roots trailing below, a thin fall
 * spilling from its edge into the air, and a few plants on it.
 */
export function floatingIsland(o: Dress, p: Place, size: number, rng: Rng): void {
  const seg = o.detail === 0 ? 7 : 10;
  const R = size;
  o.lit.add(
    new LatheGeometry(
      [
        new Vector2(0.001, -R * 1.5),
        new Vector2(R * 0.28, -R * 1.05),
        new Vector2(R * 0.5, -R * 0.62),
        new Vector2(R * 0.92, -R * 0.22),
        new Vector2(R, 0),
        new Vector2(R * 0.8, R * 0.14),
        new Vector2(0.001, R * 0.2),
      ],
      seg,
    ),
    { c: 0x2a2458, c2: 0x9a86d0, mottle: 0.2 },
    xf(p, 0, 0, 0, 1, 1, 0.85, rng.range(0, 3)),
  );
  o.glow.add(
    new SphereGeometry(R * 0.86, seg, 3, 0, Math.PI * 2, 0, HALF_PI),
    { c: 0x14503c, c2: C.mossGlow, gain: 1.0, fx: 0.6 },
    xf(p, 0, R * 0.1, 0, 1, 0.22, 0.85),
  );
  for (let k = 0; k < (o.detail === 0 ? 2 : 4); k++) {
    const a = rng.range(0, 6.28);
    const r = R * rng.range(0.15, 0.5);
    const len = R * rng.range(1.0, 2.0);
    o.glow.add(
      tubeGeometry(
        pts(p, [
          [Math.cos(a) * r, -R * 0.7, Math.sin(a) * r],
          [Math.cos(a) * r * 1.3, -R * 0.7 - len * 0.5, Math.sin(a) * r * 1.3],
          [Math.cos(a) * r, -R * 0.7 - len, Math.sin(a) * r],
        ]),
        (t) => 0.22 * R * 0.2 * (1 - t) + 0.05,
        4,
      ),
      { c: 0x3a3068, c2: 0x9a8ad0, gain: 1.1, wind: (t) => 1.1 * (1 - t) * (1 - t) },
    );
  }
  // plants on top: two little toadstools and a crystal-like bud
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1 + 0.4;
    const d = Math.cos(a) * R * 0.45;
    const f = Math.sin(a) * R * 0.4;
    const h = R * rng.range(0.35, 0.6);
    const hue = [C.pink, C.cyan, C.amber][k]!;
    o.glow.add(new CylinderGeometry(0.07 * R, 0.1 * R, h, 5), { c: 0x6aa090, c2: 0xc8e8d8, wind: (t) => 0.1 * t }, xf(p, d, R * 0.2 + h / 2, f));
    o.glow.add(
      new SphereGeometry(R * 0.26, 8, 3, 0, Math.PI * 2, 0, HALF_PI),
      { c: hue, c2: 0xffffff, gain: 1.5, wind: 0.12, fx: 1 },
      xf(p, d, R * 0.2 + h, f, 1, 0.6, 1),
    );
  }
  // the fall: it spills from the rim and thins out to nothing in the air
  const lip = offsetPlace(p, R * 0.78, R * 0.1, 0);
  o.falls.push(sheet({ ...lip, right: p.fwd, fwd: p.right }, -R * 0.14, R * 0.14, -R * 2.6, 0, true, 0.8));
  o.vapour.cone({ ...offsetPlace(lip, 0, -R * 2.9, 0) }, R * 0.5, R * 0.16, R * 1.2, C.water, 0.14, 6);
}

/** A long-necked wader standing in the water, far off: legs, a barrel of a body, a swaying neck. */
export function wader(o: Dress, p: Place, size: number): void {
  const k = size;
  const SKIN = { c: 0x26386a, c2: 0x7a9ad8, facet: 0.6, gain: 1.0 };
  o.glow.add(new SphereGeometry(1, 10, 7), SKIN, xf(p, 0, 9 * k, 0, 2.6 * k, 2.2 * k, 4.6 * k));
  for (const [d, a] of [
    [-1.5, -2.6],
    [1.5, -2.6],
    [-1.5, 2.6],
    [1.5, 2.6],
  ] as const) {
    o.glow.add(
      tubeGeometry(
        pts(p, [
          [d * k, 8.4 * k, a * k],
          [d * 1.25 * k, 4.4 * k, a * 1.1 * k],
          [d * 1.15 * k, -2.5 * k, a * k],
        ]),
        (t) => (0.75 - 0.4 * t) * k,
        5,
      ),
      SKIN,
    );
  }
  // the neck rises and leans forward; wind weight grows towards the head so it sways slowly
  const neck: Array<[number, number, number]> = [
    [0, 9.6 * k, 3.6 * k],
    [0, 14 * k, 6 * k],
    [0, 19 * k, 6.8 * k],
    [0, 22.5 * k, 8.6 * k],
  ];
  o.glow.add(
    tubeGeometry(pts(p, neck), (t) => (1.5 - 1.0 * t) * k, 6),
    { ...SKIN, wind: (t) => 1.6 * t * t },
  );
  o.glow.add(new SphereGeometry(1, 8, 5), { ...SKIN, wind: 1.6 }, xf(p, 0, 22.8 * k, 9.4 * k, 0.8 * k, 0.7 * k, 1.5 * k));
  for (const e of [-1, 1])
    o.glow.add(new SphereGeometry(0.22 * k, 5, 3), { c: C.amber, gain: GLOW, wind: 1.6, fx: 4.3 }, xf(p, e * 0.7 * k, 23 * k, 9.8 * k));
  // a sail of glowing fins down its back
  for (let j = 0; j < 5; j++) {
    o.glow.add(
      new ConeGeometry(0.7 * k, (1.6 + Math.sin((j / 4) * Math.PI) * 1.4) * k, 4),
      { c: C.cyan, c2: 0xffffff, gain: 1.4, fx: 1 },
      xf(p, 0, 11.6 * k, (-3 + j * 1.5) * k, 0.4, 1, 1.2),
    );
  }
  // tail
  o.glow.add(
    tubeGeometry(
      pts(p, [
        [0, 9 * k, -4 * k],
        [0, 8 * k, -8 * k],
        [0, 5.5 * k, -11 * k],
      ]),
      (t) => (1.3 - 1.1 * t) * k,
      5,
    ),
    { ...SKIN, wind: (t) => 0.8 * (1 - t) },
  );
}
