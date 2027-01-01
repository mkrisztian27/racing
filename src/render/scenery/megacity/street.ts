/**
 * Set pieces at street level: the finish arch and grandstands, the underpass building and its
 * portals, the signal gantry and the cross street. Each takes a place on the road (its frame and
 * widths) so it can be hung on any tag or prop.
 */
import { SURF_TUNNEL, type SweeperRuntime, type TrackRuntime } from '@/core/track';
import { at, moved, scaled, turned, type Basis, type V3 } from './batch';
import { BODY, NEON, glyphCell, glyphLine, icon, keepout, makeNearRoad, nearestRoad, neonFrame, roadBasis, roadCrossing, uprightBasis, type City } from './city';
import { band, walls } from './skyline';
import { FILL_ROW, FILL_SCAN, ICON_ARROW_DOWN, ICON_CHEVRON, ICON_CROSS } from './textures';

export interface Place {
  b: Basis;
  /** Distance from the centre line to the outer edge of the shoulder on each side. */
  left: number;
  right: number;
}

export function placeOnRoad(track: TrackRuntime, ribbon: number, s: number): Place {
  const f = roadBasis(track, ribbon, s);
  return { b: f.b, left: f.left, right: f.right };
}

const CROWD: readonly V3[] = [
  [1.5, 0.5, 1.2],
  [0.4, 1.4, 1.6],
  [1.6, 1.1, 0.4],
  [1.3, 1.3, 1.5],
];

/** The big arch over the start line with a hologram banner. Nothing hangs lower than 10 m. */
export function finishArch(city: City, p: Place): void {
  const { b } = p;
  const { flat } = city;
  const dl = -(p.left + 2.6);
  const dr = p.right + 2.6;
  for (const [d, color] of [
    [dl, NEON.magenta],
    [dr, NEON.cyan],
  ] as const) {
    flat.box(b, d - 1.2, d + 1.2, -6, 13.4, -1.4, 1.4, BODY.steel, { skipBottom: true });
    flat.box(b, d - 0.4, d + 0.4, 0.4, 13, -1.6, 1.6, color, { neon: true });
    flat.box(b, d - 1.5, d + 1.5, -0.2, 0.5, -1.7, 1.7, BODY.light);
  }
  flat.box(b, dl - 1.2, dr + 1.2, 10.8, 13.4, -1.4, 1.4, BODY.dark);
  flat.box(b, dl + 1.2, dr - 1.2, 10.5, 10.8, -0.9, 0.9, NEON.amber, { neon: true });
  // the arch proper: a glowing tube rising to 20 m over the middle of the road
  const n = 12;
  for (let k = 0; k < n; k++) {
    const d0 = dl + ((dr - dl) * k) / n;
    const d1 = dl + ((dr - dl) * (k + 1)) / n;
    const h0 = 13.4 + 6.5 * Math.sin((Math.PI * k) / n);
    const h1 = 13.4 + 6.5 * Math.sin((Math.PI * (k + 1)) / n);
    const color = k < n / 2 ? NEON.magenta : NEON.cyan;
    for (const a of [-0.5, 0.5]) flat.quad(at(b, d0, h0, a), at(b, d1, h1, a), at(b, d1, h1 + 0.9, a), at(b, d0, h0 + 0.9, a), color, true, scaled(b.f, a));
    flat.quad(at(b, d0, h0 + 0.9, -0.5), at(b, d1, h1 + 0.9, -0.5), at(b, d1, h1 + 0.9, 0.5), at(b, d0, h0 + 0.9, 0.5), color, true, b.u);
    flat.quad(at(b, d0, h0, -0.5), at(b, d1, h1, -0.5), at(b, d1, h1, 0.5), at(b, d0, h0, 0.5), color, true, scaled(b.u, -1));
  }
  // banner: facing the karts that come up the straight
  const banner = turned(moved(b, (dl + dr) / 2, 15.6, 0), Math.PI);
  const width = (dr - dl) * 0.62;
  glyphCell(city, banner, width * 1.08, 3.6, FILL_ROW, FILL_SCAN, scaled(NEON.cyan, 0.16), 0);
  glyphLine(city, moved(banner, 0, 0, 0.2), width, 3, 6, NEON.white, 0);
  for (let k = -3; k <= 3; k++) icon(city, turned(moved(b, k * 2.4, 12.1, -1.5), Math.PI), 1.5, ICON_ARROW_DOWN, NEON.amber, 1);
  keepout(city, at(b, dl - 2, 0, 0), 9);
  keepout(city, at(b, dr + 2, 0, 0), 9);
}

/** A stand of five tiers beside the road, its front 4.5 m beyond the edge, centred on the place. */
export function grandstand(city: City, p: Place, side: -1 | 1, length: number): void {
  const { b } = p;
  const { flat, rng } = city;
  const front = (side < 0 ? p.left : p.right) + 4.5;
  const depth = 2.3;
  const rise = 1.3;
  const tiers = 5;
  const back = front + tiers * depth + 1.6;
  const half = length / 2;
  const accent = side < 0 ? NEON.magenta : NEON.cyan;
  flat.box(b, side * front, side * back, -9, 0.9, -half, half, BODY.dark, { skipBottom: true, skipTop: true });
  for (let k = 0; k < tiers; k++) {
    flat.box(b, side * (front + k * depth), side * back, 0.9 + k * rise, 0.9 + (k + 1) * rise, -half, half, k % 2 === 0 ? BODY.steel : BODY.roof, { skipBottom: true });
    const spacing = 1.1 / (0.45 + 0.55 * city.density);
    for (let a = -half + 0.8; a < half - 0.8; a += spacing) {
      if (rng.chance(0.2)) continue;
      const q = at(b, side * (front + (k + 0.5) * depth + rng.range(-0.5, 0.5)), 0.9 + (k + 1) * rise + rng.range(0.5, 1.1), a + rng.range(-0.3, 0.3));
      const c = CROWD[rng.int(CROWD.length)]!;
      const level = rng.range(0.5, 1);
      city.crowd.push(q[0], q[1], q[2], c[0] * level, c[1] * level, c[2] * level);
    }
  }
  flat.box(b, side * front, side * (front + 0.3), 0.9, 1.25, -half, half, accent, { neon: true });
  // back wall with a banner, and a canopy that leans out over the seats
  const top = 0.9 + tiers * rise;
  flat.box(b, side * (back - 0.5), side * back, top, 13, -half, half, BODY.dark, { skipBottom: true });
  const wall = turned(moved(b, side * (back - 0.8), top + 3.2, 0), (-side * Math.PI) / 2);
  glyphLine(city, wall, length * 0.7, 3, 7, accent);
  for (const a of [-half + 0.4, half - 0.4]) flat.box(b, side * (front + 1), side * (front + 1.6), 0.9, 12.6, a - 0.3, a + 0.3, BODY.light, { skipBottom: true });
  flat.box(b, side * (front - 0.6), side * (back + 0.8), 12.6, 13.3, -half - 0.8, half + 0.8, BODY.steel);
  flat.box(b, side * (front - 0.9), side * (front - 0.6), 12.5, 13.4, -half - 0.8, half + 0.8, accent, { neon: true });
  for (const a of [-half * 0.55, 0, half * 0.55]) keepout(city, at(b, side * (front + back) * 0.5, 0, a), half * 0.5 + 8);
}

/** The frame round a tunnel mouth. The basis looks INTO the tunnel from its first (or last) metre. */
export function tunnelPortal(city: City, p: Place): void {
  const { b } = p;
  const { flat } = city;
  const L = p.left + 0.6;
  const R = p.right + 0.6;
  flat.box(b, -(L + 2.8), -L, -5, 9.6, -1.8, 0.3, BODY.steel, { skipBottom: true });
  flat.box(b, R, R + 2.8, -5, 9.6, -1.8, 0.3, BODY.steel, { skipBottom: true });
  flat.box(b, -(L + 2.8), R + 2.8, 7.1, 9.6, -1.8, 0.3, BODY.steel);
  flat.box(b, -(L + 1.1), -(L + 0.35), 0.2, 7.1, -2.05, -1.8, NEON.magenta, { neon: true });
  flat.box(b, R + 0.35, R + 1.1, 0.2, 7.1, -2.05, -1.8, NEON.cyan, { neon: true });
  flat.box(b, -(L + 1.1), R + 1.1, 7.1, 7.75, -2.05, -1.8, NEON.white, { neon: true });
  const face = turned(moved(b, 0, 8.7, -2), Math.PI);
  const n = 5;
  for (let k = 0; k < n; k++) icon(city, moved(face, (k - (n - 1) / 2) * 3.2, 0, 0), 1.5, ICON_ARROW_DOWN, NEON.amber, 2);
}

/**
 * The building a tunnel runs through: a dark podium round the tube and a windowed tower on top
 * wherever no other road passes overhead. Built from the track's own tunnel flags.
 */
export function tunnelBuilding(city: City, ribbon: number, s0: number, s1: number, flank = 12, rise = 58): void {
  const { track, flat } = city;
  const chunk = 12;
  const count = Math.max(1, Math.round((s1 - s0) / chunk));
  const step = (s1 - s0) / count;
  let open0 = -1;
  const tower = (from: number, to: number): void => {
    const f = roadBasis(track, ribbon, (from + to) / 2);
    const base = moved(f.b, (f.right - f.left) / 2, 0, 0);
    const hx = (f.left + f.right) / 2 + 0.6 + flank;
    const hz = (to - from) / 2;
    walls(city, base, hx, hz, 7.4, rise, [0.9, 1.0, 1.3]);
    flat.quad(at(base, -hx, rise, -hz), at(base, hx, rise, -hz), at(base, hx, rise, hz), at(base, -hx, rise, hz), BODY.roof, false, base.u);
    band(city, base, hx, hz, 7.4, 1, NEON.magenta);
    band(city, base, hx, hz, rise - 1.6, 1, NEON.cyan);
    // a billboard over each mouth
    for (const end of [-1, 1] as const) {
      const panel = turned(moved(base, 0, 19, end * (hz + 0.4)), end < 0 ? Math.PI : 0);
      flat.box(panel, -12, 12, -5.6, 5.6, -0.5, 0, BODY.panel);
      neonFrame(flat, panel, 23, 10.2, 0.5, NEON.amber);
      glyphLine(city, moved(panel, 0, 1.2, 0.3), 19, 5, 4, NEON.white, 1);
      glyphLine(city, moved(panel, 0, -3.2, 0.3), 14, 1.8, 7, NEON.cyan, 1);
    }
    city.beacons.push({ p: at(base, 0, rise + 2, 0), color: NEON.red, size: 2.4, period: 2.2, phase: 0, duty: 0.5 });
    for (let a = -hz; a <= hz; a += 14) keepout(city, at(base, 0, 0, a), hx + 6);
  };
  for (let k = 0; k < count; k++) {
    const sa = s0 + k * step;
    const f = roadBasis(track, ribbon, sa + step / 2);
    const L = f.left + 0.6;
    const R = f.right + 0.6;
    // how high may this piece rise before it meets another road?
    let cap = Infinity;
    for (const d of [-(L + flank), 0, R + flank]) {
      const dy = roadCrossing(track, at(f.b, d, 0, 0), flank + 6, 5);
      if (dy > 0) cap = Math.min(cap, dy - 2.2);
    }
    const drop = f.b.o[1] - city.floorY;
    const top = Math.min(cap, 7.4);
    if (top > 1) {
      flat.box(f.b, -(L + flank), -L, -drop, top, -step / 2, step / 2, BODY.dark, { skipBottom: true });
      flat.box(f.b, R, R + flank, -drop, top, -step / 2, step / 2, BODY.dark, { skipBottom: true });
      if (top > 7) flat.box(f.b, -L, R, 6.75, top, -step / 2, step / 2, BODY.dark);
      keepout(city, at(f.b, 0, 0, 0), L + flank + 4);
    }
    if (cap === Infinity) {
      if (open0 < 0) open0 = sa;
    } else if (open0 >= 0) {
      tower(open0, sa);
      open0 = -1;
    }
  }
  if (open0 >= 0) tower(open0, s1);
}

/** Every roofed stretch of every ribbon: [ribbon, s0, s1]. */
export function tunnelRuns(track: TrackRuntime): Array<[number, number, number]> {
  const runs: Array<[number, number, number]> = [];
  for (const rb of track.ribbons) {
    let start = -1;
    for (let i = 0; i <= rb.n; i++) {
      const roofed = i < rb.n && (rb.surface[i]! & SURF_TUNNEL) !== 0;
      if (roofed && start < 0) start = i;
      if (!roofed && start >= 0) {
        if (i - start >= 3) runs.push([rb.index, start * rb.step, (i - 1) * rb.step]);
        start = -1;
      }
    }
  }
  return runs;
}

/**
 * A gantry of three signal lamps over the road. Each lamp follows the timetable of one piece of
 * cross traffic and comes on 1.2 s before it enters, so the lights really do announce it.
 */
export function signalGantry(city: City, p: Place, sweepers: readonly SweeperRuntime[]): void {
  const { b } = p;
  const { flat } = city;
  const dl = -(p.left + 1.9);
  const dr = p.right + 1.9;
  for (const d of [dl, dr]) flat.box(b, d - 0.55, d + 0.55, -4, 10, -0.55, 0.55, BODY.steel, { skipBottom: true });
  flat.box(b, dl - 0.55, dr + 0.55, 8.9, 10, -0.6, 0.6, BODY.dark);
  flat.box(b, dl, dr, 8.75, 8.9, -0.3, 0.3, NEON.amber, { neon: true });
  const lamps = Math.max(3, sweepers.length);
  for (let k = 0; k < lamps; k++) {
    const d = (k - (lamps - 1) / 2) * 5;
    flat.box(b, d - 0.9, d + 0.9, 7.25, 8.9, -0.7, 0.5, BODY.panel);
    const sw = sweepers[k];
    const period = sw ? sw.period : 2;
    const lead = 1.2 / period;
    city.beacons.push({ p: at(b, d, 8.05, -0.85), color: NEON.red, size: 1.1, period, phase: sw ? sw.phase + lead : k / lamps, duty: sw ? sw.duty + lead : 0.5 });
  }
  const face = turned(moved(b, 0, 10.9, -0.7), Math.PI);
  glyphLine(city, face, 9, 1.5, 6, NEON.amber, 2);
  icon(city, moved(face, -7, 0, 0), 1.6, ICON_CROSS, NEON.red, 2);
  icon(city, moved(face, 7, 0, 0), 1.6, ICON_CROSS, NEON.red, 2);
}

const probe = makeNearRoad();

/**
 * The street the cross traffic uses: a deck leading off each side of the road with glowing lane
 * dashes, ending at a depot wall with lit doorways. It stops short of any other road.
 */
export function crossStreet(city: City, p: Place, lanes: number, spacing: number): void {
  const { b } = p;
  const { flat, track } = city;
  const half = (lanes * spacing) / 2 + 2.5;
  for (const side of [-1, 1] as const) {
    const edge = (side < 0 ? p.left : p.right) + 1;
    let reach = 0;
    for (let d = 6; d <= 60; d += 6) {
      const q = at(b, side * (edge + d), 0, 0);
      nearestRoad(track, q[0], q[2], probe);
      if (probe.clearance < d + 0.5) break;
      reach = d;
    }
    reach -= 6;
    if (reach < 12) continue;
    const D = (d: number): number => side * (edge + d);
    flat.box(b, D(0), D(reach), -1.6, -0.25, -half, half, BODY.deck);
    for (const a of [-half, half]) flat.box(b, D(0), D(reach), -0.25, 0.5, a - 0.25, a + 0.25, a < 0 ? NEON.magenta : NEON.cyan, { neon: true, skipBottom: true });
    for (let lane = 0; lane < lanes; lane++) {
      const a = (lane - (lanes - 1) / 2) * spacing;
      for (let d = 2; d + 3 < reach; d += 7) flat.box(b, D(d), D(d + 3.2), -0.25, -0.15, a - 0.3, a + 0.3, NEON.amber, { neon: true, skipBottom: true });
      // holographic chevrons over each lane show which way its traffic runs
      const outward = lane % 2 === 0 ? side > 0 : side < 0;
      for (let d = 9; d + 6 < reach; d += 14) icon(city, turned(moved(b, D(d), 4.2, a), Math.PI), 2.6, ICON_CHEVRON, NEON.amber, lane, side > 0 ? !outward : outward);
    }
    // the depot the traffic comes from
    const wall = moved(b, D(reach), 0, 0);
    flat.box(wall, -1.2 * side, 5 * side, -1.6, 13, -half - 3, half + 3, BODY.dark);
    flat.box(wall, -1.45 * side, -1.2 * side, 11.4, 12.2, -half - 3, half + 3, side < 0 ? NEON.magenta : NEON.cyan, { neon: true });
    for (let lane = 0; lane < lanes; lane++) {
      const a = (lane - (lanes - 1) / 2) * spacing;
      const door = turned(moved(b, D(reach) - side * 1.35, 2.6, a), (-side * Math.PI) / 2);
      glyphCell(city, door, spacing * 0.78, 5.4, FILL_ROW, FILL_SCAN, scaled(NEON.cyan, 0.5), lane);
    }
    glyphLine(city, turned(moved(b, D(reach) - side * 1.35, 8.6, 0), (-side * Math.PI) / 2), half * 1.5, 2.4, 6, NEON.white);
    for (let d = 10; d < reach; d += 22) {
      const q = at(b, D(d), -1.6, 0);
      flat.box(uprightBasis(q, b.f), -1.3, 1.3, -(q[1] - city.floorY), 0, -1.3, 1.3, BODY.dark, { skipBottom: true, skipTop: true });
    }
    for (let d = 8; d <= reach + 8; d += 14) keepout(city, at(b, D(d), 0, 0), half + 9);
  }
}
