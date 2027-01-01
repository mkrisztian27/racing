/**
 * The walls of the crystal canyon at kart height: something new on one side or the other every
 * eight metres (bracket fungus, fat roots, crystals in the cracks, nests with eyes, trickling
 * falls), moss and pebbles along the foot, and the split geode at the drop.
 */
import {
  CircleGeometry,
  ConeGeometry,
  IcosahedronGeometry,
  Matrix4,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import type { Rng } from '@/core/rng';
import { sheet } from './ambient';
import type { Dress } from './dressing';
import type { Instances } from './flora';
import { C, GLOW, tubeGeometry, xf, type Place } from './kit';
import type { CliffAnchor } from './rocks';
import { addCrystal } from './setpieces';

const HALF_PI = Math.PI / 2;
const BARK = { c: 0x2a2a52, c2: 0x7a64a8, ao: 0.3, facet: 0.4 };
const PEBBLE = { c: 0x3a3860, c2: 0x8a84b8, mottle: 0.2 };

function local(p: Place, points: ReadonlyArray<readonly [number, number, number]>): number[] {
  const out: number[] = [];
  for (const [d, h, a] of points)
    out.push(
      p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
      p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
      p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
    );
  return out;
}

function world(p: Place, d: number, h: number, a: number): { x: number; y: number; z: number } {
  return {
    x: p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
    y: p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
    z: p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
  };
}

/** Shelves of bracket fungus up the riser above the shelf, each with a hot rim underneath. */
function brackets(o: Dress, foot: Place, side: number, rng: Rng): void {
  const hue = rng.pick([C.amber, C.pink, C.cyan]);
  const seg = o.detail === 2 ? 9 : 6;
  const n = o.detail === 0 ? 2 : 3;
  for (let j = 0; j < n; j++) {
    const r = 1.25 - j * 0.22;
    const a = (j - 1) * 0.7 + rng.range(-0.3, 0.3);
    const h = 0.8 + j * 0.95;
    o.glow.add(
      new SphereGeometry(1, seg, 3, 0, Math.PI * 2, 0, HALF_PI),
      { c: 0x3a2a60, c2: hue, gain: 1.1, fx: 0.6 },
      xf(foot, -side * 0.25, h, a, r, r * 0.36, r),
    );
    o.glow.add(
      new TorusGeometry(0.82, 0.07, 3, seg),
      { c: hue, c2: 0xffffff, gain: GLOW, fx: 1 },
      xf(foot, -side * 0.25, h - 0.02, a, r, r, r, 0, HALF_PI),
    );
  }
  if (o.halos) o.motes.push({ ...world(foot, -side * 0.9, 1.6, 0), hue, size: 3.2, kind: 2, gain: 0.4 });
}

/** Fat roots out of the lower lip, down to the shelf, with glowing nodules on them. */
function roots(o: Dress, face: Place, side: number, drop: number, rng: Rng): void {
  const n = o.detail === 0 ? 2 : 3;
  for (let j = 0; j < n; j++) {
    const a = (j - 1) * 1.1 + rng.range(-0.3, 0.3);
    const out = -side * rng.range(0.45, 0.8);
    o.lit.add(
      tubeGeometry(
        local(face, [
          [side * 0.5, 0.25, a],
          [out, -0.25, a],
          [out * 0.7, -drop * 0.55, a + rng.range(-0.4, 0.4)],
          [side * 0.15, -drop - 0.2, a + rng.range(-0.3, 0.3)],
        ]),
        (t) => 0.34 - 0.18 * t,
        o.detail === 2 ? 6 : 4,
      ),
      BARK,
    );
    o.glow.add(
      new SphereGeometry(0.2, 5, 4),
      { c: j % 2 === 0 ? C.cyan : C.green, gain: GLOW, fx: 3 + rng.range(0.05, 0.9) },
      xf(face, out * 0.85 - side * 0.28, -drop * rng.range(0.3, 0.6), a),
    );
  }
}

/** A nest on the ledge: a dark bowl of twigs, two pairs of eyes that blink, and an egg. */
function wallNest(o: Dress, ledge: Place, side: number, rng: Rng): void {
  const a = rng.range(-1, 1);
  o.lit.add(new SphereGeometry(1.25, 8, 4), { c: 0x241c40, c2: 0x6a4a78, ao: 0.4, facet: 0.4 }, xf(ledge, -side * 1.0, 0.25, a, 1.2, 0.5, 1.2));
  for (let j = 0; j < 2; j++) {
    const blink = 4 + rng.range(0.05, 0.9);
    for (const e of [-0.2, 0.2])
      o.glow.add(
        new SphereGeometry(0.15, 5, 4),
        { c: j === 0 ? C.amber : C.green, gain: GLOW * 1.15, fx: blink },
        xf(ledge, -side * (1.5 + j * 0.25), 0.95 + j * 0.3, a + (j - 0.5) * 1.1 + e, 0.6, 1.2, 1),
      );
  }
  o.glow.add(new SphereGeometry(0.34, 6, 5), { c: C.pink, c2: 0xffffff, gain: 1.3, fx: 1 }, xf(ledge, -side * 0.9, 0.95, a - 0.1, 1, 1.25, 1));
}

/** Water off the upper lip onto the ledge, and off the lower lip onto the shelf. */
function trickle(o: Dress, a: CliffAnchor, rng: Rng): void {
  const along = rng.range(-1, 1);
  // a fall's sheet stands across its place's `right`: here that is the road's forward direction;
  // each sheet hangs a hand's width out from its lip, on the road's side of it
  const turned = (pos: { x: number; y: number; z: number }): Place => ({
    pos: { x: pos.x - a.right.x * a.side * 0.25, y: pos.y - a.right.y * a.side * 0.25, z: pos.z - a.right.z * a.side * 0.25 },
    fwd: a.right,
    up: a.up,
    right: a.fwd,
  });
  const frame: Place = { pos: a.foot, fwd: a.fwd, up: a.up, right: a.right };
  const upper = a.height - a.ledgeHeight;
  const lower = a.ledgeHeight - a.footHeight;
  o.falls.push(sheet(turned(a.brow), along - 0.7, along + 0.7, -upper, 0, true, 0.9));
  o.falls.push(sheet(turned(a.face), along - 0.9, along + 0.9, -lower, 0, true, 0.9));
  // where it lands: a glowing pool on the shelf, a puff of spray
  o.glow.add(
    new CircleGeometry(1.3, 10),
    { c: C.water, gain: 1.15, fx: 3.3 },
    xf(frame, -a.side * 1.0, 0.08, along, 1, 1, 1, 0, -HALF_PI),
  );
  if (o.detail > 0) o.vapour.cone({ ...frame, pos: world(frame, -a.side * 1.0, 0.1, along) }, 0.9, 1.8, 3.2, 0xd8fff8, 0.2, 6);
}

/** Dressing at kart height along both canyon walls, hung on the anchors the cliffs report. */
export function canyonRelief(o: Dress, crystals: Instances, anchors: readonly CliffAnchor[], rng: Rng): void {
  let k = 0;
  for (const a of anchors) {
    k++;
    const foot: Place = { pos: a.foot, fwd: a.fwd, up: a.up, right: a.right };
    const face: Place = { pos: a.face, fwd: a.fwd, up: a.up, right: a.right };
    const ledge: Place = { pos: a.ledge, fwd: a.fwd, up: a.up, right: a.right };
    // along the foot of the wall: a cushion of glowmoss and a few stones fallen from above
    if (o.detail > 0 || k % 2 === 0) {
      const along = rng.range(-2.5, 2.5);
      o.glow.add(
        new SphereGeometry(1, o.detail === 2 ? 7 : 5, 2, 0, Math.PI * 2, 0, HALF_PI),
        { c: 0x0f4034, c2: C.mossGlow, gain: 0.9, fx: 0.6 },
        xf(foot, -a.side * rng.range(0.5, 0.9), 0.02, along, rng.range(1.0, 1.5), 0.3, rng.range(1.3, 2.1)),
      );
      for (let j = 0; j < (o.detail === 2 ? 3 : 1); j++) {
        const s = rng.range(0.28, 0.55);
        o.lit.add(
          new IcosahedronGeometry(s, 0),
          PEBBLE,
          xf(foot, -a.side * rng.range(0.9, 1.5), s * 0.5, along + rng.range(-2.5, 2.5), 1, 0.75, 1, rng.range(0, 3)),
        );
      }
    }
    if (a.buttress > 0.5) continue; // a buttress is a shape of its own: leave its face clean
    if (o.detail === 0 && k % 2 === 1) continue;
    const drop = a.ledgeHeight - a.footHeight;
    switch ((k + (a.side > 0 ? 2 : 0)) % 8) {
      case 0:
      case 4:
        brackets(o, foot, a.side, rng);
        break;
      case 1:
      case 5:
        if (drop > 1.5) roots(o, face, a.side, drop - 0.3, rng);
        break;
      case 2:
      case 6: {
        const hue = rng.pick([C.violet, C.pink, C.cyan]);
        const n = o.detail === 0 ? 2 : 4;
        for (let j = 0; j < n; j++)
          addCrystal(
            crystals,
            foot,
            -a.side * rng.range(0.0, 0.5),
            -0.3,
            (j - n / 2) * 0.7,
            rng.range(0.45, 0.85) * (j === 0 ? 1.2 : 1),
            rng.range(-0.45, 0.45),
            a.side * rng.range(0.2, 0.6),
            hue,
            rng.range(0.85, 1.05),
          );
        if (o.halos) o.motes.push({ ...world(foot, -a.side * 0.8, 1.5, 0), hue, size: 3.4, kind: 2, gain: 0.4 });
        break;
      }
      case 3:
        wallNest(o, ledge, a.side, rng);
        break;
      default:
        if (drop > 1.5 && a.height - a.ledgeHeight > 1.5) trickle(o, a, rng);
        break;
    }
  }
}

/**
 * The geode at the drop: a boulder the size of a hut, split in two, both cut faces turned to the
 * road and crowded with crystal points. `p` is where it stands (in the wall's foot); `side` is
 * the side of the road the wall is on.
 */
export function geode(o: Dress, p: Place, side: number, R: number, rng: Rng): void {
  const seg = o.detail === 0 ? 8 : o.detail === 1 ? 12 : 16;
  for (const half of [-1, 1]) {
    const size = half < 0 ? 1 : 0.82;
    const r = R * size;
    const pitch = 0.42 + 0.1 * half;
    const yaw = Math.PI - side * (0.8 - half * 0.28);
    const m = xf(p, -side * (half < 0 ? 0 : 0.6), r * 0.62, half * R * 0.98)
      .multiply(new Matrix4().makeRotationY(yaw))
      .multiply(new Matrix4().makeRotationX(pitch));
    // the rough outside, squashed a little so that it sits instead of balancing
    o.lit.add(
      new SphereGeometry(r, seg, Math.round(seg * 0.6), 0, Math.PI),
      { c: 0x1c1a3a, c2: 0x6a629c, mottle: 0.25, ao: 0.3 },
      m.clone().multiply(new Matrix4().makeScale(1, 0.92, 0.8)),
    );
    // the cut: a pale rind, a band of agate, then the glowing hollow full of points
    const face = (z: number, rr: number, paint: { c: number; c2?: number; gain: number; fx?: number }): void =>
      o.glow.add(new CircleGeometry(rr, seg), paint, m.clone().multiply(new Matrix4().makeTranslation(0, 0, z)).multiply(new Matrix4().makeRotationY(Math.PI)).multiply(new Matrix4().makeScale(1, 0.92, 1)));
    face(-0.02, r * 0.97, { c: 0x8a84b8, gain: 0.75 });
    face(-0.05, r * 0.86, { c: 0x2a7a8a, c2: C.cyan, gain: 0.85, fx: 0.5 });
    face(-0.08, r * 0.74, { c: 0x4a1c78, c2: 0x9a4ad0, gain: 0.8, fx: 0.8 });
    const points = o.detail === 0 ? 7 : o.detail === 1 ? 12 : 18;
    for (let j = 0; j < points; j++) {
      const a = j * 2.4 + half;
      const d = r * 0.66 * Math.sqrt((j + 0.5) / points);
      const len = r * rng.range(0.28, 0.5) * (1.15 - d / r);
      const hue = rng.pick([C.pink, C.violet, C.violet, C.cyan]);
      o.glow.add(
        new ConeGeometry(r * 0.09, len, 5),
        { c: hue, c2: 0xffffff, gain: GLOW, facet: 0.45, fx: 3 + rng.range(0.05, 0.9) },
        m
          .clone()
          .multiply(new Matrix4().makeTranslation(Math.cos(a) * d, Math.sin(a) * d * 0.9, -0.05))
          .multiply(new Matrix4().makeRotationX(-HALF_PI + rng.range(-0.3, 0.3)))
          .multiply(new Matrix4().makeRotationZ(rng.range(-0.3, 0.3)))
          .multiply(new Matrix4().makeTranslation(0, len / 2, 0)),
      );
    }
    if (o.halos) o.motes.push({ ...world(p, -side * 1.5, r * 0.9, half * R), hue: C.violet, size: 6, kind: 2, gain: 0.5 });
  }
  // chips of it lie about, still glowing
  for (let j = 0; j < (o.detail === 0 ? 3 : 6); j++) {
    const s = rng.range(0.3, 0.6);
    o.glow.add(
      new IcosahedronGeometry(s, 0),
      { c: 0x6a4aa8, c2: C.pink, gain: 1.3, facet: 0.5, fx: 1 },
      xf(p, -side * rng.range(1.5, 3.2), s * 0.4 - 0.2, rng.range(-R * 1.7, R * 1.7), 1, 0.7, 1, rng.range(0, 3)),
    );
  }
  for (let j = 0; j < (o.detail === 0 ? 4 : 10); j++)
    o.motes.push({ ...world(p, -side * rng.range(0, 3), rng.range(1, R * 1.8), rng.range(-R * 1.6, R * 1.6)), hue: C.pink, size: 0.4, kind: 0 });
}
