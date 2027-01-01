/**
 * Rock built along the road: the cliff faces of the crystal canyon, the crag that covers the cave
 * shortcut, and free-standing arches. All of it is swept in the road's frame.
 */
import { Color, Matrix4, Vector3 } from 'three';
import type { Rng } from '@/core/rng';
import type { RibbonRuntime } from '@/core/track';
import { C, gridGeometry, makeNoise, placeMatrix, tubeGeometry, type Batch, type RoadPlace } from './kit';
import type { Instances } from './flora';
import { ZONES, isTunnel, type RoadInfo } from './roadinfo';
import type { Terrain } from './terrain';

function point(rb: RibbonRuntime, i: number, d: number, h: number, out: number[]): void {
  const i3 = i * 3;
  out.push(
    rb.pos[i3]! + rb.right[i3]! * d + rb.up[i3]! * h,
    rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d + rb.up[i3 + 1]! * h,
    rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d + rb.up[i3 + 2]! * h,
  );
}

const CLIFF_OFFSETS = [4.6, 5.6, 7.2, 10.2, 15.5, 22];
const CLIFF_HEIGHTS = [-2.8, 0.5, 0.86, 1, 0.82, 0];

const tmp = new Matrix4();
const rot = new Matrix4();
const tmpV = new Vector3();
const tmpU = new Vector3();
const tmpW = new Vector3();

/**
 * Cliff faces beside the road wherever a zone asks for them: tall on straights and the outside of
 * corners (never closer than 4.6 m to the shoulder), a low rock kerb on the inside so the corner
 * stays open. Big crystals grow from the tall parts.
 */
export function buildCliffs(
  info: RoadInfo,
  terrain: Terrain,
  rng: Rng,
  seed: number,
  lit: Batch,
  crystals: Instances,
  density: number,
): CliffAnchor[] {
  const anchors: CliffAnchor[] = [];
  const { track } = info;
  const rb = track.main;
  const noise = makeNoise(seed ^ 0x51f3);
  const raw = new Float32Array(rb.n);
  for (let i = 0; i < rb.n; i++) raw[i] = ZONES[info.zoneOfSample[i]!].cliff;
  const tall = new Float32Array(rb.n);
  for (let i = 0; i < rb.n; i++) {
    let sum = 0;
    for (let k = -6; k <= 6; k++) sum += raw[(i + k + rb.n) % rb.n]!;
    tall[i] = sum / 13;
  }
  for (const side of [-1, 1] as const) {
    let rows: Float32Array[] = [];
    const flush = (): void => {
      if (rows.length > 1) lit.add(gridGeometry(rows), { c: C.rockDark, c2: C.rockPale, mottle: 0.22 });
      rows = [];
    };
    for (let row = 0; row <= rb.n; row += 2) {
      const i = row % rb.n;
      const free = tall[i]! > 0.5 ? info.freeWidth(0, i, side, 24, 3) : 0;
      if (free < 8 || isTunnel(rb, i)) {
        flush();
        continue;
      }
      const inside = info.inside(0, i, side);
      const squeeze = Math.min(1, free / 22);
      let H = tall[i]! * (0.6 + 0.8 * noise(i / 7, side * 3.3)) * Math.min(1, free / 14);
      H = H + (1.4 - H) * inside;
      const edge = rb.halfWidth[i]! + (side < 0 ? rb.shoulderL[i]! : rb.shoulderR[i]!);
      // a banked road tilts its frame: cancel the part of that lean that comes towards the road
      const lean = Math.max(0, side * rb.right[i * 3 + 1]!);
      const pts: number[] = [];
      for (let k = 0; k < CLIFF_OFFSETS.length; k++) {
        const off =
          4.6 +
          (CLIFF_OFFSETS[k]! - 4.6) * squeeze +
          (k > 0 && k < 5 ? (noise(i / 3 + k * 7, side) - 0.5) * 1.6 : 0);
        let h = CLIFF_HEIGHTS[k]! * (k === 0 ? 1 : H);
        if (k === CLIFF_OFFSETS.length - 1) {
          const i3 = i * 3;
          const d = side * (edge + off);
          h =
            terrain.heightAt(rb.pos[i3]! + rb.right[i3]! * d, rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d) -
            1.5 -
            (rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d);
        }
        point(rb, i, side * (edge + off + lean * Math.max(0, h)), h, pts);
      }
      rows.push(Float32Array.from(pts));
      if (inside < 0.3 && H > 8 && row % 4 === 0) {
        // the brow of the cliff (third point of the profile): where vines, ledges and ropes hang from
        const i3 = i * 3;
        anchors.push({
          sample: i,
          side,
          height: H * 0.86,
          brow: { x: pts[6]!, y: pts[7]!, z: pts[8]! },
          face: { x: (pts[3]! + pts[6]!) / 2, y: (pts[4]! + pts[7]!) / 2, z: (pts[5]! + pts[8]!) / 2 },
          fwd: { x: rb.tan[i3]!, y: rb.tan[i3 + 1]!, z: rb.tan[i3 + 2]! },
          up: { x: rb.up[i3]!, y: rb.up[i3 + 1]!, z: rb.up[i3 + 2]! },
          right: { x: rb.right[i3]!, y: rb.right[i3 + 1]!, z: rb.right[i3 + 2]! },
        });
      }

      if (inside < 0.3 && H > 7 && rng.chance(0.25 * density + 0.1)) {
        // shards in the face itself, at eye level: short, and based far enough back that even
        // their tips stay 4 m beyond the shoulder
        const f = rng.range(0.32, 0.7);
        const q: number[] = [];
        point(rb, i, side * (edge + 6.4 + f * 3 + lean * H * f), H * f, q);
        const hue = rng.pick([C.violet, C.pink, C.cyan]);
        for (let j = 0; j < 3; j++) {
          const s = rng.range(0.45, 0.95);
          const m = new Matrix4().makeBasis(
            tmpV.set(rb.right[i * 3]!, rb.right[i * 3 + 1]!, rb.right[i * 3 + 2]!),
            tmpU.set(rb.up[i * 3]!, rb.up[i * 3 + 1]!, rb.up[i * 3 + 2]!),
            tmpW.set(-rb.tan[i * 3]!, -rb.tan[i * 3 + 1]!, -rb.tan[i * 3 + 2]!),
          );
          m.setPosition(q[0]!, q[1]!, q[2]!);
          m.multiply(rot.makeRotationZ(side * rng.range(0.2, 0.65))).multiply(
            rot.makeRotationX(rng.range(-0.7, 0.7)),
          );
          m.multiply(tmp.makeScale(s, s * rng.range(0.9, 1.3), s));
          crystals.matrices.push(m);
          crystals.colors.push(new Color(hue).multiplyScalar(rng.range(0.8, 1.05)));
        }
      }
      if (inside < 0.3 && H > 7 && rng.chance(0.3 * density + 0.1)) {
        // a big crystal leaning out of the cliff's shoulder, away from the road
        const p: number[] = [];
        const off = rng.range(8, 11) * squeeze + lean * H;
        point(rb, i, side * (edge + off), H * rng.range(0.55, 0.9), p);
        const place: RoadPlace = {
          pos: { x: p[0]!, y: p[1]!, z: p[2]! },
          fwd: { x: rb.tan[i * 3]!, y: rb.tan[i * 3 + 1]!, z: rb.tan[i * 3 + 2]! },
          up: { x: rb.up[i * 3]!, y: rb.up[i * 3 + 1]!, z: rb.up[i * 3 + 2]! },
          right: { x: rb.right[i * 3]!, y: rb.right[i * 3 + 1]!, z: rb.right[i * 3 + 2]! },
          halfWidth: 0,
          shoulderL: 0,
          shoulderR: 0,
        };
        const hue = rng.pick([C.violet, C.violet, C.pink, C.cyan]);
        const n = 2 + rng.int(3);
        for (let j = 0; j < n; j++) {
          const s = rng.range(1.2, 2.6) * (j === 0 ? 1 : 0.55);
          const m = placeMatrix(place, new Matrix4());
          m.multiply(rot.makeRotationZ(-side * rng.range(0.1, 0.7))).multiply(
            rot.makeRotationX(rng.range(-0.5, 0.5)),
          );
          m.multiply(tmp.makeScale(s, s * rng.range(0.9, 1.4), s));
          crystals.matrices.push(m);
          crystals.colors.push(new Color(hue).multiplyScalar(rng.range(0.8, 1.05)));
        }
      }
    }
    flush();
  }
  return anchors;
}

/** A point on the brow of a canyon wall, with the road's frame there. */
export interface CliffAnchor {
  sample: number;
  side: -1 | 1;
  /** Height of the brow above the road, metres. */
  height: number;
  brow: { x: number; y: number; z: number };
  /** Half-way up the face below the brow. */
  face: { x: number; y: number; z: number };
  fwd: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  right: { x: number; y: number; z: number };
}

export interface Crag {
  /** Place at the foot of the front face, on the cave road, facing along it. */
  front: { ribbon: number; sample: number; height: number; leftWidth: number; rightWidth: number } | null;
}

/**
 * The crag over a tunnel: a rock ridge swept along the tunnelled stretch of a branch, wide where
 * there is room and never closer than 4 m to another road, with an arched opening at each end.
 */
export function buildCrag(info: RoadInfo, rb: RibbonRuntime, seed: number, lit: Batch): Crag {
  const noise = makeNoise(seed ^ 0x77aa);
  const K = 11;
  const rows: Float32Array[] = [];
  const picked: number[] = [];
  for (let i = 0; i < rb.n; i++) {
    if (!isTunnel(rb, i)) continue;
    if (info.freeWidth(rb.index, i, -1, 6, 4) < 1.6 || info.freeWidth(rb.index, i, 1, 6, 4) < 1.6) continue;
    picked.push(i);
  }
  if (picked.length < 4) return { front: null };
  const used = picked.filter((_, k) => k % 2 === 0 || k === picked.length - 1);
  let front: Crag['front'] = null;
  const arch = (i: number): Float32Array => {
    const hw = rb.halfWidth[i]!;
    const pts: number[] = [];
    for (let k = 0; k < K; k++) {
      const phi = (k / (K - 1)) * Math.PI;
      const c = Math.cos(phi);
      // squared-off: the opening clears the whole road width up to the clear height
      point(
        rb,
        i,
        -Math.sign(c) * Math.pow(Math.abs(c), 0.4) * (hw + 1.5),
        -1 + 9 * Math.pow(Math.sin(phi), 0.4),
        pts,
      );
    }
    return Float32Array.from(pts);
  };
  used.forEach((i, r) => {
    const t = r / (used.length - 1);
    const hw = rb.halfWidth[i]!;
    const wl = hw + Math.max(1.8, info.freeWidth(rb.index, i, -1, 36, 9));
    const wr = hw + Math.max(1.8, info.freeWidth(rb.index, i, 1, 36, 9));
    const H = (17 + 11 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.25))) * (0.85 + 0.3 * noise(i / 5, 1.5));
    if (r === 0) front = { ribbon: rb.index, sample: i, height: H, leftWidth: wl, rightWidth: wr };
    const pts: number[] = [];
    for (let k = 0; k < K; k++) {
      const phi = (k / (K - 1)) * Math.PI;
      const c = Math.cos(phi);
      const w = (c > 0 ? wl : wr) * (0.82 + 0.3 * noise(i / 4 + k * 3.1, k * 1.7));
      const lift = 0.8 + 0.35 * noise(i / 3 + 20, k * 2.3);
      point(rb, i, -c * Math.max(hw + 1.7, w), -5 + (H * lift + 5) * Math.pow(Math.sin(phi), 0.7), pts);
    }
    if (r === 0) rows.push(arch(i));
    rows.push(Float32Array.from(pts));
    if (r === used.length - 1) rows.push(arch(i));
  });
  lit.add(gridGeometry(rows), { c: C.rockDark, c2: C.rockPale, mottle: 0.22 });
  return { front };
}

/**
 * A rock arch over the road at a place: feet at least `clear` metres beyond the shoulders, the
 * underside well above the clear height.
 */
export function rockArch(lit: Batch, place: RoadPlace, seed: number, clear = 5, rise = 12): void {
  const noise = makeNoise(seed);
  const a = Math.max(place.halfWidth + place.shoulderL, place.halfWidth + place.shoulderR) + clear + 2.6;
  const pts: number[] = [];
  const N = 14;
  for (let k = 0; k <= N; k++) {
    const phi = (k / N) * Math.PI;
    const c = Math.cos(phi);
    const d = -Math.sign(c) * Math.pow(Math.abs(c), 0.75) * a + (noise(k * 0.9, 1) - 0.5) * 1.2;
    const h = -3 + (rise + 5.4) * Math.pow(Math.sin(phi), 0.7);
    const f = (noise(k * 0.7, 9) - 0.5) * 3;
    pts.push(
      place.pos.x + place.right.x * d + place.up.x * h + place.fwd.x * f,
      place.pos.y + place.right.y * d + place.up.y * h + place.fwd.y * f,
      place.pos.z + place.right.z * d + place.up.z * h + place.fwd.z * f,
    );
  }
  lit.add(
    tubeGeometry(pts, (t) => 2.6 - 1.1 * Math.sin(t * Math.PI) + 0.5 * noise(t * 9, 4), 6),
    { c: C.rockDark, c2: C.rockPale, mottle: 0.22 },
  );
}
