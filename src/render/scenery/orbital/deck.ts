/**
 * The station's deck: plated platforms around the flat parts of the lap, with a glowing rim where
 * they stop. The deck is a grid laid in the plane the start straight lies in (taken from the road
 * frame there, not from world up) and sits a little below the road so banked turns clear it.
 */
import { at, mad, shade, sub, dot, type Basis, type V } from './geo';
import { C, N, deckHeight, onDeck, type Kit } from './kit';
import { roadClearance } from '../common/placement';

const CELL = 5.5;
const SKIRT = 3.2;
const SPAN = 512;

export class Deck {
  readonly basis: Basis;
  /** How far the deck reaches beyond the road edge at each main sample, metres (0 = no deck). */
  readonly reach: Float32Array;
  private readonly rects: Array<{ b: Basis; x0: number; x1: number; z0: number; z1: number }> = [];
  private readonly holes: Array<{ c: V; r: number }> = [];
  private readonly cells = new Set<number>();

  constructor(private readonly kit: Kit, grid: Basis) {
    this.basis = { o: onDeck(kit, grid.o), x: grid.x, y: kit.deckN, z: grid.z };
    this.reach = new Float32Array(kit.track.main.n).fill(22);
  }

  /**
   * Sets the reach for a stretch of the main ribbon (wraps). Over `taper` metres before and after
   * the stretch the reach eases towards the new value, so a deck narrows to a nose instead of
   * ending in a blunt semicircle.
   */
  setReach(s0: number, s1: number, value: number, taper = 0): void {
    const { main } = this.kit.track;
    const wrap = (k: number): number => ((k % main.n) + main.n) % main.n;
    const a = Math.floor(s0 / main.step);
    const count = Math.ceil(((((s1 - s0) % main.length) + main.length) % main.length) / main.step);
    for (let k = 0; k <= count; k++) this.reach[wrap(a + k)] = value;
    const steps = Math.floor(taper / main.step);
    for (let k = 1; k <= steps; k++) {
      const eased = value + (22 - value) * (k / (steps + 1));
      for (const i of [wrap(a - k), wrap(a + count + k)]) this.reach[i] = Math.min(this.reach[i]!, Math.max(value, eased));
    }
  }

  /** Always plate this rectangle (given in another basis, e.g. the hangar's). */
  addRect(b: Basis, x0: number, x1: number, z0: number, z1: number): void {
    this.rects.push({ b, x0, x1, z0, z1 });
  }

  /** Never plate within `r` of this point. */
  addHole(c: V, r: number): void {
    this.holes.push({ c: onDeck(this.kit, c), r });
  }

  private key(i: number, j: number): number {
    return (i + SPAN) * SPAN * 2 + (j + SPAN);
  }

  private cellOf(p: V): [number, number] {
    const d = sub(p, this.basis.o);
    return [Math.floor(dot(d, this.basis.x) / CELL), Math.floor(dot(d, this.basis.z) / CELL)];
  }

  /** True when the deck exists under this point (after build()). */
  has(p: V): boolean {
    const [i, j] = this.cellOf(p);
    return this.cells.has(this.key(i, j));
  }

  private corner(i: number, j: number, drop = 0): V {
    return at(this.basis, i * CELL, -drop, j * CELL);
  }

  build(): void {
    const { kit, cells } = this;
    const { track } = kit;
    const stamp = (p: V, r: number): void => {
      const [ci, cj] = this.cellOf(p);
      const n = Math.ceil(r / CELL);
      for (let i = ci - n; i <= ci + n; i++) {
        for (let j = cj - n; j <= cj + n; j++) {
          const c = at(this.basis, (i + 0.5) * CELL, 0, (j + 0.5) * CELL);
          if (Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]) <= r) cells.add(this.key(i, j));
        }
      }
    };
    for (const rb of track.ribbons) {
      for (let k = 0; k < rb.n; k++) {
        const p: V = [rb.pos[k * 3]!, rb.pos[k * 3 + 1]!, rb.pos[k * 3 + 2]!];
        const reach = rb.index === 0 ? this.reach[k]! : 12;
        const h = deckHeight(kit, p);
        // only road that runs near the deck plane carries a deck along with it
        if (reach <= 0 || h < 0.2 || h > 6) continue;
        stamp(onDeck(kit, p), rb.halfWidth[k]! + reach);
      }
    }
    for (const r of this.rects) {
      const corners = [at(r.b, r.x0, 0, r.z0), at(r.b, r.x1, 0, r.z0), at(r.b, r.x0, 0, r.z1), at(r.b, r.x1, 0, r.z1)].map((c) => this.cellOf(c));
      const i0 = Math.min(...corners.map((c) => c[0]));
      const i1 = Math.max(...corners.map((c) => c[0]));
      const j0 = Math.min(...corners.map((c) => c[1]));
      const j1 = Math.max(...corners.map((c) => c[1]));
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const d = sub(at(this.basis, (i + 0.5) * CELL, 0, (j + 0.5) * CELL), r.b.o);
          const x = dot(d, r.b.x);
          const z = dot(d, r.b.z);
          if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) cells.add(this.key(i, j));
        }
      }
    }
    // take out holes, and anything that would lie over a road running lower than the deck
    for (const key of [...cells]) {
      const i = Math.floor(key / (SPAN * 2)) - SPAN;
      const j = (key % (SPAN * 2)) - SPAN;
      const c = at(this.basis, (i + 0.5) * CELL, 0, (j + 0.5) * CELL);
      let cut = this.holes.some((h) => Math.hypot(c[0] - h.c[0], c[1] - h.c[1], c[2] - h.c[2]) < h.r);
      if (!cut) {
        for (const p of [c, this.corner(i, j), this.corner(i + 1, j), this.corner(i, j + 1), this.corner(i + 1, j + 1)]) {
          if (roadClearance(track, p[0], p[1], p[2], 9, 0.3) < 1.6) cut = true;
        }
      }
      if (cut) cells.delete(key);
    }

    const sorted = [...cells].sort((a, b) => a - b);
    const rng = kit.rng.fork();
    for (const key of sorted) {
      const i = Math.floor(key / (SPAN * 2)) - SPAN;
      const j = (key % (SPAN * 2)) - SPAN;
      const roll = rng.next();
      const color = roll < 0.08 ? C.deckC : (i + j) % 2 === 0 ? C.deckA : C.deckB;
      kit.lit.quad(this.corner(i, j), this.corner(i, j + 1), this.corner(i + 1, j + 1), this.corner(i + 1, j), color);
      const edges: Array<[number, number, number, number, number, number]> = [
        [i - 1, j, i, j, i, j + 1],
        [i + 1, j, i + 1, j + 1, i + 1, j],
        [i, j - 1, i + 1, j, i, j],
        [i, j + 1, i, j + 1, i + 1, j + 1],
      ];
      for (const [ni, nj, ai, aj, bi, bj] of edges) {
        if (cells.has(this.key(ni, nj))) continue;
        const a = this.corner(ai, aj);
        const b = this.corner(bi, bj);
        kit.lit.quad(a, b, this.corner(bi, bj, SKIRT), this.corner(ai, aj, SKIRT), C.shadow);
        // a glowing lip just inside the edge, lifted a hair so it does not fight the plate
        const centre = at(this.basis, (i + 0.5) * CELL, 0, (j + 0.5) * CELL);
        const mid: V = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
        const inDir = sub(centre, mid);
        const k = 0.45 / (CELL / 2);
        const a1 = mad(a, kit.deckN, 0.06);
        const b1 = mad(b, kit.deckN, 0.06);
        kit.neon.quad(a1, b1, mad(b1, inDir, k), mad(a1, inDir, k), N.dim);
        kit.neon.quad(a, b, mad(b, kit.deckN, -0.35), mad(a, kit.deckN, -0.35), N.cyan);
      }
    }
  }
}

/**
 * The plinth under the road where it crosses the deck: closes the space between the road slab and
 * the plating, with a row of chase lamps along it.
 */
export function buildPlinth(kit: Kit, deck: Deck): void {
  const { track } = kit;
  for (const rb of track.ribbons) {
    const rows = rb.closed ? rb.n : rb.n - 1;
    for (let k = 0; k < rows; k += 2) {
      const k1 = k + 2;
      for (const side of [-1, 1] as const) {
        const edge = (row: number): V => {
          const i = (row % rb.n) * 3;
          const d = side * (rb.halfWidth[row % rb.n]! + (side < 0 ? rb.shoulderL[row % rb.n]! : rb.shoulderR[row % rb.n]!) + 0.52);
          return [rb.pos[i]! + rb.right[i]! * d - rb.up[i]! * 0.5, rb.pos[i + 1]! + rb.right[i + 1]! * d - rb.up[i + 1]! * 0.5, rb.pos[i + 2]! + rb.right[i + 2]! * d - rb.up[i + 2]! * 0.5];
        };
        if (!rb.closed && k1 > rb.n - 1) continue;
        const a = edge(k);
        const b = edge(k1);
        if (!deck.has(a) || !deck.has(b)) continue;
        const ha = deckHeight(kit, a);
        const hb = deckHeight(kit, b);
        if (ha < 0.3 || hb < 0.3 || ha > 7 || hb > 7) continue;
        // where two roads run together the other road's slab is already there
        const probe = mad(a, [rb.up[(k % rb.n) * 3]!, rb.up[(k % rb.n) * 3 + 1]!, rb.up[(k % rb.n) * 3 + 2]!], 0.6);
        if (roadClearance(track, probe[0], probe[1], probe[2], 3, 3) < 0.3) continue;
        kit.lit.quad(a, b, onDeck(kit, b), onDeck(kit, a), C.dark);
        if (k % 4 === 0) {
          const u = (k * rb.step) / 56;
          const lamp0 = mad(a, kit.deckN, -0.1);
          const lamp1 = mad(mad(a, sub(b, a), 0.3), kit.deckN, -0.1);
          const out = mad([0, 0, 0], [rb.right[(k % rb.n) * 3]!, rb.right[(k % rb.n) * 3 + 1]!, rb.right[(k % rb.n) * 3 + 2]!], side * 0.05);
          kit.chase.quad(mad(lamp0, out, 1), mad(lamp1, out, 1), mad(mad(lamp1, out, 1), kit.deckN, -0.4), mad(mad(lamp0, out, 1), kit.deckN, -0.4), side < 0 ? N.cyan : N.orange, [u, 0, u, 1]);
        }
      }
    }
  }
}

/**
 * The outer hull under an open-edged stretch: plating that curves away below both sides of the
 * road, built row by row from the road frames.
 */
export function buildOuterHull(kit: Kit, s0: number, s1: number): void {
  const { track, rng: base } = kit;
  const rng = base.fork();
  const rb = track.main;
  const profile: Array<[number, number]> = [
    [0.6, -0.7],
    [1.6, -1.9],
    [7, -2.5],
    [15, -4.6],
    [26, -9.5],
    [40, -19],
    [54, -33],
  ];
  const k0 = Math.round(s0 / rb.step);
  const k1 = Math.round(s1 / rb.step);
  const STEP = 3;
  const point = (row: number, side: number, j: number): V => {
    const i = ((row % rb.n) + rb.n) % rb.n;
    const curve = rb.curvature[i]!;
    // on the inside of a bend the rows would cross each other beyond the centre of the turn
    const limit = curve * side > 0.004 ? Math.max(3, 0.8 / Math.abs(curve) - rb.halfWidth[i]!) : Infinity;
    const [off, h] = profile[j]!;
    const d = side * (rb.halfWidth[i]! + Math.min(off, limit));
    return [rb.pos[i * 3]! + rb.right[i * 3]! * d + rb.up[i * 3]! * h, rb.pos[i * 3 + 1]! + rb.right[i * 3 + 1]! * d + rb.up[i * 3 + 1]! * h, rb.pos[i * 3 + 2]! + rb.right[i * 3 + 2]! * d + rb.up[i * 3 + 2]! * h];
  };
  const tones = [C.white, C.steel, C.steel, C.mid, C.white];
  for (let row = k0; row < k1; row += STEP) {
    const next = Math.min(k1, row + STEP);
    for (const side of [-1, 1]) {
      for (let j = 0; j < profile.length - 1; j++) {
        const tone = j === 0 ? C.dark : shade(rng.pick(tones), rng.chance(0.12) ? 0.7 : 1);
        kit.lit.quad(point(row, side, j), point(next, side, j), point(next, side, j + 1), point(row, side, j + 1), tone);
      }
      // a lit seam along the hull, and chase lamps further out
      const lift = (p: V, row2: number): V => mad(p, [rb.up[(row2 % rb.n) * 3]!, rb.up[(row2 % rb.n) * 3 + 1]!, rb.up[(row2 % rb.n) * 3 + 2]!], 0.08);
      const a = lift(point(row, side, 2), row);
      const b = lift(point(next, side, 2), next);
      const a2 = lift(lerpV(point(row, side, 2), point(row, side, 3), 0.06), row);
      const b2 = lift(lerpV(point(next, side, 2), point(next, side, 3), 0.06), next);
      kit.neon.quad(a, b, b2, a2, side < 0 ? N.cyan : N.orange);
      if ((row - k0) % (STEP * 2) === 0) {
        const u = (row * rb.step) / 64;
        const c = lift(lerpV(point(row, side, 3), point(row, side, 4), 0.5), row);
        const d = lift(lerpV(point(next, side, 3), point(next, side, 4), 0.5), next);
        const c2 = lift(lerpV(point(row, side, 3), point(row, side, 4), 0.62), row);
        kit.chase.quad(c, lerpV(c, d, 0.25), mad(lerpV(c, d, 0.25), sub(c2, c), 1), c2, N.white, [u, 0, u, 1]);
      }
    }
    // a pylon from the hull up to the road slab
    if ((row - k0) % (STEP * 3) === 0) {
      for (const side of [-1, 1]) {
        const top = point(row, side, 0);
        const foot = mad(point(row, side, 1), sub(point(row, side, 1), top), 0.3);
        kit.lit.beam(top, foot, 0.9, C.mid);
      }
    }
  }
}

const lerpV = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A bridge stretch with no deck: a lattice spine hangs under the road and ties it to the station.
 * Everything stays below the road surface, so it can never hide the road ahead.
 */
export function buildBridge(kit: Kit, s0: number, s1: number): void {
  const { track } = kit;
  const rb = track.main;
  const STEP = 5;
  const k0 = Math.ceil(s0 / rb.step);
  const k1 = Math.floor(s1 / rb.step);
  const under = (row: number, d: number, h: number): V => {
    const i = ((row % rb.n) + rb.n) % rb.n;
    return [rb.pos[i * 3]! + rb.right[i * 3]! * d + rb.up[i * 3]! * h, rb.pos[i * 3 + 1]! + rb.right[i * 3 + 1]! * d + rb.up[i * 3 + 1]! * h, rb.pos[i * 3 + 2]! + rb.right[i * 3 + 2]! * d + rb.up[i * 3 + 2]! * h];
  };
  for (let row = k0; row + STEP <= k1; row += STEP) {
    const next = row + STEP;
    const i = row % rb.n;
    const hint: V = [rb.up[i * 3]!, rb.up[i * 3 + 1]!, rb.up[i * 3 + 2]!];
    kit.lit.truss(under(row, 0, -4.2), under(next, 0, -4.2), 2.6, 2, C.steel, hint, kit.quality === 'low' ? 2 : 4);
    const hw = rb.halfWidth[i]!;
    for (const side of [-1, 1]) {
      kit.lit.beam(under(row, side * 1.3, -3), under(row, side * (hw + 0.2), -0.7), 0.5, C.mid, hint);
      kit.neon.quad(under(row, side * (hw + 0.56), -0.15), under(row + 1, side * (hw + 0.56), -0.15), under(row + 1, side * (hw + 0.56), -0.55), under(row, side * (hw + 0.56), -0.55), side < 0 ? N.cyan : N.orange);
    }
    const u = (row * rb.step) / 60;
    kit.chase.quad(under(row, -0.5, -5.55), under(row, 0.5, -5.55), under(row + 1, 0.5, -5.55), under(row + 1, -0.5, -5.55), N.white, [u, 0, u, 1]);
  }
}
