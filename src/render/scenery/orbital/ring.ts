/**
 * THE RING. The road runs round the inside of the habitat ring, so the body is built in the
 * ring's own coordinates (angle round the axis, distance along the axis, radius), and those are
 * derived from the road frames at the ring's entry: "up" there points at the axis.
 */
import { makeFrame, type TrackRuntime } from '@/core/track';
import type { Rng } from '@/core/rng';
import { add, at, cross, dot, mad, mul, norm, shade, sub, vec, type Basis, type RGB, type V } from './geo';
import { C, N, basisOf, clearance, glyphs, placeAt, DECK_DROP, type Kit } from './kit';

export interface RingShape {
  centre: V;
  /** Unit axis, and the two directions that span the ring's plane: "down" and "forward" at the entry. */
  axis: V;
  down: V;
  fwd: V;
  radius: number;
  width: number;
  sIn: number;
  sOut: number;
  /** Where the two lanes sit along the axis at the bottom of the ring. */
  xIn: number;
  xOut: number;
  halfWidth: number;
}

/**
 * Works the ring out from the road itself: the axis from how the road's "up" turns, the centre and
 * radius from three points of the lap inside it. `hint` (the track author's prop) may supply the
 * centre, the radius and the width of the body.
 */
export function ringShape(track: TrackRuntime, sIn: number, sOut: number, hint?: { centre?: V; radius?: number; width?: number }): RingShape {
  const f = makeFrame();
  const frame = (t: number): { p: V; up: V; fwd: V } => {
    track.frameAt(0, sIn + (sOut - sIn) * t, f);
    return { p: vec(f.p), up: vec(f.n), fwd: vec(f.t) };
  };
  const a = frame(0.2);
  const b = frame(0.5);
  const c = frame(0.8);
  const axis = norm(cross(a.up, frame(0.45).up));
  // circumcentre of the three points, in the plane across the axis
  const u = norm(sub(sub(b.p, a.p), mul(axis, dot(sub(b.p, a.p), axis))));
  const w = cross(axis, u);
  const flat = (p: V): [number, number] => [dot(sub(p, a.p), u), dot(sub(p, a.p), w)];
  const [bx, by] = flat(b.p);
  const [cx, cy] = flat(c.p);
  const det = 2 * (bx * cy - by * cx);
  const ux = (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / det;
  const uy = (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / det;
  track.frameAt(0, sIn, f);
  const pIn = vec(f.p);
  const fwdIn = vec(f.t);
  const halfWidth = f.halfWidth;
  track.frameAt(0, sOut, f);
  const pOut = vec(f.p);
  const mid = mad(pIn, sub(pOut, pIn), 0.5);
  const onAxis = mad(mad(a.p, u, ux), w, uy);
  const centre = hint?.centre ?? mad(onAxis, axis, dot(sub(mid, onAxis), axis));
  const radius = hint?.radius ?? Math.hypot(ux, uy);
  // "down" is from the centre to where the lap enters: the road frame there is already leaning
  // into the climb, so its own up would turn the whole ring by a few degrees
  const toEntry = sub(pIn, centre);
  const down = norm(sub(toEntry, mul(axis, dot(toEntry, axis))));
  let fwd = norm(cross(axis, down));
  if (dot(fwd, fwdIn) < 0) fwd = mul(fwd, -1);
  return { centre, axis, down, fwd, radius, width: hint?.width ?? Math.abs(dot(sub(pOut, pIn), axis)) + 2 * halfWidth + 8, sIn, sOut, xIn: dot(sub(pIn, centre), axis), xOut: dot(sub(pOut, centre), axis), halfWidth };
}

const SEG = 72;
/** How many segments of floor are cut away where a lane enters or leaves along the deck. */
const NOTCH = 7;

export function habitatRing(kit: Kit, ring: RingShape): void {
  const { lit, neon, chase, rng: base, quality } = kit;
  const rng = base.fork();
  const { centre, axis, down, fwd, radius: R, width } = ring;
  const W = width / 2;
  const P = (seg: number, x: number, r: number): V => {
    const a = (seg / SEG) * Math.PI * 2;
    const c = Math.cos(a) * r;
    const s = Math.sin(a) * r;
    return [centre[0] + axis[0] * x + down[0] * c + fwd[0] * s, centre[1] + axis[1] * x + down[1] * c + fwd[1] * s, centre[2] + axis[2] * x + down[2] * c + fwd[2] * s];
  };
  const FLOOR = R + 0.25;
  const LINE = R + 0.12;
  const SKIN = R + 5;
  const RIM = R - 6;
  const notchHalf = ring.halfWidth + 2.6;
  // the in lane arrives under the segments just before angle 0, the out lane leaves under those after
  // The outer skin lies lower than the floor at the same angle, so it is cut one segment further
  // to keep 7 m of headroom over the lane.
  const cut = (seg: number, x: number, extra = 0): boolean => (seg >= SEG - NOTCH - extra && Math.abs(x - ring.xIn) < notchHalf) || (seg < NOTCH + extra && Math.abs(x - ring.xOut) < notchHalf);
  const bounds = [...new Set([-W, -W + 1.6, ring.xIn - notchHalf, ring.xIn + notchHalf, ring.xOut - notchHalf, ring.xOut + notchHalf, W - 1.6, W].map((v) => Math.max(-W, Math.min(W, v))))].sort((a, b) => a - b);
  // the road's right-hand side at the entry decides which rim glows orange, as on the road walls
  const rightSign = Math.sign(dot(vec(placeAt(kit.track, 0, ring.sIn).right), axis)) || 1;
  const glowAt = (x: number): RGB => (x * rightSign > 0 ? N.orange : N.cyan);

  for (let seg = 0; seg < SEG; seg++) {
    for (let k = 0; k < bounds.length - 1; k++) {
      const x0 = bounds[k]!;
      const x1 = bounds[k + 1]!;
      const walkway = k === 0 || k === bounds.length - 2;
      const tone = walkway ? C.mid : (seg + k) % 2 === 0 ? C.deckB : C.deckC;
      const floorTone = rng.chance(0.1) ? shade(tone, 1.25) : tone;
      const skin = rng.chance(0.18) ? C.mid : rng.chance(0.5) ? C.white : C.steel;
      if (!cut(seg, (x0 + x1) / 2)) lit.quad(P(seg, x0, FLOOR), P(seg, x1, FLOOR), P(seg + 1, x1, FLOOR), P(seg + 1, x0, FLOOR), floorTone);
      if (!cut(seg, (x0 + x1) / 2, 1)) lit.quad(P(seg, x0, SKIN), P(seg + 1, x0, SKIN), P(seg + 1, x1, SKIN), P(seg, x1, SKIN), skin);
    }
    for (const side of [-1, 1]) {
      const x = side * W;
      // rim wall, its ledge, and the glowing edge of the ledge
      lit.quad(P(seg, x, SKIN), P(seg + 1, x, SKIN), P(seg + 1, x, RIM), P(seg, x, RIM), seg % 6 === 0 ? C.mid : C.white);
      lit.quad(P(seg, x, RIM), P(seg + 1, x, RIM), P(seg + 1, x - side * 1.6, RIM), P(seg, x - side * 1.6, RIM), C.steel);
      neon.quad(P(seg, x - side * 1.6, RIM - 0.02), P(seg + 1, x - side * 1.6, RIM - 0.02), P(seg + 1, x - side * 1.6, RIM + 0.5), P(seg, x - side * 1.6, RIM + 0.5), glowAt(x));
      // windows on both faces of the wall
      if (seg % 3 !== 0 && (quality !== 'low' || seg % 2 === 0)) {
        const a0 = seg + 0.18;
        const a1 = seg + 0.82;
        // big panes: kept under the bloom threshold, or the whole rim wall turns into a lamp
        const tint = shade(rng.chance(0.3) ? N.cyan : N.warm, 0.55);
        for (const off of [-0.07, 0.07]) neon.quad(P(a0, x + off, R - 2.2), P(a1, x + off, R - 2.2), P(a1, x + off, R - 4.2), P(a0, x + off, R - 4.2), tint);
      }
      // lines of light round the floor; the road covers them wherever it passes over
      const xl = side * (W - 1.6);
      neon.quad(P(seg, xl, LINE), P(seg + 1, xl, LINE), P(seg + 1, xl - side * 0.45, LINE), P(seg, xl - side * 0.45, LINE), glowAt(x));
      // chase lamps under the ledge, running the way the lap runs
      for (let k = 0; k < 2; k++) {
        const a = seg + k * 0.5 + 0.1;
        const u = -((seg + k * 0.5) / SEG) * 8;
        chase.quad(P(a, x - side * 0.06, R - 5.1), P(a + 0.22, x - side * 0.06, R - 5.1), P(a + 0.22, x - side * 0.06, R - 5.7), P(a, x - side * 0.06, R - 5.7), N.white, [u, 0, u, 1]);
      }
    }
    // joints across the floor every third segment
    if (seg % 3 === 0) {
      for (let k = 0; k < bounds.length - 1; k++) {
        if (cut(seg, (bounds[k]! + bounds[k + 1]!) / 2) || cut(seg - 1 < 0 ? SEG - 1 : seg - 1, (bounds[k]! + bounds[k + 1]!) / 2)) continue;
        neon.quad(P(seg - 0.03, bounds[k]!, LINE), P(seg + 0.03, bounds[k]!, LINE), P(seg + 0.03, bounds[k + 1]!, LINE), P(seg - 0.03, bounds[k + 1]!, LINE), N.dim);
      }
    }
  }

  // the cut edges of the two notches: walls through the ring's body and a glowing outline
  for (const [x, first, last, dir] of [[ring.xIn, SEG - NOTCH, SEG, -1], [ring.xOut, 0, NOTCH, 1]] as const) {
    const endSeg = dir > 0 ? last : first;
    for (const side of [-1, 1]) {
      const xe = x + side * notchHalf;
      for (let seg = first; seg < last; seg++) {
        lit.quad(P(seg, xe, FLOOR), P(seg + 1, xe, FLOOR), P(seg + 1, xe, SKIN), P(seg, xe, SKIN), C.dark);
        neon.quad(P(seg, xe, LINE), P(seg + 1, xe, LINE), P(seg + 1, xe + side * 0.5, LINE), P(seg, xe + side * 0.5, LINE), glowAt(x));
      }
      lit.tri(P(endSeg, xe, FLOOR), P(endSeg, xe, SKIN), P(endSeg + dir, xe, SKIN), C.dark);
    }
    // the end of the notch slants from the floor's edge out to the skin's, which is cut further
    lit.quad(P(endSeg, x - notchHalf, FLOOR), P(endSeg, x + notchHalf, FLOOR), P(endSeg + dir, x + notchHalf, SKIN), P(endSeg + dir, x - notchHalf, SKIN), C.dark);
    neon.quad(P(endSeg, x - notchHalf, LINE), P(endSeg, x + notchHalf, LINE), P(endSeg + dir * 0.1, x + notchHalf, LINE), P(endSeg + dir * 0.1, x - notchHalf, LINE), N.white);
  }

  // ribs: pylons on the rim walls and a beam across, well above the road
  const ribs = quality === 'low' ? 6 : 10;
  const BEAM = R - 12.5;
  for (let i = 0; i < ribs; i++) {
    const seg = SEG * (0.125 + (0.75 * i) / (ribs - 1));
    for (const side of [-1, 1]) {
      const x = side * (W - 0.8);
      lit.quad(P(seg - 0.12, x, RIM), P(seg + 0.12, x, RIM), P(seg + 0.12, x, BEAM - 0.8), P(seg - 0.12, x, BEAM - 0.8), C.white);
      lit.quad(P(seg - 0.12, x - side * 1.4, RIM), P(seg + 0.12, x - side * 1.4, RIM), P(seg + 0.12, x - side * 1.4, BEAM - 0.8), P(seg - 0.12, x - side * 1.4, BEAM - 0.8), C.steel);
      for (const e of [-0.12, 0.12]) lit.quad(P(seg + e, x, RIM), P(seg + e, x - side * 1.4, RIM), P(seg + e, x - side * 1.4, BEAM - 0.8), P(seg + e, x, BEAM - 0.8), C.steel);
    }
    const b: Basis = { o: P(seg, 0, BEAM), x: axis, y: norm(sub(centre, P(seg, 0, BEAM))), z: norm(sub(P(seg + 0.5, 0, BEAM), P(seg - 0.5, 0, BEAM))) };
    lit.box(b, -W, W, 0, 0.8, -0.5, 0.5, C.white);
    neon.quad(at(b, -W + 3, -0.04, -0.22), at(b, W - 3, -0.04, -0.22), at(b, W - 3, -0.04, 0.22), at(b, -W + 3, -0.04, 0.22), i % 2 === 0 ? N.cyan : N.orange);
    // spokes to the hub from every other rib
    if (quality !== 'low' && i % 2 === 0) for (const side of [-1, 1]) lit.beam(P(seg, side * (W - 1.5), BEAM - 0.8), P(seg, side * (W - 6), 4.5), 0.9, C.steel, axis);
  }
  // the hub on the axis
  if (quality !== 'low') {
    const a = add(centre, mul(axis, -W - 7));
    const b2 = add(centre, mul(axis, W + 7));
    lit.cyl(a, b2, 4.5, 4.5, 12, C.white, true, down);
    for (const x of [-W - 2, -8, 8, W + 2]) {
      const c = add(centre, mul(axis, x));
      neon.cyl(mad(c, axis, -0.5), mad(c, axis, 0.5), 4.62, 4.62, 12, x < 0 === rightSign < 0 ? N.orange : N.cyan, false, down);
    }
  }

  // cradles: feet outside the rim walls that carry the ring on the deck
  for (const side of [-1, 1]) {
    for (const seg of [-NOTCH + 0.5, NOTCH - 0.5]) {
      const top = P(seg, side * (W + 2.6), SKIN + 0.6);
      const foot = mad(top, down, 24);
      const b: Basis = { o: top, x: axis, y: mul(down, -1), z: fwd };
      if (clearance(kit, foot, 20, 30) < 3 || clearance(kit, top, 20, 30) < 3) continue;
      lit.box(b, -2.4, 2.4, -18, 0, -3, 3, C.mid, C.steel);
      neon.quad(at(b, -side * 2.44, -16, -0.3), at(b, -side * 2.44, -16, 0.3), at(b, -side * 2.44, -1, 0.3), at(b, -side * 2.44, -1, -0.3), glowAt(side));
    }
  }
}

/**
 * Lamp posts and low modules on the ring's floor either side of the road. Each stands along the
 * road frame's own "up", which inside the ring points at the axis.
 */
export function ringFloorDressing(kit: Kit, ring: RingShape): void {
  const { lit, neon, track, rng: base } = kit;
  const rng = base.fork();
  const W = ring.width / 2;
  const step = 15 / (0.55 + 0.45 * kit.density);
  let n = 0;
  for (let s = ring.sIn + 24; s < ring.sOut - 24; s += step, n++) {
    const side = n % 2 === 0 ? -1 : 1;
    const f = track.frameAt(0, s, makeFrame());
    const edge = f.halfWidth + 0.5;
    const place = placeAt(track, 0, s);
    const axial = (p: V): number => dot(sub(p, ring.centre), ring.axis);
    // a lamp post close to the wall
    const post = basisOf(place, side * (edge + 1.7), -0.25);
    if (Math.abs(axial(post.o)) < W - 2.2 && clearance(kit, at(post, 0, 1, 0)) > 1.2) {
      lit.box(post, -0.16, 0.16, 0, 5.2, -0.16, 0.16, C.steel);
      lit.box(post, -0.5, 0.5, 0, 0.5, -0.5, 0.5, C.dark);
      neon.box(post, -0.45, 0.45, 5.2, 5.6, -0.8, 0.8, side < 0 ? N.cyan : N.orange);
    }
    // a low habitat module further out, where there is room between the road and the rim wall
    const off = edge + rng.range(4.5, 9);
    const mod = basisOf(place, -side * off, -0.25);
    const half = rng.range(1.6, 2.6);
    const long = rng.range(2.2, 4.5);
    const tall = rng.range(1.6, 2.8);
    let ok = true;
    for (const x of [-half, half]) for (const z of [-long, long]) if (Math.abs(axial(at(mod, x, 0, z))) > W - 2.4 || clearance(kit, at(mod, x, 1, z)) < 2.4) ok = false;
    if (!ok) continue;
    lit.box(mod, -half, half, 0, tall, -long, long, rng.chance(0.5) ? C.white : C.steel, C.mid);
    lit.box(mod, -half - 0.05, half + 0.05, tall * 0.25, tall * 0.4, -long - 0.05, long + 0.05, rng.chance(0.5) ? C.orange : C.teal);
    const xw = side * (half + 0.04);
    neon.quad(at(mod, xw, tall * 0.55, -long * 0.7), at(mod, xw, tall * 0.55, long * 0.7), at(mod, xw, tall * 0.85, long * 0.7), at(mod, xw, tall * 0.85, -long * 0.7), N.warm);
  }
}

/**
 * The portal where a lane passes through the ring's body: a gate at the outer end of the notch,
 * standing on the deck. `s` is where the lane meets the ring; `toward` is +1 when the mouth lies
 * ahead of it (the way out) and -1 when it lies behind (the way in).
 */
export function ringPortal(kit: Kit, ribbon: number, s: number, toward: 1 | -1, ring: RingShape, rng: Rng): void {
  const { lit, neon, chase, track } = kit;
  const mouth = Math.sin((NOTCH / SEG) * Math.PI * 2) * (ring.radius + 0.25);
  const lift = ring.radius - Math.cos((NOTCH / SEG) * Math.PI * 2) * (ring.radius + 0.25);
  const b = basisOf(placeAt(track, ribbon, s + toward * mouth));
  const x = ring.halfWidth + 2.6;
  const top = lift + 0.2;
  for (const side of [-1, 1]) {
    lit.box(b, side * x - 1.1, side * x + 1.1, -DECK_DROP, top + 2.2, -1.2, 1.2, C.white);
    lit.box(b, side * x - 1.5, side * x + 1.5, -DECK_DROP, 1.2, -1.6, 1.6, C.orange);
    const xi = side * (x - 1.14);
    neon.quad(at(b, xi, 0.2, -0.3), at(b, xi, 0.2, 0.3), at(b, xi, top, 0.3), at(b, xi, top, -0.3), side < 0 ? N.cyan : N.orange);
    for (let k = 0; k < 6; k++) {
      const y = 1.8 + k * ((top - 2) / 6);
      const u = -k / 7;
      for (const face of [-1, 1]) chase.quad(at(b, side * x - 0.5, y, face * 1.24), at(b, side * x + 0.5, y, face * 1.24), at(b, side * x + 0.5, y + 0.7, face * 1.24), at(b, side * x - 0.5, y + 0.7, face * 1.24), N.white, [u, 0, u, 1]);
    }
  }
  lit.box(b, -x - 1.1, x + 1.1, top, top + 2.2, -1.2, 1.2, C.steel);
  neon.quad(at(b, -x + 1.2, top - 0.04, -0.3), at(b, x - 1.2, top - 0.04, -0.3), at(b, x - 1.2, top - 0.04, 0.3), at(b, -x + 1.2, top - 0.04, 0.3), N.white);
  for (const face of [-1, 1]) {
    const sign: Basis = { o: at(b, 0, top + 1.1, face * 1.24), x: face < 0 ? b.x : mul(b.x, -1), y: b.y, z: b.z };
    glyphs(neon, sign, 5, 1.5, toward < 0 ? N.cyan : N.orange, rng);
  }
}
