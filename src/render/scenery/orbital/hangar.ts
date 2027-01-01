/** The hangar bay at the start line, the start gantry, the airlock bulkhead and the parked shuttles. */
import { at, moved, shade, type Basis, type RGB, type V } from './geo';
import { C, N, basisOf, clearance, deckBasis, glyphs, DECK_DROP, type Kit, type Place } from './kit';
import type { Deck } from './deck';
import type { GateRuntime } from '@/core/track';

/** Every corner of a box must keep this far from the roads, or the box is left out. */
function boxIfClear(kit: Kit, b: Basis, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, margin: number, top?: RGB): boolean {
  for (const x of [x0, (x0 + x1) / 2, x1]) for (const z of [z0, (z0 + z1) / 2, z1]) if (clearance(kit, at(b, x, Math.max(y0, 0.5), z), 30, 6) < margin) return false;
  kit.lit.box(b, x0, x1, y0, y1, z0, z1, color, top);
  return true;
}

/** A small parked shuttle standing on the deck; the basis' z axis is its nose. About 10 m long. */
export function shuttle(kit: Kit, b: Basis, stripe: RGB): void {
  const { lit, neon } = kit;
  lit.box(b, -1.9, 1.9, 1.0, 3.1, -4.6, 3.2, C.white);
  lit.box(b, -1.4, 1.4, 1.2, 2.6, 3.2, 5.2, C.steel);
  lit.box(b, -1.95, 1.95, 1.7, 2.1, -4.4, 3.0, stripe);
  lit.box(b, -5.2, -1.9, 1.3, 1.6, -4.2, 0.2, C.steel);
  lit.box(b, 1.9, 5.2, 1.3, 1.6, -4.2, 0.2, C.steel);
  lit.box(b, -0.2, 0.2, 3.1, 5.0, -4.4, -2.2, stripe);
  for (const x of [-3.4, 3.4]) {
    lit.box(b, x - 0.75, x + 0.75, 0.9, 2.2, -5.2, -2.4, C.dark);
    neon.quad(at(b, x - 0.55, 1.05, -5.25), at(b, x + 0.55, 1.05, -5.25), at(b, x + 0.55, 2.05, -5.25), at(b, x - 0.55, 2.05, -5.25), N.orange);
  }
  neon.quad(at(b, -1.2, 2.65, 3.25), at(b, 1.2, 2.65, 3.25), at(b, 1.0, 2.0, 5.22), at(b, -1.0, 2.0, 5.22), N.cyan);
  for (const [x, z] of [[-1.5, 2.4], [1.5, 2.4], [-1.5, -3.6], [1.5, -3.6]] as const) lit.box(b, x - 0.15, x + 0.15, 0, 1.0, z - 0.15, z + 0.15, C.dark);
  // pad markings on the deck under the ship
  const y = 0.07;
  for (const [x0, x1, z0, z1] of [[-6, 6, -6.6, -6.2], [-6, 6, 6.2, 6.6], [-6, -5.6, -6.6, 6.6], [5.6, 6, -6.6, 6.6]] as const) {
    neon.quad(at(b, x0, y, z0), at(b, x1, y, z0), at(b, x1, y, z1), at(b, x0, y, z1), N.dim);
  }
}

export interface HangarParams {
  length: number;
  width: number;
  height: number;
  /** Distance ahead of the place at which the airlock bulkhead closes the bay (default: the far end). */
  endAt?: number;
}

/**
 * The hangar: ribs carrying a roof that is open along the middle, walls with a window band, a big
 * door open to space on the left and shuttles parked along both walls. Anything that would come
 * near a road (the lap enters the bay through its back corner) is simply left out.
 */
export function hangarBay(kit: Kit, place: Place, params: HangarParams, deck: Deck): void {
  const { lit, neon, chase, field, rng: base } = kit;
  const rng = base.fork();
  const b = deckBasis(kit, place);
  const W = params.width / 2;
  const H = params.height + DECK_DROP;
  const z0 = -params.length / 2;
  const z1 = Math.min(params.length / 2, params.endAt ?? params.length / 2);
  deck.addRect(b, -W, W, z0, z1);
  kit.reserved.push({ c: at(b, 0, 0, (z0 + z1) / 2), r: Math.hypot(W, (z1 - z0) / 2) + 4 });

  const bays = Math.max(3, Math.round((z1 - z0) / 15));
  const bay = (z1 - z0) / bays;
  const door0 = Math.floor(bays * 0.3);
  const door1 = door0 + Math.max(2, Math.round(bays * 0.34));
  for (let i = 0; i <= bays; i++) {
    const z = z0 + i * bay;
    // rib: two columns, angled braces and the roof beam
    for (const side of [-1, 1]) {
      const x = side * W;
      if (boxIfClear(kit, b, x - 0.9, x + 0.9, 0, H, z - 0.8, z + 0.8, C.steel, 3)) {
        lit.beam(at(b, x - side * 0.6, H - 5.5, z), at(b, x - side * 6, H - 0.4, z), 0.8, C.mid, b.z);
        neon.quad(at(b, x - side * 0.93, 1.2, z - 0.25), at(b, x - side * 0.93, 1.2, z + 0.25), at(b, x - side * 0.93, H - 6, z + 0.25), at(b, x - side * 0.93, H - 6, z - 0.25), side < 0 ? N.cyan : N.orange);
      }
    }
    lit.box(b, -W, W, H - 0.2, H + 1.0, z - 0.6, z + 0.6, C.white);
    neon.quad(at(b, -W + 6, H - 0.24, z - 0.18), at(b, W - 6, H - 0.24, z - 0.18), at(b, W - 6, H - 0.24, z + 0.18), at(b, -W + 6, H - 0.24, z + 0.18), N.white);
    if (i === bays) break;

    const za = z + 0.8;
    const zb = z + bay - 0.8;
    const isDoor = i >= door0 && i < door1;
    for (const side of [-1, 1]) {
      const x = side * W;
      if (side < 0 && isDoor) continue;
      // wall: a solid lower band, a window strip open to space, and a white upper band
      const lowOk = boxIfClear(kit, b, x - 0.35, x + 0.35, 0, 6.2, za, zb, i % 2 === 0 ? C.mid : C.dark, 4, C.steel);
      if (lowOk) {
        boxIfClear(kit, b, x - 0.35, x + 0.35, 10.4, H, za, zb, C.white, 4);
        lit.box(b, x - 0.2, x + 0.2, 6.2, 10.4, (za + zb) / 2 - 0.25, (za + zb) / 2 + 0.25, C.steel);
        const xi = x - side * 0.38;
        neon.quad(at(b, xi, 5.2, za + 0.6), at(b, xi, 5.2, zb - 0.6), at(b, xi, 5.55, zb - 0.6), at(b, xi, 5.55, za + 0.6), side < 0 ? N.cyan : N.orange);
        // bay number in made-up glyphs
        if (i % 2 === 1) glyphs(neon, { o: at(b, xi, 12.6, (za + zb) / 2), x: side < 0 ? b.z : [-b.z[0], -b.z[1], -b.z[2]], y: b.y, z: b.x }, 3, 1.8, N.dim, rng);
      }
      // roof: plated along the sides, open in the middle so the stars and the ring show
      const r0 = side * 9.5;
      lit.box(b, Math.min(x, r0), Math.max(x, r0), H - 0.1, H + 0.3, z + 0.6, z + bay - 0.6, C.dark, C.steel);
      const lamps = 5;
      for (let k = 0; k < lamps; k++) {
        const zl = z + 0.8 + (k / lamps) * (bay - 1.6);
        const u = (zl - z0) / 42;
        chase.quad(at(b, r0 + side * 0.25, H - 0.14, zl), at(b, r0 + side * 1.05, H - 0.14, zl), at(b, r0 + side * 1.05, H - 0.14, zl + 1.1), at(b, r0 + side * 0.25, H - 0.14, zl + 1.1), N.white, [-u, 0, -u, 1]);
      }
    }
  }

  // the big door: a heavy frame with warning stripes and a shimmering field across the opening
  const dz0 = z0 + door0 * bay;
  const dz1 = z0 + door1 * bay;
  lit.box(b, -W - 0.8, -W + 0.8, H - 3.2, H, dz0, dz1, C.white);
  const stripes = Math.round((dz1 - dz0) / 3);
  for (let k = 0; k < stripes; k += 2) {
    const zs = dz0 + (k / stripes) * (dz1 - dz0);
    neon.quad(at(b, -W + 0.84, H - 3.1, zs), at(b, -W + 0.84, H - 3.1, zs + (dz1 - dz0) / stripes), at(b, -W + 0.84, H - 2.2, zs + (dz1 - dz0) / stripes), at(b, -W + 0.84, H - 2.2, zs), N.orange);
  }
  field.quad(at(b, -W, 0.1, dz0 + 0.9), at(b, -W, 0.1, dz1 - 0.9), at(b, -W, H - 3.2, dz1 - 0.9), at(b, -W, H - 3.2, dz0 + 0.9), shade(N.cyan, 0.16), [0, 0, 6, 2]);
  neon.quad(at(b, -W, 0.08, dz0 + 0.9), at(b, -W, 0.08, dz1 - 0.9), at(b, -W + 0.6, 0.08, dz1 - 0.9), at(b, -W + 0.6, 0.08, dz0 + 0.9), N.cyan);

  // back wall, wherever the road does not come in
  for (let x = -W; x < W - 0.1; x += W / 2) {
    if (boxIfClear(kit, b, x + 0.2, x + W / 2 - 0.2, 0, 6.2, z0 - 0.35, z0 + 0.35, C.dark, 5, C.steel)) lit.box(b, x + 0.2, x + W / 2 - 0.2, 10.4, H, z0 - 0.35, z0 + 0.35, C.white);
  }

  // shuttles along both walls, nose to the road
  const stripesPaint = [C.orange, C.teal, C.mid];
  for (let i = 0; i < bays; i++) {
    const z = z0 + (i + 0.5) * bay;
    for (const side of [-1, 1]) {
      if (!rng.chance(side < 0 && i >= door0 && i < door1 ? 0.35 : 0.5 + 0.3 * kit.density)) continue;
      const x = side * (W - 7.5);
      if (clearance(kit, at(b, x - side * 6.5, 1, z), 8, 4) < 2.2 || clearance(kit, at(b, x, 1, z - 6), 8, 4) < 2.2 || clearance(kit, at(b, x, 1, z + 6), 8, 4) < 2.2) continue;
      const turn = rng.range(-0.25, 0.25);
      const nose: V = [-side * Math.cos(turn), 0, Math.sin(turn)];
      const zAxis: V = [b.x[0] * nose[0] + b.z[0] * nose[2], b.x[1] * nose[0] + b.z[1] * nose[2], b.x[2] * nose[0] + b.z[2] * nose[2]];
      const xAxis: V = [zAxis[1] * b.y[2] - zAxis[2] * b.y[1], zAxis[2] * b.y[0] - zAxis[0] * b.y[2], zAxis[0] * b.y[1] - zAxis[1] * b.y[0]];
      shuttle(kit, { o: at(b, x, 0, z), x: xAxis, y: b.y, z: zAxis }, rng.pick(stripesPaint));
    }
  }
}

/** The gantry over the start line: two legs, a beam with a row of lamps and a sign in made-up glyphs. */
export function startGantry(kit: Kit, place: Place, halfWidth: number): void {
  const { lit, neon, chase, rng: base } = kit;
  const rng = base.fork();
  const b = deckBasis(kit, place);
  const x = halfWidth + 2.4;
  const top = 9.2 + DECK_DROP;
  for (const side of [-1, 1]) {
    lit.box(b, side * x - 0.7, side * x + 0.7, 0, top + 1.4, -0.7, 0.7, C.white);
    lit.box(b, side * x - 1.1, side * x + 1.1, 0, 1.6, -1.1, 1.1, C.orange);
    neon.quad(at(b, side * (x - 0.73), 2, -0.2), at(b, side * (x - 0.73), 2, 0.2), at(b, side * (x - 0.73), top, 0.2), at(b, side * (x - 0.73), top, -0.2), side < 0 ? N.cyan : N.orange);
  }
  lit.box(b, -x, x, top, top + 1.4, -0.8, 0.8, C.steel);
  lit.box(b, -6.5, 6.5, top + 1.4, top + 4.4, -0.3, 0.3, C.shadow);
  for (const face of [-1, 1]) {
    const sign: Basis = { o: at(b, 0, top + 2.9, face * 0.34), x: face < 0 ? b.x : [-b.x[0], -b.x[1], -b.x[2]], y: b.y, z: b.z };
    glyphs(neon, sign, 6, 2.1, face < 0 ? N.cyan : N.orange, rng);
    neon.quad(at(b, -6.5, top + 1.45, face * 0.32), at(b, 6.5, top + 1.45, face * 0.32), at(b, 6.5, top + 1.7, face * 0.32), at(b, -6.5, top + 1.7, face * 0.32), N.white);
  }
  const lamps = 10;
  for (let k = 0; k < lamps; k++) {
    const xl = -x + 1.5 + (k / (lamps - 1)) * (2 * x - 3) - 0.5;
    const u = Math.abs(k - (lamps - 1) / 2) / lamps;
    chase.quad(at(b, xl, top - 0.05, -0.5), at(b, xl + 1, top - 0.05, -0.5), at(b, xl + 1, top - 0.05, 0.5), at(b, xl, top - 0.05, 0.5), N.warm, [u, 0, u, 1]);
  }
}

/**
 * The airlock: a bulkhead across the bay with a heavy frame round the road tunnel and a lamp over
 * each lane that shows which door is open. `span` is how far the bulkhead reaches either side.
 */
export function airlockFrame(kit: Kit, place: Place, halfWidth: number, span: number, height: number, gate: GateRuntime | undefined): void {
  const { lit, neon } = kit;
  const b = basisOf(place);
  const inner = halfWidth + 0.62;
  const outer = halfWidth + 3.4;
  const HALF = 10.6;
  const base = -DECK_DROP;
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -outer : inner;
    const x1 = side < 0 ? -inner : outer;
    lit.box(b, x0, x1, base, 8.8, -HALF, HALF, C.white);
    if (span > outer + 1) lit.box(b, side < 0 ? -span : outer, side < 0 ? -outer : span, base, height, -1.2, 1.2, C.mid);
    for (const end of [-1, 1]) {
      const z = end * (HALF + 0.04);
      // warning blocks up the mouth, and the glowing outline of the opening
      for (let k = 0; k < 4; k++) neon.quad(at(b, side * (inner + 1.3), 0.4 + k * 2, z), at(b, side * (outer - 0.3), 0.4 + k * 2, z), at(b, side * (outer - 0.3), 1.4 + k * 2, z), at(b, side * (inner + 1.3), 1.4 + k * 2, z), N.orange);
      neon.quad(at(b, side * (inner + 0.15), 0, z), at(b, side * (inner + 0.6), 0, z), at(b, side * (inner + 0.6), 7.5, z), at(b, side * (inner + 0.15), 7.5, z), side < 0 ? N.cyan : N.orange);
    }
  }
  lit.box(b, -outer, outer, 7.1, 8.8, -HALF, HALF, C.white);
  lit.box(b, -outer - 0.6, outer + 0.6, 8.8, 9.6, -HALF - 0.6, HALF + 0.6, C.steel);
  if (height > 10) lit.box(b, -outer, outer, 9.6, height, -1.2, 1.2, C.mid);
  for (const end of [-1, 1]) {
    const z = end * (HALF + 0.04);
    neon.quad(at(b, -inner - 0.6, 7.15, z), at(b, inner + 0.6, 7.15, z), at(b, inner + 0.6, 7.6, z), at(b, -inner - 0.6, 7.6, z), N.white);
  }
  if (gate) {
    for (const side of [-1, 1] as const) {
      // the lamp over the left lane is "open" while the gate blocks the right half, and vice versa
      kit.signals.push({ gates: [gate], blockedSide: side < 0 ? 1 : -1, basis: moved(b, side * halfWidth * 0.5, 8.0, -HALF - 0.1), size: [halfWidth * 0.62, 0.9, 0.3] });
    }
  }
}
