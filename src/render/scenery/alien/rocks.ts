/**
 * Rock built along the road: the cliff faces of the crystal canyon, the crag that covers the cave
 * shortcut, and free-standing arches. All of it is swept in the road's frame.
 */
import { BufferAttribute, Color, Matrix4, Vector3, type BufferGeometry } from 'three';
import type { Rng } from '@/core/rng';
import { EDGE_WALL, type RibbonRuntime } from '@/core/track';
import { C, gridGeometry, lin, makeNoise, placeMatrix, tubeGeometry, type Batch, type RoadPlace } from './kit';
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

/** Points in a cliff's cross-section (see the profile in buildCliffs). */
const CLIFF_POINTS = 12;
const DARK = lin(0x181b3c);
const PALE = lin(0x6e68b4);
const VIOLET = lin(0x4a3a86);
const MOSS = lin(0x1f7a5c);
const RIM = lin(0x63c8c4);
/** Each bed of the wall has its own tone: the strata read as layers before any shader runs. */
const BED_TONE = [0.8, 0.95, 1.1, 0.78, 1.18, 1.0, 0.82, 1.2, 1.0, 1.1, 0.9];
/** How much shade gathers at each point of the profile: in the corners of ledges and under lips. */
const CREASE = [0.6, 0.85, 0.62, 0.7, 1, 0.66, 0.68, 1, 0.9, 1, 0.9, 0.75];

const tmp = new Matrix4();
const rot = new Matrix4();
const tmpV = new Vector3();
const tmpU = new Vector3();
const tmpW = new Vector3();

/**
 * A cliff's surface with its colour baked in: a gradient up each row from dark foot to pale brow,
 * a tone per bed, shade in the creases and under the overhangs, moss on every tread (those also
 * carry the glowmoss veins of the ground shader) and a cool rim on the brow.
 */
function cliffGeometry(rows: Float32Array[], frac: Float32Array[]): BufferGeometry {
  const g = gridGeometry(rows);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const cols = rows[0]!.length / 3;
  const colors = new Float32Array(pos.count * 3);
  const fx = new Float32Array(pos.count * 2);
  let v = 0;
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const order = [r, c, r + 1, c, r + 1, c + 1, r, c, r + 1, c + 1, r, c + 1];
      for (let j = 0; j < 6; j++, v++) {
        const row = order[j * 2]!;
        const col = order[j * 2 + 1]!;
        const t = Math.min(1, Math.max(0, frac[row]![col]!));
        const ny = nor.getY(v);
        // keyed on where the triangle is, so the same build always gives the same pattern
        const h = Math.sin(pos.getX(v - (j % 3)) * 12.9898 + pos.getZ(v - (j % 3)) * 37.719 + c * 7.1) * 43758.5453;
        let shade = BED_TONE[c]! * CREASE[col]! * (0.88 + 0.24 * (h - Math.floor(h)));
        if (ny < -0.15) shade *= 0.5;
        const k = Math.pow(t, 0.8);
        const tint = c % 3 === 1 ? 0.55 : 0;
        let cr = (DARK[0] + (PALE[0] - DARK[0]) * k) * (1 - tint) + VIOLET[0] * tint * (0.5 + k);
        let cg = (DARK[1] + (PALE[1] - DARK[1]) * k) * (1 - tint) + VIOLET[1] * tint * (0.5 + k);
        let cb = (DARK[2] + (PALE[2] - DARK[2]) * k) * (1 - tint) + VIOLET[2] * tint * (0.5 + k);
        if (ny > 0.62 && c > 0 && c < cols - 3) {
          // a tread: moss grows on every ledge
          const m = 0.8;
          cr += (MOSS[0] - cr) * m;
          cg += (MOSS[1] - cg) * m;
          cb += (MOSS[2] - cb) * m;
          fx[v * 2 + 1] = 1;
          shade = 0.8 + 0.4 * (h - Math.floor(h));
        }
        if (col === cols - 3) {
          // the brow catches the last light of the sky
          cr += RIM[0] * 0.45;
          cg += RIM[1] * 0.45;
          cb += RIM[2] * 0.45;
        }
        colors[v * 3] = cr * shade;
        colors[v * 3 + 1] = cg * shade;
        colors[v * 3 + 2] = cb * shade;
      }
    }
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.setAttribute('aFx', new BufferAttribute(fx, 2));
  return g;
}

/**
 * Cliff faces beside the road wherever a zone asks for them: tall on straights and the outside of
 * corners (never closer than 4.6 m to the shoulder), a low rock kerb on the inside so the corner
 * stays open. The walls are terraced: a shelf at kart height, two beds that jut out as overhanging
 * lips, gullies between columns, and every 50 m a buttress that leans out and stands taller than
 * the rest. Big crystals grow from the tall parts.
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
  const offs = new Float32Array(CLIFF_POINTS);
  const hts = new Float32Array(CLIFF_POINTS);
  for (const side of [-1, 1] as const) {
    let rows: Float32Array[] = [];
    let fracs: Float32Array[] = [];
    const flush = (): void => {
      if (rows.length > 1) lit.push(cliffGeometry(rows, fracs));
      rows = [];
      fracs = [];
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
      const nA = noise(i / 9, side * 5.1);
      const nB = noise(i / 2.3, side * 9.7);
      // a buttress every 50 m or so (not in step on the two sides), and a gully here and there
      const butt = H > 7 ? Math.pow(Math.max(0, Math.sin(i * 0.25 + side * 1.1 + 0.6)), 5) * (1 - inside) : 0;
      const gully = noise(i * 1.7, side * 13.3) < 0.27 ? 1 : 0;
      const Hb = H * (1 + 0.38 * butt);
      const foot = Math.min(1.6 + 1.0 * nA, 0.3 * H);
      offs[0] = 0;
      hts[0] = -2.8;
      offs[1] = 0.2 + 0.35 * nB;
      hts[1] = foot;
      offs[2] = 1.5 + 0.8 * nB + 0.5 * gully;
      hts[2] = foot + 0.22;
      offs[3] = 1.8 + 0.8 * nB + gully;
      hts[3] = (0.4 + 0.12 * (nA - 0.5)) * H;
      offs[4] = Math.max(0.5, offs[3]! - 0.75);
      hts[4] = hts[3]! + 0.07 * H;
      offs[5] = offs[3]! + 1.5;
      hts[5] = hts[4]! + 0.02 * H;
      offs[6] = Math.max(0.9, offs[5]! + 0.3 - 2.3 * butt);
      hts[6] = 0.74 * Hb;
      offs[7] = Math.max(0.5, offs[6]! - 0.9);
      hts[7] = 0.81 * Hb;
      offs[8] = offs[7]! + 1.9;
      hts[8] = 0.86 * Hb;
      offs[9] = offs[8]! + 2.2;
      hts[9] = Hb;
      offs[10] = Math.max(offs[9]! + 4, 10.9);
      hts[10] = 0.82 * Hb;
      offs[11] = 17.4;
      hts[11] = 0;
      const pts: number[] = [];
      const frac = new Float32Array(CLIFF_POINTS);
      for (let k = 0; k < CLIFF_POINTS; k++) {
        const off = 4.6 + offs[k]! * squeeze;
        let h = hts[k]!;
        if (k === CLIFF_POINTS - 1) {
          const i3 = i * 3;
          const d = side * (edge + off);
          h =
            terrain.heightAt(rb.pos[i3]! + rb.right[i3]! * d, rb.pos[i3 + 2]! + rb.right[i3 + 2]! * d) -
            1.5 -
            (rb.pos[i3 + 1]! + rb.right[i3 + 1]! * d);
        }
        frac[k] = k >= 9 ? 1 : Math.max(0, h) / Math.max(1, Hb);
        point(rb, i, side * (edge + off + lean * Math.max(0, h)), h, pts);
      }
      rows.push(Float32Array.from(pts));
      fracs.push(frac);
      if (inside < 0.3 && H > 8 && row % 4 === 0) {
        // the upper lip of the cliff: where vines, ledges and ropes hang from
        const i3 = i * 3;
        const at = (k: number): { x: number; y: number; z: number } => ({ x: pts[k * 3]!, y: pts[k * 3 + 1]!, z: pts[k * 3 + 2]! });
        anchors.push({
          sample: i,
          side,
          height: hts[7]!,
          brow: at(7),
          face: at(4),
          foot: at(2),
          footHeight: hts[2]!,
          ledge: at(5),
          ledgeHeight: hts[5]!,
          buttress: butt,
          fwd: { x: rb.tan[i3]!, y: rb.tan[i3 + 1]!, z: rb.tan[i3 + 2]! },
          up: { x: rb.up[i3]!, y: rb.up[i3 + 1]!, z: rb.up[i3 + 2]! },
          right: { x: rb.right[i3]!, y: rb.right[i3 + 1]!, z: rb.right[i3 + 2]! },
        });
      }

      if (inside < 0.3 && H > 7 && rng.chance(0.25 * density + 0.1)) {
        // shards in the face itself, at eye level: short, and based far enough back that even
        // their tips stay 4 m beyond the shoulder
        const f = rng.range(0.5, 0.7);
        const q: number[] = [];
        point(rb, i, side * (edge + 4.6 + (offs[5]! + 0.2) * squeeze + lean * H * f), H * f, q);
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
        point(rb, i, side * (edge + off), Hb * rng.range(0.8, 0.95), p);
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
  /** Height of the upper lip above the road, metres. */
  height: number;
  /** The upper lip: it overhangs, so what hangs from it hangs free. */
  brow: { x: number; y: number; z: number };
  /** The lower lip, half-way up the face. */
  face: { x: number; y: number; z: number };
  /** The back of the shelf at kart height, and how high it is above the road. */
  foot: { x: number; y: number; z: number };
  footHeight: number;
  /** The back of the ledge above the lower lip, and its height above the road. */
  ledge: { x: number; y: number; z: number };
  ledgeHeight: number;
  /** 0..1: how much of a buttress stands here. */
  buttress: number;
  fwd: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  right: { x: number; y: number; z: number };
}

export interface Crag {
  /** Place at the foot of the front face, on the cave road, facing along it. */
  front: { ribbon: number; sample: number; height: number; leftWidth: number; rightWidth: number } | null;
  /** The last roofed sample and the height of the rock over it: the crag is low and round there. */
  back: { sample: number; height: number } | null;
  /** Where the rock is only a skin over the tunnel's wall, beside another road: sample, side, reach, height. */
  flank: Array<{ sample: number; side: number; reach: number; height: number }>;
  /** First and last roofed samples that the crag covers. */
  first: number;
  last: number;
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
    // where another road runs right beside the tunnel the rock is only a skin over its wall; where
    // the two roads all but touch there is no room even for that
    if (rb.edgeL[i] !== EDGE_WALL || rb.edgeR[i] !== EDGE_WALL) continue;
    if (info.freeWidth(rb.index, i, -1, 6, 0.6) < 0.1 || info.freeWidth(rb.index, i, 1, 6, 0.6) < 0.1) continue;
    picked.push(i);
  }
  if (picked.length < 4) return { front: null, back: null, flank: [], first: 0, last: 0 };
  const flank: Crag['flank'] = [];
  const used = picked.filter((_, k) => k % 2 === 0 || k === picked.length - 1);
  let front: Crag['front'] = null;
  let back: Crag['back'] = null;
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
    const reach = (side: number): { w: number; tight: boolean } => {
      if (info.freeWidth(rb.index, i, side, 6, 4) >= 1.6) return { w: hw + Math.max(1.8, info.freeWidth(rb.index, i, side, 36, 9)), tight: false };
      const free = info.freeWidth(rb.index, i, side, 6, 0.6);
      return { w: hw + Math.min(free + 0.25, Math.max(0.55, free * 0.8)), tight: true };
    };
    const L = reach(-1);
    const Rt = reach(1);
    const wl = L.w;
    const wr = Rt.w;
    if (L.tight) flank.push({ sample: i, side: -1, reach: wl, height: 0 });
    if (Rt.tight) flank.push({ sample: i, side: 1, reach: wr, height: 0 });
    // high over the waterfall, then falling away to a low round shoulder over the way out
    const low = Math.min(1, Math.max(0, (t - 0.45) / 0.45));
    const H = Math.max(
      13,
      (17 + 11 * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.25))) * (0.85 + 0.3 * noise(i / 5, 1.5)) * (1 - 0.42 * low),
    );
    for (const f of flank) if (f.sample === i) f.height = H * 0.8;
    if (r === used.length - 1) back = { sample: i, height: H * 0.95 };
    if (r === 0) front = { ribbon: rb.index, sample: i, height: H, leftWidth: wl, rightWidth: wr };
    const pts: number[] = [];
    for (let k = 0; k < K; k++) {
      const phi = (k / (K - 1)) * Math.PI;
      const c = Math.cos(phi);
      const side = c > 0 ? L : Rt;
      const w = side.tight ? side.w : Math.max(hw + 1.7, side.w * (0.82 + 0.3 * noise(i / 4 + k * 3.1, k * 1.7)));
      const lift = 0.8 + 0.35 * noise(i / 3 + 20, k * 2.3);
      // squarer shoulders where it is low or squeezed, so that the rock still clears the tunnel it covers
      point(rb, i, -c * w, -5 + (H * lift + 5) * Math.pow(Math.sin(phi), side.tight ? 0.3 : 0.7 - 0.28 * low), pts);
    }
    if (r === 0) rows.push(arch(i));
    rows.push(Float32Array.from(pts));
    if (r === used.length - 1) rows.push(arch(i));
  });
  lit.add(gridGeometry(rows), { c: C.rockDark, c2: C.rockPale, mottle: 0.22 });
  return { front, back, flank, first: picked[0]!, last: picked[picked.length - 1]! };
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
