/** The cargo bay and the maintenance tube: container stacks, the gantry crane, tunnel casings, the door signal. */
import { SURF_TUNNEL, type GateRuntime, type RibbonRuntime } from '@/core/track';
import { Rng } from '@/core/rng';
import { at, lerp, mad, moved, mul, shade, type Basis, type V } from './geo';
import { C, N, basisOf, clearance, deckBasis, glyphs, halo, ribbonAxis, ribbonPoint, screen, standAt, windows, withFx, DECK_DROP, type Kit, type Place } from './kit';
import { beacon, conveyor, robot, steamJet, valveWheel } from './parts';

const PAINTS = [C.white, C.mid, C.orange, C.teal, C.steel, C.dark];
const DOORS = [C.orange, C.teal, C.white, shade(C.orange, 0.6), shade(C.teal, 1.5), C.mid];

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
        // doors at one end: two leaves in their own colour, locking bars, a corner casting at each corner
        const door = rng.pick(DOORS);
        const zd = z + L / 2 + 0.03;
        for (const leaf of [-1, 1]) {
          lit.quad(at(b, x + leaf * 0.06, k * Ht + 0.2, zd), at(b, x + leaf * (Wd / 2 - 0.12), k * Ht + 0.2, zd), at(b, x + leaf * (Wd / 2 - 0.12), (k + 1) * Ht - 0.26, zd), at(b, x + leaf * 0.06, (k + 1) * Ht - 0.26, zd), door);
          if (kit.quality !== 'low') lit.box(b, x + leaf * 0.55 - 0.04, x + leaf * 0.55 + 0.04, k * Ht + 0.25, (k + 1) * Ht - 0.3, zd, zd + 0.07, C.steel);
        }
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

/**
 * A gantry crane: two open A-frames, a lattice girder and a container on the hook. All thin
 * members. It turns and narrows itself to fit the room between the roads around it, and is left
 * out when there is none.
 */
export function cargoCrane(kit: Kit, place: Place, rng: Rng): void {
  const { lit, neon } = kit;
  const stand = deckBasis(kit, place);
  const room = (dir: V): number => {
    let r = 0;
    while (r < 14 && [-1, 1].every((e) => clearance(kit, [stand.o[0] + dir[0] * e * (r + 1), stand.o[1] + dir[1] * e * (r + 1) + 3, stand.o[2] + dir[2] * e * (r + 1)], 30, 8) > 3.5)) r += 1;
    return r;
  };
  const alongX = room(stand.x);
  const alongZ = room(stand.z);
  const b: Basis = alongX >= alongZ ? stand : { o: stand.o, x: stand.z, y: stand.y, z: stand.x };
  const span = Math.min(8.5, Math.max(alongX, alongZ) - 1.5);
  const depth = Math.min(3, Math.min(alongX, alongZ) - 0.5);
  if (span < 4 || depth < 1.2) return;
  const H = 15;
  for (const side of [-1, 1]) {
    const x = side * span;
    for (const z of [-depth, depth]) lit.beam(at(b, x, 0, z), at(b, x, H, 0), 0.55, C.orange, b.x);
    lit.beam(at(b, x, 0, -depth), at(b, x, 0, depth), 0.7, C.dark, b.y);
    lit.beam(at(b, x, H * 0.45, -depth * 0.55), at(b, x, H * 0.45, depth * 0.55), 0.4, C.orange, b.y);
    lit.rbox(standAt(b, x, 0, 0), -0.9, 0.9, 0, 0.8, -depth - 0.6, depth + 0.6, 0.25, C.dark, C.orange);
  }
  lit.truss(at(b, -span - 1.5, H, 0), at(b, span + 1.5, H, 0), 1.5, 10, C.orange, b.y, kit.quality === 'low' ? 2 : 4);
  // the trolley travels along the girder with a container swinging under it; its work lamp goes with it
  const travel = Math.max(0, span - 3.4);
  const tx = 0;
  const { mov, field } = kit;
  const motion = { kind: 3 as const, pivot: at(b, 0, H, 0), axis: b.x, rate: 0.04, phase: rng.next(), amp: travel };
  mov.motion = motion;
  mov.rbox(standAt(b, tx, H - 1.7, 0), -1.3, 1.3, 0, 0.9, -1.3, 1.3, 0.2, C.dark, C.mid);
  mov.beam(at(b, tx, H - 1.6, 0), at(b, tx, H - 6, 0), 0.12, C.steel);
  mov.rbox(standAt(b, tx, H - 8.6, 0), -1.25, 1.25, 0, 2.6, -3.05, 3.05, 0.18, C.teal, shade(C.teal, 0.8));
  mov.motion = null;
  field.motion = motion;
  withFx(field, [0, 0, 0, 0], () => field.quad(at(b, tx - 1.6, H - 1.75, -1.6), at(b, tx + 1.6, H - 1.75, -1.6), at(b, tx + 1.6, H - 1.75, 1.6), at(b, tx - 1.6, H - 1.75, 1.6), shade(N.warm, 1.4)));
  field.motion = null;
  for (const side of [-1, 1]) {
    withFx(neon, [3, 0.5, side * 0.25, 0], () => neon.ball(standAt(b, side * span, H + 1.25, 0), 0.4, 5, N.red));
    halo(kit, at(b, side * span, H + 1.25, 0), 3, N.red, { rate: 0.5, phase: side * 0.25 });
  }
}

/**
 * The outside of every roofed stretch of road: the track mesh draws a tunnel as a thin shell, so
 * this wraps it in a casing with ribs, pipes and a light line. Pieces that would touch another
 * road (the tube's mouth lies right beside the cargo road) are left out.
 */
export function tunnelCasings(kit: Kit, skip: (ribbon: number, s: number) => boolean): void {
  const { lit, neon, chase, track } = kit;
  const bayRng = new Rng(track.def.scenery.seed + 4241);
  for (const rb of track.ribbons) {
    const point = (row: number, d: number, h: number): V => (Number.isInteger(row) ? ribbonPoint(rb, row, d, h) : lerp(ribbonPoint(rb, Math.floor(row), d, h), ribbonPoint(rb, Math.floor(row) + 1, d, h), row - Math.floor(row)));
    const roofed = (row: number): boolean => row >= 0 && row < rb.n && (rb.surface[row]! & SURF_TUNNEL) !== 0;
    for (let row = 0; row < rb.n - 1; row++) {
      if (!roofed(row) || skip(rb.index, row * rb.step)) continue;
      const hw = rb.halfWidth[row]!;
      const x0 = hw + 0.62;
      const x1 = hw + 1.5;
      const next = row + 1;
      for (const side of [-1, 1]) {
        const probe = [point(row, side * (x1 + 0.3), 1), point(next, side * (x1 + 0.3), 1), point(row, side * x0, 1)];
        if (probe.some((p) => clearance(kit, p, 10, 6) < 0.45)) continue;
        const tone = row % 4 < 2 ? C.white : C.steel;
        lit.quad(point(row, side * x1, -DECK_DROP), point(next, side * x1, -DECK_DROP), point(next, side * x1, 7.8), point(row, side * x1, 7.8), tone);
        lit.quad(point(row, side * x1, 7.8), point(next, side * x1, 7.8), point(next, 0, 7.8), point(row, 0, 7.8), C.steel);
        neon.quad(point(row, side * (x1 + 0.04), 3.6), point(next, side * (x1 + 0.04), 3.6), point(next, side * (x1 + 0.04), 4.0), point(row, side * (x1 + 0.04), 4.0), side < 0 ? N.cyan : N.orange);
        // the outer wall between the ribs: a band of lit rooms, a scrolling board now and then,
        // and the bay's number painted under the light line
        const wall = (r2: number, h: number): V => point(r2, side * (x1 + 0.05), h);
        if (row % 12 === 9) screen(kit, wall(row + 0.12, 4.5), wall(next - 0.12, 4.5), wall(next - 0.12, 6.9), wall(row + 0.12, 6.9), shade(side < 0 ? N.cyan : N.green, 0.7), 5, 7, row * 0.37 + side);
        else if (row % 4 === 1 || row % 4 === 2) windows(kit, wall(row + 0.08, 4.9), wall(next - 0.08, 4.9), wall(next - 0.08, 6.6), wall(row + 0.08, 6.6), shade(N.warm, 0.66), 0.92, 1.7, row * 0.07 + side);
        if (kit.quality !== 'low' && row % 8 === 5) {
          const t = ribbonAxis(rb, rb.tan, row);
          glyphs(lit, { o: wall(row + 1, 2.2), x: mul(t, -side), y: ribbonAxis(rb, rb.up, row), z: mul(ribbonAxis(rb, rb.right, row), side) }, 2, 1.9, row % 16 === 5 ? C.orange : C.shadow, bayRng);
        }
        // a skirting duct at the foot of the wall, on clamps
        if (kit.quality === 'high') {
          lit.tube([point(row, side * (x1 + 0.32), 0.55), point(next, side * (x1 + 0.32), 0.55)], 0.26, 6, side < 0 ? C.teal : C.orange);
          if (row % 2 === 1) lit.rbox({ o: point(row, side * (x1 + 0.3), 0), x: ribbonAxis(rb, rb.right, row), y: ribbonAxis(rb, rb.up, row), z: ribbonAxis(rb, rb.tan, row) }, -0.36, 0.36, -0.2, 0.95, -0.14, 0.14, 0.08, C.dark);
        }
        if (row % 2 === 0) {
          const u = -(row * rb.step) / 40;
          chase.quad(point(row, side * 2, 7.86), point(row, side * 2.8, 7.86), point(next, side * 2.8, 7.86), point(next, side * 2, 7.86), N.white, [u, 0, u, 1]);
        }
        // pipes along the outside of the casing, on the roof's shoulder
        if (kit.quality !== 'low') lit.tube([point(row, side * (x1 - 0.5), 8.05), point(next, side * (x1 - 0.5), 8.05)], 0.24, 5, side < 0 ? C.orange : C.teal);
        // inside the service tube: a pipe and a conduit of light hard against each wall, a valve
        // wheel now and then, and vapour puffing out of the joints
        const edge = hw + (side < 0 ? rb.shoulderL[row]! : rb.shoulderR[row]!);
        // (not where the tube is still merging with another road: its wall is not built there)
        const enclosed = [row, next].every((r2) => clearance(kit, point(r2, side * (edge - 0.3), 5.3), 7, 1) > -0.31 && clearance(kit, point(r2, side * (edge - 0.3), 1.2), 7, 1) > -0.31);
        if (rb.index !== 0 && enclosed) {
          lit.tube([point(row, side * (edge - 0.16), 5.3), point(next, side * (edge - 0.16), 5.3)], 0.09, 4, side < 0 ? C.orange : C.white);
          withFx(neon, [6, 6, 1.0, 0.35], () => neon.quad(point(row, side * (edge - 0.06), 1.1), point(next, side * (edge - 0.06), 1.1), point(next, side * (edge - 0.06), 1.3), point(row, side * (edge - 0.06), 1.3), side < 0 ? N.cyan : N.orange, [row * rb.step, 0, (row + 1) * rb.step, 1]));
          if (row % 6 === (side < 0 ? 1 : 4)) {
            const wall: Basis = { o: point(row, side * (edge - 0.02), 2.6), x: ribbonAxis(rb, rb.tan, row), y: mul(ribbonAxis(rb, rb.right, row), -side), z: ribbonAxis(rb, rb.up, row) };
            valveWheel(kit, wall, 0.1);
            lit.torus(standAt(wall, 0, 0.1, 0), 0.34, 0.045, 8, 3, C.orange);
            steamJet(kit, at(wall, 0.6, 0.15, 1.6), mad(mul(ribbonAxis(rb, rb.right, row), -side * 0.75), ribbonAxis(rb, rb.up, row), -0.35), 3.4, 1.5, row * 0.137 + (side < 0 ? 0 : 0.5), 0.2);
            halo(kit, point(row, side * (edge - 0.25), 4.4), 1.6, N.warm);
          }
        }
        // a rib every 8 m, and the end wall of the casing where the roof starts or stops
        if (row % 4 === 0) {
          const rib: Basis = { o: point(row, 0, 0), x: ribbonAxis(rb, rb.right, row), y: ribbonAxis(rb, rb.up, row), z: ribbonAxis(rb, rb.tan, row) };
          // a buttress: bevelled where there are triangles to spare, with a dark foot
          if (kit.quality !== 'high') lit.box(rib, side < 0 ? -x1 - 0.5 : x0, side < 0 ? -x0 : x1 + 0.5, -DECK_DROP, 8.3, -0.4, 0.4, C.mid);
          else {
            lit.rbox(rib, side < 0 ? -x1 - 0.5 : x0, side < 0 ? -x0 : x1 + 0.5, -DECK_DROP, 8.3, -0.45, 0.45, 0.2, C.mid, C.steel);
            lit.rbox(rib, side < 0 ? -x1 - 0.62 : x1, side < 0 ? -x1 : x1 + 0.62, -DECK_DROP, 1.1, -0.62, 0.62, 0.18, C.dark);
          }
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
  const post = basisOf(place);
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

/**
 * The working floor of the cargo bay round a stack: a conveyor with crates riding it, a loader
 * robot and a turning beacon, wherever the deck beside the stack is free of roads.
 */
export function cargoFloor(kit: Kit, b: Basis, rng: Rng): void {
  const free = (p: V): boolean => clearance(kit, mad(p, b.y, 1.5), 12, 4) > 3;
  for (const [x, z0, z1] of [[-7.5, -9, 9], [7.5, -9, 9], [-7.5, -3, 9], [7.5, -9, 3]] as const) {
    const a = at(b, x, 0, z0);
    const c = at(b, x, 0, z1);
    if (![0, 0.25, 0.5, 0.75, 1].every((t) => free(mad(a, [c[0] - a[0], c[1] - a[1], c[2] - a[2]], t)))) continue;
    conveyor(kit, a, c, b.y, rng);
    const side = x < 0 ? -1 : 1;
    if (free(at(b, x + side * 2.6, 0, 0))) robot(kit, { o: at(b, x + side * 2.6, 0, 0), x: mul(b.z, side), y: b.y, z: mul(b.x, -side) }, C.orange, 0.37);
    if (free(at(b, x + side * 2.4, 0, z1))) beacon(kit, { o: at(b, x + side * 2.4, 0, z1), x: b.x, y: b.y, z: b.z }, N.orange, 0.6, 4);
    return;
  }
}
