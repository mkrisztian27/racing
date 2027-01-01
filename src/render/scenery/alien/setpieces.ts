/**
 * Set pieces, each a function of a place (position + road frame) and a few parameters, so a
 * layout can hang them on any tag, prop or feature.
 */
import {
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Matrix4,
  SphereGeometry,
  TorusGeometry,
} from 'three';
import type { Rng } from '@/core/rng';
import { EDGE_OPEN, type RibbonRuntime } from '@/core/track';
import {
  C,
  GLOW,
  offsetPlace,
  placeMatrix,
  tubeGeometry,
  xf,
  type Batch,
  type Place,
  type RoadPlace,
} from './kit';
import type { Instances } from './flora';

export interface Batches {
  lit: Batch;
  glow: Batch;
  /** Pieces that stand inside a hazard's own footprint (a stem on top of a pillar in the road). */
  hazard: Batch;
  crystals: Instances;
}

const HALF_PI = Math.PI / 2;
const m4 = new Matrix4();
const r4 = new Matrix4();

function edgeOf(p: RoadPlace, side: number): number {
  return p.halfWidth + (side < 0 ? p.shoulderL : p.shoulderR);
}

function pointsAlong(p: Place, local: ReadonlyArray<readonly [number, number, number]>): number[] {
  const out: number[] = [];
  for (const [d, h, a] of local) {
    out.push(
      p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
      p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
      p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
    );
  }
  return out;
}

/** Adds a crystal to the shared instanced mesh: unit crystal is 3 m tall, base at the origin. */
export function addCrystal(
  list: Instances,
  p: Place,
  d: number,
  h: number,
  a: number,
  size: number,
  tiltX: number,
  tiltZ: number,
  hue: number,
  bright = 1,
): void {
  list.matrices.push(xf(p, d, h, a, size, size * 1.2, size, 0, tiltX, tiltZ));
  list.colors.push(new Color(hue).multiplyScalar(bright));
}

/**
 * The cap of a mushroom whose stem is a pillar standing in the road. The renderer draws the
 * pillar to 4.5 m; the stem goes on from there and the cap starts above the clear height.
 */
export function pillarCap(b: Batches, p: Place, radius: number, hue: number): void {
  const R = 3.6 + radius * 1.1;
  b.hazard.add(
    new CylinderGeometry(radius * 0.5, radius * 0.9, 4.6, 8, 1, true),
    { c: C.stem, c2: C.stemPale },
    xf(p, 0, 6.5),
  );
  b.glow.add(
    new SphereGeometry(R, 10, 3, 0, Math.PI * 2, 0, HALF_PI),
    { c: hue, c2: 0xffffff, gain: 1.25, facet: 0.35 },
    xf(p, 0, 8.5, 0, 1, 0.55, 1),
  );
  b.glow.add(
    new CircleGeometry(R * 0.97, 10),
    { c: hue, gain: GLOW },
    xf(p, 0, 8.52, 0, 1, 1, 1, 0, HALF_PI),
  );
  b.glow.add(
    new TorusGeometry(radius * 0.8, 0.16, 4, 8),
    { c: 0xffffff, gain: GLOW },
    xf(p, 0, 7.8, 0, 1, 1, 1, 0, HALF_PI),
  );
}

/**
 * A colossal mushroom whose cap hangs over the road: `p` is the centre of the cap's underside
 * (well above the clear height); the stem grows from beside the road on `side`.
 */
export function giantCanopy(
  b: Batches,
  p: RoadPlace,
  height: number,
  scale: number,
  side: number,
  rng: Rng,
): void {
  const R = 6.5 * scale;
  const foot = side * (edgeOf(p, side) + 10);
  b.lit.add(
    tubeGeometry(
      pointsAlong(p, [
        [foot, -height - 6, 0],
        [foot * 0.98, -height * 0.55, 1],
        [foot * 0.8, -height * 0.18, 1],
        [foot * 0.35, -0.5, 0],
        [0, 1.2, 0],
      ]),
      (t) => 2.6 - 1.3 * t,
      7,
    ),
    { c: C.stem, c2: C.stemPale },
  );
  b.glow.add(
    new SphereGeometry(R, 14, 4, 0, Math.PI * 2, 0, HALF_PI),
    { c: C.pink, c2: 0xffffff, gain: 1.2, facet: 0.35 },
    xf(p, 0, 0.6, 0, 1, 0.5, 1),
  );
  b.glow.add(
    new CircleGeometry(R * 0.98, 14),
    { c: C.pink, gain: GLOW * 0.9 },
    xf(p, 0, 0.62, 0, 1, 1, 1, 0, HALF_PI),
  );
  // glowing threads hang from the rim, but never into the clear height
  const drop = Math.min(5, height - 8.5);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + 0.2;
    const len = drop * rng.range(0.4, 1);
    const q = offsetPlace(p, Math.cos(a) * R * 0.86, 0.6, Math.sin(a) * R * 0.86);
    b.glow.add(
      new CylinderGeometry(0.06, 0.06, len, 3, 1, true),
      { c: C.cyan, gain: 1.2 },
      xf(q, 0, -len / 2),
    );
    b.glow.add(new SphereGeometry(0.3, 5, 3), { c: C.cyan, gain: GLOW }, xf(q, 0, -len));
  }
}

/** Mineral terraces and a side vent beside the road: the ground around a geyser. Returns where steam rises. */
export function geyserSide(b: Batches, p: Place, rng: Rng): Place {
  // terraces: stacked pans, each a little smaller, rimmed with glowing water
  for (let k = 0; k < 3; k++) {
    const q = offsetPlace(p, rng.range(-3.5, 3.5), -0.9, rng.range(-4, 4));
    const r0 = rng.range(2.2, 3.6);
    for (let j = 0; j < 3; j++) {
      const r = r0 * (1 - j * 0.27);
      b.lit.add(
        new CylinderGeometry(r, r * 1.12, 0.6, 9),
        { c: 0x6a7f96, c2: C.mineral },
        xf(q, j * 0.5, j * 0.55, j * 0.3),
      );
      b.glow.add(
        new CircleGeometry(r * 0.82, 9),
        { c: C.cyan, gain: 1.15 },
        xf(q, j * 0.5, j * 0.55 + 0.32, j * 0.3, 1, 1, 1, 0, -HALF_PI),
      );
    }
  }
  const vent = offsetPlace(p, 0, -0.8, 0);
  b.lit.add(
    new CylinderGeometry(0.7, 1.7, 2.2, 8, 1, true),
    { c: 0x4a5670, c2: C.mineral },
    xf(vent, 0, 1.1),
  );
  b.glow.add(
    new CircleGeometry(0.66, 8),
    { c: C.amber, gain: GLOW },
    xf(vent, 0, 2.05, 0, 1, 1, 1, 0, -HALF_PI),
  );
  return offsetPlace(vent, 0, 2.2, 0);
}

/**
 * The finish arch: two ribs that rise beyond the shoulders and meet over the road above the
 * clear height, carrying a board of made-up glyphs on both faces.
 */
export function finishArch(b: Batches, p: RoadPlace, rng: Rng): void {
  const foot = Math.max(edgeOf(p, -1), edgeOf(p, 1)) + 6.5;
  for (const side of [-1, 1]) {
    b.lit.add(
      tubeGeometry(
        pointsAlong(p, [
          [side * foot, -4, 0],
          [side * foot * 1.04, 5, 0],
          [side * foot * 0.86, 11, 0],
          [side * foot * 0.5, 14, 0],
          [0, 14.6, 0],
        ]),
        (t) => 1.25 - 0.7 * t,
        6,
      ),
      { c: C.rock, c2: C.rockPale },
    );
    b.glow.add(
      tubeGeometry(
        pointsAlong(p, [
          [side * (foot - 0.9), 0, 0],
          [side * (foot * 1.04 - 0.9), 5, 0],
          [side * (foot * 0.86 - 0.8), 10.6, 0],
          [side * foot * 0.5, 13.2, 0],
          [0, 13.8, 0],
        ]),
        () => 0.16,
        4,
      ),
      { c: side < 0 ? C.green : C.violet, gain: GLOW },
    );
    b.glow.add(
      new SphereGeometry(0.9, 6, 4),
      { c: side < 0 ? C.green : C.violet, gain: GLOW },
      xf(p, side * foot * 1.04, 5.4),
    );
  }
  // the glyph board: every glyph is a few bars on a 3 × 3 grid, so no two runs spell the same
  const w = Math.min(foot * 0.9, 10);
  b.lit.add(new BoxGeometry(w * 2, 2.6, 0.5), { c: C.rockDark, c2: C.rock }, xf(p, 0, 10.6));
  const glyphs = 7;
  for (let g = 0; g < glyphs; g++) {
    const gx = (g - (glyphs - 1) / 2) * ((w * 2 - 2) / (glyphs - 1));
    const hue = g % 2 === 0 ? C.green : C.violet;
    const bars = 2 + rng.int(3);
    for (let k = 0; k < bars; k++) {
      const horizontal = rng.chance(0.5);
      const cx = gx + (rng.int(3) - 1) * 0.55 * (horizontal ? 0 : 1);
      const cy = 10.6 + (rng.int(3) - 1) * 0.6 * (horizontal ? 1 : 0);
      b.glow.add(
        new BoxGeometry(horizontal ? 1.5 : 0.28, horizontal ? 0.28 : 1.6, 0.62),
        { c: hue, gain: GLOW },
        xf(p, cx, cy),
      );
    }
  }
}

/** Research outpost: a panelled dome with a lit band and two small modules. */
export function outpostDome(b: Batches, p: Place, scale: number): void {
  const R = 6 * scale;
  b.lit.add(new IcosahedronGeometry(R, 1), { c: 0x3c5a78, c2: 0xd8ecf4 }, xf(p, 0, -R * 0.25));
  b.glow.add(
    new TorusGeometry(R * 0.93, 0.22, 4, 18),
    { c: C.cyan, gain: GLOW },
    xf(p, 0, R * 0.12, 0, 1, 1, 1, 0, HALF_PI),
  );
  b.lit.add(
    new CylinderGeometry(R * 0.32, R * 0.36, R * 0.55, 8),
    { c: 0x3c5a78, c2: C.metal },
    xf(p, R * 1.15, R * 0.1, R * 0.5),
  );
  b.glow.add(
    new BoxGeometry(R * 0.5, R * 0.06, R * 0.06),
    { c: C.amber, gain: GLOW },
    xf(p, R * 1.15, R * 0.4, R * 0.5),
  );
  b.lit.add(
    new BoxGeometry(R * 0.7, R * 0.4, R * 0.5),
    { c: 0x3c5a78, c2: C.metal },
    xf(p, -R * 0.6, 0, -R * 1.1),
  );
}

/** Research outpost: a mast with a dish and a beacon. */
export function outpostAntenna(b: Batches, p: Place, scale: number): void {
  const H = 15 * scale;
  b.lit.add(new CylinderGeometry(0.16, 0.42, H + 3, 5), { c: 0x3c5a78, c2: C.metal }, xf(p, 0, H / 2 - 1.5));
  b.lit.add(
    new ConeGeometry(2.1, 1.1, 10, 1, true),
    { c: C.metal, c2: 0xd8ecf4 },
    xf(p, 0.8, H * 0.72, 0, 1, 1, 1, 0.6, 0, 1.0),
  );
  b.glow.add(new SphereGeometry(0.5, 6, 4), { c: C.pink, gain: GLOW }, xf(p, 0, H + 1.8));
  for (let k = 1; k <= 3; k++)
    b.glow.add(
      new TorusGeometry(0.5 + k * 0.12, 0.07, 3, 8),
      { c: C.cyan, gain: GLOW },
      xf(p, 0, (H * k) / 4, 0, 1, 1, 1, 0, HALF_PI),
    );
  b.lit.add(new BoxGeometry(2.4, 1.6, 2.4), { c: 0x3c5a78, c2: C.metal }, xf(p, 0, 0));
}

/** One towering crystal with a crown of smaller ones, through the shared crystal instances. */
export function crystalSpire(b: Batches, p: Place, scale: number, rng: Rng): void {
  addCrystal(b.crystals, p, 0, -3, 0, 4.2 * scale, 0.06, -0.08, C.violet, 1.05);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const s = scale * rng.range(1.2, 2.6);
    addCrystal(
      b.crystals,
      p,
      Math.cos(a) * 2.4 * scale,
      -2,
      Math.sin(a) * 2.4 * scale,
      s,
      Math.sin(a) * 0.28,
      -Math.cos(a) * 0.28,
      rng.pick([C.violet, C.pink, C.cyan]),
      rng.range(0.8, 1),
    );
  }
}

/** Crystals sprouting from the shoulders and crown of a rock arch built at `p`. */
export function archCrystals(b: Batches, p: RoadPlace, rng: Rng, clear = 5, rise = 12): void {
  const a = Math.max(edgeOf(p, -1), edgeOf(p, 1)) + clear + 2.6;
  for (let k = 0; k < 9; k++) {
    const phi = 0.35 + (k / 8) * (Math.PI - 0.7);
    const c = Math.cos(phi);
    const d = -Math.sign(c) * Math.pow(Math.abs(c), 0.75) * a;
    const h = -3 + (rise + 5.4) * Math.pow(Math.sin(phi), 0.7) + 1.2;
    // tilted outwards along the arch's own normal, so none of them points down at the road
    addCrystal(
      b.crystals,
      p,
      d,
      h,
      rng.range(-1.2, 1.2),
      rng.range(0.7, 1.7),
      rng.range(-0.4, 0.4),
      (HALF_PI - phi) * 0.8,
      rng.pick([C.violet, C.violet, C.pink, C.cyan]),
      rng.range(0.8, 1.05),
    );
  }
}

/** Runs of road that are open on both sides: the spans a bridge set piece dresses. */
export function openSpans(rb: RibbonRuntime): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i < rb.n; i++) {
    const open = rb.edgeL[i] === EDGE_OPEN && rb.edgeR[i] === EDGE_OPEN;
    if (open && start < 0) start = i;
    if ((!open || i === rb.n - 1) && start >= 0) {
      if (i - start > 6) out.push([start, open ? i : i - 1]);
      start = -1;
    }
  }
  return out;
}

/**
 * The vine bridge: leaning posts at both ends, a sagging cable either side of the deck, hangers
 * with glowing buds, and long vines looping under the span. Nothing comes inside the road's width.
 */
export function vineBridge(b: Batches, rb: RibbonRuntime, i0: number, i1: number, rng: Rng): void {
  const n = i1 - i0;
  const at = (i: number, d: number, h: number, out: number[]): void => {
    const i3 = i * 3;
    out.push(
      rb.pos[i3]! + rb.right[i3]! * d + rb.up[i3]! * h,
      rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d + rb.up[i3 + 1]! * h,
      rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d + rb.up[i3 + 2]! * h,
    );
  };
  const VINE = { c: 0x1c4a3a, c2: 0x4a8a5a };
  const TOP = 12.5;
  for (const side of [-1, 1]) {
    let widest = 0;
    for (let i = i0; i <= i1; i++)
      widest = Math.max(widest, rb.halfWidth[i]! + (side < 0 ? rb.shoulderL[i]! : rb.shoulderR[i]!));
    const d = side * (widest + 2);
    const cable: number[] = [];
    const lower: number[] = [];
    const under: number[] = [];
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const sag = (2 * u - 1) * (2 * u - 1);
      const h = 1.9 + (TOP - 1.9) * sag;
      at(i0 + k, d, h, cable);
      at(i0 + k, d + side * 0.5, 0.6 + (TOP * 0.6 - 0.6) * sag, lower);
      at(i0 + k, d * (0.55 + 0.1 * Math.sin(u * 9)), -1.4 - 7 * Math.sin(Math.PI * u), under);
      if (k % 3 === 1 && k > 1 && k < n - 1) {
        // a hanger from the cable past the deck's edge, ending in a bud below it
        const drop = rng.range(2.5, 6.5);
        const pts: number[] = [];
        at(i0 + k, d, h, pts);
        at(i0 + k, d, -drop, pts);
        b.lit.add(
          tubeGeometry(pts, () => 0.09, 3),
          VINE,
        );
        const bud: number[] = [];
        at(i0 + k, d, -drop, bud);
        b.glow.add(
          new SphereGeometry(0.34, 5, 3),
          { c: k % 2 === 0 ? C.green : C.cyan, gain: GLOW },
          m4.makeTranslation(bud[0]!, bud[1]!, bud[2]!),
        );
        const lamp: number[] = [];
        at(i0 + k, d, h + 0.4, lamp);
        b.glow.add(
          new SphereGeometry(0.28, 5, 3),
          { c: C.amber, gain: GLOW },
          m4.makeTranslation(lamp[0]!, lamp[1]!, lamp[2]!),
        );
      }
    }
    b.lit.add(
      tubeGeometry(cable, () => 0.26, 4),
      VINE,
    );
    b.lit.add(
      tubeGeometry(lower, () => 0.15, 3),
      VINE,
    );
    b.lit.add(
      tubeGeometry(under, () => 0.3, 4),
      VINE,
    );
    for (const end of [i0, i1]) {
      // the post leans away from the span, like a mast holding the cable
      const away = end === i0 ? -1 : 1;
      const p: RoadPlace = { ...frameOf(rb, end), halfWidth: rb.halfWidth[end]!, shoulderL: 0, shoulderR: 0 };
      b.lit.add(
        tubeGeometry(
          pointsAlong(p, [
            [d * 1.25, -9, away * 5],
            [d * 1.1, 3, away * 2.5],
            [d, TOP + 0.6, 0],
          ]),
          (t) => 1.1 - 0.6 * t,
          6,
        ),
        { c: 0x3a3450, c2: C.stemPale },
      );
      b.glow.add(
        new SphereGeometry(0.75, 6, 4),
        { c: side < 0 ? C.green : C.violet, gain: GLOW },
        xf(p, d, TOP + 1.5),
      );
      b.glow.add(
        new TorusGeometry(1.0, 0.12, 3, 8),
        { c: C.amber, gain: GLOW },
        xf(p, d * 1.08, 5, away * 2, 1, 1, 1, 0, HALF_PI),
      );
    }
  }
}

function frameOf(rb: RibbonRuntime, i: number): Place {
  const i3 = i * 3;
  return {
    pos: { x: rb.pos[i3]!, y: rb.pos[i3 + 1]!, z: rb.pos[i3 + 2]! },
    fwd: { x: rb.tan[i3]!, y: rb.tan[i3 + 1]!, z: rb.tan[i3 + 2]! },
    up: { x: rb.up[i3]!, y: rb.up[i3 + 1]!, z: rb.up[i3 + 2]! },
    right: { x: rb.right[i3]!, y: rb.right[i3 + 1]!, z: rb.right[i3 + 2]! },
  };
}

export function samplePlace(rb: RibbonRuntime, i: number): RoadPlace {
  return {
    ...frameOf(rb, i),
    halfWidth: rb.halfWidth[i]!,
    shoulderL: rb.shoulderL[i]!,
    shoulderR: rb.shoulderR[i]!,
  };
}

/** A glowing foam ring where falling water lands. */
export function foam(b: Batches, p: Place, radius: number): void {
  b.glow.add(
    new CircleGeometry(radius, 10),
    { c: C.water, gain: 1.3 },
    placeMatrix(p, new Matrix4()).multiply(r4.makeRotationX(-HALF_PI)),
  );
}
