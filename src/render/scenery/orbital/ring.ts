/**
 * THE RING. The road runs round the inside of the habitat ring, so the body is built in the
 * ring's own coordinates (angle round the axis, distance along the axis, radius), and those are
 * derived from the road frames at the ring's entry: "up" there points at the axis.
 */
import { makeFrame, type TrackRuntime } from '@/core/track';
import { Rng } from '@/core/rng';
import { add, at, cross, dot, mad, mul, norm, shade, sub, vec, type Basis, type RGB, type V } from './geo';
import { C, N, basisOf, clearance, glyphs, halo, placeAt, standAt, windows, withFx, DECK_DROP, type Kit } from './kit';
import { beacon, greenhouse, habitatDrum, hatch, robot, tank } from './parts';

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
  const ARC = (Math.PI * 2 * R) / SEG;
  // where the boost pads lie inside the ring, the light strips run faster
  const fastSegs = new Set<number>();
  for (const f of kit.track.features) {
    if (f.type !== 'boostPad' || f.ribbon !== 0 || f.s < ring.sIn || f.s > ring.sOut) continue;
    const at0 = Math.round(((f.s - ring.sIn) / (ring.sOut - ring.sIn)) * SEG);
    for (let k = -5; k <= 3; k++) fastSegs.add((((at0 + k) % SEG) + SEG) % SEG);
  }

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
      // two bands of windows on the inner face of the wall (a street of lit rooms curving up and
      // over), one band on the outer face; kept under the bloom threshold so the wall is no lamp
      const pane = shade(N.warm, 0.62);
      windows(kit, P(seg + 0.06, x - side * 0.07, R - 1.5), P(seg + 0.94, x - side * 0.07, R - 1.5), P(seg + 0.94, x - side * 0.07, R - 2.9), P(seg + 0.06, x - side * 0.07, R - 2.9), pane, 1.25, 1.4, seg * 0.13 + side);
      if (quality !== 'low') windows(kit, P(seg + 0.06, x - side * 0.07, R - 3.5), P(seg + 0.94, x - side * 0.07, R - 3.5), P(seg + 0.94, x - side * 0.07, R - 4.9), P(seg + 0.06, x - side * 0.07, R - 4.9), pane, 1.25, 1.4, seg * 0.29 + side * 3);
      if (seg % 2 === 0) windows(kit, P(seg + 0.1, x + side * 0.07, R - 0.5), P(seg + 0.9, x + side * 0.07, R - 0.5), P(seg + 0.9, x + side * 0.07, R - 3.5), P(seg + 0.1, x + side * 0.07, R - 3.5), pane, 2.2, 3, seg * 0.41 + side * 5);
      // lines of light round the floor; the road covers them wherever it passes over
      // they pulse the way the lap runs, and quicker where a boost pad lies
      const xl = side * (W - 1.6);
      const quick = fastSegs.has(seg) ? 1.2 : 0.5;
      withFx(neon, [6, 12, quick, 0.4], () => {
        neon.quad(P(seg, xl, LINE), P(seg + 1, xl, LINE), P(seg + 1, xl - side * 0.45, LINE), P(seg, xl - side * 0.45, LINE), glowAt(x), [seg * ARC, 0, (seg + 1) * ARC, 1]);
        // a second strip up on the wall under the windows
        neon.quad(P(seg, x - side * 0.08, R - 0.75), P(seg + 1, x - side * 0.08, R - 0.75), P(seg + 1, x - side * 0.08, R - 1.05), P(seg, x - side * 0.08, R - 1.05), glowAt(x), [seg * ARC, 0, (seg + 1) * ARC, 1]);
      });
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

  // ---- the underside near the deck: what a driver sees coming up to the ring and leaving it ----
  // Stepped plates, light slots, portholes, the ring's number and a run of lamps that leads up
  // into each notch. Built in the skin's own frame at each segment: x along the axis, y outward.
  const signRng = new Rng(kit.track.def.scenery.seed + 7717);
  const skinAt = (seg: number, x: number, lift = 0): Basis => {
    const a = ((seg + 0.5) / SEG) * Math.PI * 2;
    const out: V = add(mul(down, Math.cos(a)), mul(fwd, Math.sin(a)));
    return { o: P(seg + 0.5, x, SKIN + lift), x: axis, y: out, z: add(mul(down, -Math.sin(a)), mul(fwd, Math.cos(a))) };
  };
  const REACH = 19;
  for (let n = -REACH; n < REACH; n++) {
    const seg = ((n % SEG) + SEG) % SEG;
    for (let k = 1; k < bounds.length - 2; k++) {
      const x0 = bounds[k]!;
      const x1 = bounds[k + 1]!;
      const xc = (x0 + x1) / 2;
      if (x1 - x0 < 5 || cut(seg, xc, 2)) continue;
      const b = skinAt(seg, xc);
      const half = (x1 - x0) / 2;
      const m = ((n % 3) + 3) % 3;
      if (m === 0) {
        // a slot of light let into the plating
        withFx(neon, [6, 9, 0.25, 0.45], () => neon.quad(at(b, -half + 1.2, 0.05, -0.28), at(b, half - 1.2, 0.05, -0.28), at(b, half - 1.2, 0.05, 0.28), at(b, -half + 1.2, 0.05, 0.28), shade(glowAt(xc), 0.62), [0, 0, x1 - x0, 1]));
        if (quality === 'high') lit.rbox(b, -half + 0.7, half - 0.7, 0, 0.32, -0.75, 0.75, 0.16, C.dark);
      } else if (m === 1 && quality === 'high') {
        // a raised plate with bevelled edges, one step proud of the skin
        lit.rbox(b, -half + 0.6, half - 0.6, 0, 0.55, -ARC * 0.42, ARC * 0.42, 0.3, (n + k) % 2 === 0 ? C.steel : C.white, C.mid);
        lit.rbox(b, -half * 0.45, half * 0.45, 0.55, 0.95, -ARC * 0.24, ARC * 0.24, 0.2, C.orange, C.dark);
      } else if (m === 2 && quality === 'high') {
        // portholes: a dark collar round a warm pane
        const count = Math.max(1, Math.floor((x1 - x0) / 4.5));
        for (let i = 0; i < count; i++) {
          const px = -half + ((i + 0.5) / count) * (x1 - x0);
          lit.torus(standAt(b, px, 0.05, 0), 0.82, 0.2, 10, 4, C.dark);
          neon.disc(at(b, px, 0.09, 0), b.y, 0.7, 10, shade(N.warm, i % 3 === 1 ? 0.3 : 0.72));
        }
      }
    }
  }
  // lamps beside each notch, running up into the ring (in) and down out of it (out)
  for (const [lane, from, dir] of [[ring.xIn, -REACH, 1], [ring.xOut, 0, 1]] as const) {
    for (let n = from; n < from + REACH; n += quality === 'low' ? 2 : 1) {
      const seg = ((n % SEG) + SEG) % SEG;
      for (const side of [-1, 1]) {
        const x = lane + side * (notchHalf + 1.3);
        if (Math.abs(x) > W - 2.2 || cut(seg, x, 2)) continue;
        const b = skinAt(seg, x, 0.07);
        const u = (-dir * n) / 6;
        chase.quad(at(b, -0.55, 0, -0.9), at(b, 0.55, 0, -0.9), at(b, 0.55, 0, 0.9), at(b, -0.55, 0, 0.9), glowAt(x), [u, 0, u, 1]);
      }
    }
  }
  // the ring's number, painted large where the approach and the way out look up at the skin
  for (const [lane, n] of [[ring.xIn, -11], [ring.xOut, 10]] as const) {
    for (const side of [-1, 1]) {
      const edge = lane + side * (notchHalf + 2.6);
      const room = side < 0 ? edge + W - 1.6 : W - 1.6 - edge;
      if (room < 9) continue;
      const size = Math.min(6.5, room * 0.42);
      const seg = ((n % SEG) + SEG) % SEG;
      const b = skinAt(seg, edge + side * room * 0.5, 0.09);
      glyphs(lit, { o: b.o, x: mul(b.x, n < 0 ? 1 : -1), y: mul(b.z, n < 0 ? 1 : -1), z: b.y }, 3, size, C.orange, signRng);
      withFx(neon, [6, 6, 0.2, 0.5], () => neon.quad(at(b, -size * 1.5, 0, -size * 0.74), at(b, size * 1.5, 0, -size * 0.74), at(b, size * 1.5, 0, -size * 0.66), at(b, -size * 1.5, 0, -size * 0.66), shade(N.white, 0.6), [0, 0, size * 3, 1]));
    }
  }
}

/**
 * The street inside the ring: blocks with lit windows, domed gardens, plazas, drums and tanks on
 * the floor either side of the road, and lamp posts along it. Each stands along the ring's own
 * "up" (towards the axis), so the far side of the street hangs overhead with its lights on.
 */
export function ringFloorDressing(kit: Kit, ring: RingShape): void {
  const { lit, neon, track, rng: base } = kit;
  const rng = base.fork();
  const { centre, axis, down, fwd, radius: R } = ring;
  const W = ring.width / 2;
  const low = kit.quality === 'low';
  const FLOOR = R + 0.25;
  /** A basis on the floor at an angle round the ring and a place along its axis: y points at the axis. */
  const floorAt = (angle: number, x: number): Basis => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const out: V = [down[0] * c + fwd[0] * s, down[1] * c + fwd[1] * s, down[2] * c + fwd[2] * s];
    const tan: V = [-down[0] * s + fwd[0] * c, -down[1] * s + fwd[1] * c, -down[2] * s + fwd[2] * c];
    return { o: add(add(centre, mul(axis, x)), mul(out, FLOOR)), x: axis, y: mul(out, -1), z: tan };
  };
  const fits = (b: Basis, hx: number, hz: number, tall: number): boolean => {
    for (const x of [-hx, 0, hx]) for (const z of [-hz, 0, hz]) if (clearance(kit, at(b, x, 1.5, z), Math.max(12, tall + 8), 4) < 2.6) return false;
    return true;
  };
  // lamp posts close to the road, on alternate sides
  const step = 15 / (0.55 + 0.45 * kit.density);
  let n = 0;
  for (let s = ring.sIn + 24; s < ring.sOut - 24; s += step, n++) {
    const side = n % 2 === 0 ? -1 : 1;
    const f = track.frameAt(0, s, makeFrame());
    const post = basisOf(placeAt(track, 0, s), side * (f.halfWidth + 2.2), -0.25);
    if (Math.abs(dot(sub(post.o, centre), axis)) > W - 2.2 || clearance(kit, at(post, 0, 1, 0)) < 1.2) continue;
    lit.lathe(post, [[0.4, 0], [0.42, 0.2], [0.14, 0.5], [0.1, 4.8]], 5, C.steel, { foot: 0.7 });
    lit.tube([at(post, 0, 4.8, 0), at(post, -side * 0.5, 5.5, 0), at(post, -side * 1.3, 5.6, 0)], 0.08, 4, C.steel);
    const lamp = at(post, -side * 1.3, 5.45, 0);
    neon.ball({ o: lamp, x: post.x, y: post.y, z: post.z }, 0.32, 6, side < 0 ? N.cyan : N.orange, 0.2, 1);
    halo(kit, lamp, 2.6, side < 0 ? N.cyan : N.orange);
  }
  // the street: walk the floor in plots and build on every plot the road leaves free
  const plots = low ? 22 : kit.quality === 'medium' ? 28 : 58;
  const lanes = [-W + 6.5, -W + 15, -5, 5, W - 15, W - 6.5];
  let seed = 0;
  for (let k = 0; k < plots; k++) {
    const angle = ((k + 0.5) / plots) * Math.PI * 2;
    // leave the bottom of the ring to the two lanes and their portals
    if (Math.cos(angle) > 0.78) continue;
    for (const lane of lanes) {
      seed++;
      if (rng.chance(low ? 0.42 : 0.22)) continue;
      const b = floorAt(angle + rng.range(-0.02, 0.02), lane + rng.range(-1.2, 1.2));
      const roll = rng.next();
      const near = clearance(kit, at(b, 0, 1.5, 0), 14, 4);
      if (near < 4) continue;
      // close to the road only low things: nothing may hide the road as it curves up ahead
      const lowOnly = near < 9;
      if (roll < 0.34) {
        // a block of rooms: rounded, two or three floors, windows on all four sides
        const hx = rng.range(2, 3.2);
        const hz = rng.range(2.4, 4);
        const floors = lowOnly ? 1 : 1 + rng.int(3);
        const tall = 1 + floors * 2.3;
        if (!fits(b, hx + 0.5, hz + 0.5, tall)) continue;
        const paint = rng.pick([C.white, C.steel, C.steel, C.mid]);
        if (low) lit.box(b, -hx, hx, 0, tall, -hz, hz, paint, C.mid);
        else lit.rbox(b, -hx, hx, 0, tall, -hz, hz, 0.5, paint, C.mid);
        lit.box(b, -hx - 0.12, hx + 0.12, 0.5, 0.85, -hz - 0.12, hz + 0.12, rng.pick([C.orange, C.teal]));
        for (let fl = 0; fl < floors; fl++) {
          const y0 = 1.25 + fl * 2.3;
          const y1 = y0 + 1.3;
          const e = 0.05;
          windows(kit, at(b, -hx + 0.5, y0, -hz - e), at(b, hx - 0.5, y0, -hz - e), at(b, hx - 0.5, y1, -hz - e), at(b, -hx + 0.5, y1, -hz - e), N.warm, 1.1, 1.3, seed + fl);
          windows(kit, at(b, -hx + 0.5, y0, hz + e), at(b, hx - 0.5, y0, hz + e), at(b, hx - 0.5, y1, hz + e), at(b, -hx + 0.5, y1, hz + e), N.warm, 1.1, 1.3, seed + fl + 0.5);
          windows(kit, at(b, -hx - e, y0, -hz + 0.5), at(b, -hx - e, y0, hz - 0.5), at(b, -hx - e, y1, hz - 0.5), at(b, -hx - e, y1, -hz + 0.5), N.warm, 1.1, 1.3, seed + fl + 0.25);
          windows(kit, at(b, hx + e, y0, -hz + 0.5), at(b, hx + e, y0, hz - 0.5), at(b, hx + e, y1, hz - 0.5), at(b, hx + e, y1, -hz + 0.5), N.warm, 1.1, 1.3, seed + fl + 0.75);
        }
        // a lit roof edge, so the block reads from across the ring
        neon.box(standAt(b, 0, tall + 0.02, 0), -hx * 0.6, hx * 0.6, 0, 0.12, -hz * 0.6, hz * 0.6, shade(rng.chance(0.5) ? N.cyan : N.orange, 0.55));
        if (!low && rng.chance(0.4)) hatch(kit, standAt(b, 0, tall, 0), 0.7);
      } else if (roll < 0.56) {
        const r = lowOnly ? rng.range(2, 2.6) : rng.range(2.6, 4);
        if (!fits(b, r + 0.6, r + 0.6, r)) continue;
        greenhouse(kit, b, r, rng);
      } else if (roll < 0.72) {
        // a plaza: a paved disc with a ring of light, a pool and a crew robot or two
        const r = rng.range(3, 4.4);
        if (!fits(b, r, r, 2)) continue;
        lit.lathe(b, [[r, 0], [r, 0.18], [r * 0.93, 0.25], [0.02, 0.25]], low ? 10 : 16, C.deckC, { foot: 0.8, tones: [C.mid, C.mid, C.deckC, C.deckB] });
        withFx(neon, [6, 4, 0.25, 0.5], () => neon.torus(standAt(b, 0, 0.26, 0), r * 0.82, 0.09, low ? 10 : 18, 3, N.cyan));
        neon.disc(at(b, 0, 0.3, 0), b.y, r * 0.36, 10, shade(N.blue, 0.8));
        lit.torus(standAt(b, 0, 0.3, 0), r * 0.38, 0.14, 10, 4, C.white);
        halo(kit, at(b, 0, 0.6, 0), r * 1.3, N.cyan);
        if (!low) {
          robot(kit, standAt(b, r * 0.6, 0.25, 0.4), C.teal, seed * 0.17);
          if (rng.chance(0.5)) robot(kit, { o: at(b, -r * 0.55, 0.25, -0.6), x: mul(b.x, -1), y: b.y, z: mul(b.z, -1) }, C.orange, seed * 0.31);
        }
      } else if (roll < 0.86 && !lowOnly) {
        const r = rng.range(2.6, 3.6);
        const tall = rng.range(5, 8.5);
        if (!fits(b, r + 0.5, r + 0.5, tall)) continue;
        habitatDrum(kit, b, r, tall, seed);
      } else {
        const r = rng.range(1, 1.5);
        if (!fits(b, r + 2, r + 0.5, 4)) continue;
        tank(kit, standAt(b, -r * 1.15, 0, 0), r, rng.range(2.6, 4), rng.pick([C.orange, C.teal]));
        tank(kit, standAt(b, r * 1.15, 0, 0), r, rng.range(2.2, 3.4), C.mid);
      }
    }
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
  const fine = kit.quality === 'high';
  for (const side of [-1, 1]) {
    // a bevelled pylon on a collared base, with a band halfway up and a beacon on its shoulder
    if (fine) {
      lit.rbox(b, side * x - 1.1, side * x + 1.1, -DECK_DROP, top + 2.2, -1.2, 1.2, 0.4, C.white, C.steel);
      lit.rbox(b, side * x - 1.6, side * x + 1.6, -DECK_DROP, 1.2, -1.7, 1.7, 0.45, C.orange, C.dark);
      lit.rbox(b, side * x - 1.3, side * x + 1.3, top * 0.55, top * 0.55 + 0.6, -1.4, 1.4, 0.2, C.dark);
      lit.rbox(b, side * (x + 1.1) - 0.5, side * (x + 1.1) + 0.5, top + 0.6, top + 1.1, -0.9, 0.9, 0.2, C.mid);
      beacon(kit, standAt(b, side * (x + 1.25), top + 1.1, 0), toward < 0 ? N.cyan : N.orange, side * 0.25, 4);
    } else {
      lit.box(b, side * x - 1.1, side * x + 1.1, -DECK_DROP, top + 2.2, -1.2, 1.2, C.white);
      lit.box(b, side * x - 1.5, side * x + 1.5, -DECK_DROP, 1.2, -1.6, 1.6, C.orange);
    }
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
