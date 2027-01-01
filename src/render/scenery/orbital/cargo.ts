/** The cargo bay and the maintenance tube: container stacks, the gantry crane, tunnel casings, the door signal. */
import { SURF_TUNNEL, type GateRuntime, type RibbonRuntime } from '@/core/track';
import type { Rng } from '@/core/rng';
import { at, moved, shade, type Basis, type V } from './geo';
import { C, N, clearance, deckBasis, glyphs, DECK_DROP, type Kit, type Place } from './kit';

const PAINTS = [C.white, C.mid, C.orange, C.teal, C.steel, C.dark];

/** Containers stacked on the deck. `maxHigh` keeps the stack low where it could hide the road. */
export function containerStack(kit: Kit, b: Basis, rng: Rng, cols: number, rows: number, maxHigh: number): void {
  const { lit, neon } = kit;
  const L = 6.1;
  const Wd = 2.5;
  const Ht = 2.6;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const high = 1 + rng.int(maxHigh);
      for (let k = 0; k < high; k++) {
        const x = (c - (cols - 1) / 2) * (Wd + 0.35) + (k > 0 ? rng.range(-0.15, 0.15) : 0);
        const z = (r - (rows - 1) / 2) * (L + 0.5) + (k > 0 ? rng.range(-0.3, 0.3) : 0);
        const paint = rng.pick(PAINTS);
        lit.box(b, x - Wd / 2, x + Wd / 2, k * Ht, (k + 1) * Ht - 0.06, z - L / 2, z + L / 2, paint, shade(paint, 0.8));
        if (rng.chance(0.35)) for (const end of [-1, 1]) neon.quad(at(b, x - 0.5, k * Ht + 1.9, z + end * (L / 2 + 0.03)), at(b, x + 0.5, k * Ht + 1.9, z + end * (L / 2 + 0.03)), at(b, x + 0.5, k * Ht + 2.2, z + end * (L / 2 + 0.03)), at(b, x - 0.5, k * Ht + 2.2, z + end * (L / 2 + 0.03)), rng.chance(0.5) ? N.cyan : N.orange);
      }
    }
  }
}

/** True when a stack of that footprint keeps `margin` metres from every road. */
export function stackFits(kit: Kit, b: Basis, cols: number, rows: number, margin: number): boolean {
  const hx = cols * 1.5 + 0.3;
  const hz = rows * 3.4 + 0.3;
  for (const x of [-hx, 0, hx]) for (const z of [-hz, 0, hz]) if (clearance(kit, at(b, x, 2, z), 12, 6) < margin) return false;
  return true;
}

/** A gantry crane: two open A-frames, a lattice girder and a container on the hook. All thin members. */
export function cargoCrane(kit: Kit, place: Place, rng: Rng): void {
  const { lit, neon } = kit;
  const b = deckBasis(kit, place);
  const H = 15;
  const span = 8.5;
  for (const side of [-1, 1]) {
    const x = side * span;
    for (const z of [-3, 3]) lit.beam(at(b, x, 0, z), at(b, x, H, 0), 0.55, C.orange, b.x);
    lit.beam(at(b, x, 0, -3), at(b, x, 0, 3), 0.7, C.dark, b.y);
    lit.beam(at(b, x, H * 0.45, -1.65), at(b, x, H * 0.45, 1.65), 0.4, C.orange, b.y);
    neon.box(moved(b, x, H + 0.9, 0), -0.35, 0.35, 0, 0.7, -0.35, 0.35, N.red);
  }
  lit.truss(at(b, -span - 3, H, 0), at(b, span + 3, H, 0), 1.5, 10, C.orange, b.y, kit.quality === 'low' ? 2 : 4);
  const tx = rng.range(-span * 0.5, span * 0.5);
  lit.box(b, tx - 1.2, tx + 1.2, H - 1.6, H - 0.8, -1.2, 1.2, C.dark);
  lit.beam(at(b, tx, H - 1.6, 0), at(b, tx, H - 6, 0), 0.12, C.steel);
  lit.box(b, tx - 3.05, tx + 3.05, H - 8.6, H - 6, -1.25, 1.25, C.teal, shade(C.teal, 0.8));
  neon.quad(at(b, tx - 2.5, H - 0.82, -1.25), at(b, tx + 2.5, H - 0.82, -1.25), at(b, tx + 2.5, H - 0.82, 1.25), at(b, tx - 2.5, H - 0.82, 1.25), N.warm);
}

/**
 * The outside of every roofed stretch of road: the track mesh draws a tunnel as a thin shell, so
 * this wraps it in a casing with ribs, pipes and a light line. Pieces that would touch another
 * road (the tube's mouth lies right beside the cargo road) are left out.
 */
export function tunnelCasings(kit: Kit, skip: (ribbon: number, s: number) => boolean): void {
  const { lit, neon, chase, track } = kit;
  for (const rb of track.ribbons) {
    const point = (row: number, d: number, h: number): V => {
      const i = Math.min(rb.n - 1, row) * 3;
      return [rb.pos[i]! + rb.right[i]! * d + rb.up[i]! * h, rb.pos[i + 1]! + rb.right[i + 1]! * d + rb.up[i + 1]! * h, rb.pos[i + 2]! + rb.right[i + 2]! * d + rb.up[i + 2]! * h];
    };
    const roofed = (row: number): boolean => row >= 0 && row < rb.n && (rb.surface[row]! & SURF_TUNNEL) !== 0;
    for (let row = 0; row < rb.n - 1; row++) {
      if (!roofed(row) || skip(rb.index, row * rb.step)) continue;
      const hw = rb.halfWidth[row]!;
      const x0 = hw + 0.62;
      const x1 = hw + 1.5;
      const next = row + 1;
      for (const side of [-1, 1]) {
        const probe = [point(row, side * (x1 + 0.3), 1, ), point(next, side * (x1 + 0.3), 1), point(row, side * x0, 1)];
        if (probe.some((p) => clearance(kit, p, 10, 6) < 0.45)) continue;
        const tone = row % 4 < 2 ? C.white : C.steel;
        lit.quad(point(row, side * x1, -DECK_DROP), point(next, side * x1, -DECK_DROP), point(next, side * x1, 7.8), point(row, side * x1, 7.8), tone);
        lit.quad(point(row, side * x1, 7.8), point(next, side * x1, 7.8), point(next, 0, 7.8), point(row, 0, 7.8), C.steel);
        neon.quad(point(row, side * (x1 + 0.04), 3.6), point(next, side * (x1 + 0.04), 3.6), point(next, side * (x1 + 0.04), 4.0), point(row, side * (x1 + 0.04), 4.0), side < 0 ? N.cyan : N.orange);
        if (row % 2 === 0) {
          const u = -(row * rb.step) / 40;
          chase.quad(point(row, side * 2, 7.86), point(row, side * 2.8, 7.86), point(next, side * 2.8, 7.86), point(next, side * 2, 7.86), N.white, [u, 0, u, 1]);
        }
        // a rib every 8 m, and the end wall of the casing where the roof starts or stops
        if (row % 4 === 0) {
          const rib: Basis = { o: point(row, 0, 0), x: [rb.right[row * 3]!, rb.right[row * 3 + 1]!, rb.right[row * 3 + 2]!], y: [rb.up[row * 3]!, rb.up[row * 3 + 1]!, rb.up[row * 3 + 2]!], z: [rb.tan[row * 3]!, rb.tan[row * 3 + 1]!, rb.tan[row * 3 + 2]!] };
          lit.box(rib, side < 0 ? -x1 - 0.5 : x0, side < 0 ? -x0 : x1 + 0.5, -DECK_DROP, 8.3, -0.4, 0.4, C.mid);
          lit.box(rib, side < 0 ? -x1 - 0.5 : 0, side < 0 ? 0 : x1 + 0.5, 7.8, 8.3, -0.4, 0.4, C.mid);
        }
        for (const [edgeRow, other] of [[row, row - 1], [next, next]] as const) {
          if (roofed(other) && !skip(rb.index, other * rb.step)) continue;
          lit.quad(point(edgeRow, side * x0, -DECK_DROP), point(edgeRow, side * x1, -DECK_DROP), point(edgeRow, side * x1, 7.8), point(edgeRow, side * x0, 7.8), C.orange);
          lit.quad(point(edgeRow, 0, 7.05), point(edgeRow, side * x1, 7.05), point(edgeRow, side * x1, 7.8), point(edgeRow, 0, 7.8), C.orange);
        }
      }
    }
  }
}

/**
 * The signal for a timed door further on: a board on a post with one lamp per lane, green while
 * that lane is open right through. The board faces drivers coming up the road; `away` (-1, 0 or
 * +1) slides it along the place's right axis, away from the road it stands beside.
 */
export function doorSignal(kit: Kit, place: Place, gates: GateRuntime[], rng: Rng, away: number): void {
  const { lit, neon } = kit;
  const post: Basis = { o: [place.pos.x, place.pos.y, place.pos.z], x: [place.right.x, place.right.y, place.right.z], y: [place.up.x, place.up.y, place.up.z], z: [place.fwd.x, place.fwd.y, place.fwd.z] };
  const top = moved(post, away * 1.1, 0, 0);
  const foot = deckBasis(kit, place, away * 1.1);
  lit.beam(foot.o, at(top, 0, -1.4, 0), 0.45, C.steel, top.x);
  lit.box(top, -1.8, 1.8, -1.4, 1.6, -0.25, 0.25, C.shadow);
  lit.box(top, -1.95, 1.95, 1.6, 1.9, -0.35, 0.35, C.orange);
  glyphs(neon, { o: at(top, 0, 1.0, -0.28), x: top.x, y: top.y, z: top.z }, 3, 0.8, N.white, rng);
  if (gates.length === 0) return;
  for (const side of [-1, 1] as const) {
    kit.signals.push({ gates, blockedSide: side < 0 ? 1 : -1, basis: moved(top, side * 0.85, -0.35, -0.3), size: [1.4, 1.3, 0.16] });
  }
}

/** Which ribbon a prop's `ribbon` parameter names (falls back to the first branch). */
export function gatesOnRibbon(kit: Kit, id: unknown): GateRuntime[] {
  const rb: RibbonRuntime | undefined = kit.track.ribbons.find((r) => r.id === id) ?? kit.track.ribbons[1];
  if (!rb) return [];
  return kit.track.features.filter((f): f is GateRuntime => f.type === 'gate' && f.ribbon === rb.index);
}
