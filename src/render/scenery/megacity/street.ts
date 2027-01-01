/**
 * Set pieces at street level: the finish arch and grandstands, the signal gantry and the cross
 * street. Each takes a place on the road (its frame and widths) so it can be hung on any tag or
 * prop.
 */
import type { SweeperRuntime, TrackRuntime } from '@/core/track';
import { at, moved, polygon, roundRect, scaled, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  glyphCell,
  glyphLine,
  halo,
  icon,
  keepout,
  makeNearRoad,
  pictogram,
  wantsHalo,
  nearestRoad,
  neonFrame,
  roadBasis,
  uprightBasis,
  type City,
} from './city';
import { tank, vent } from './rooftops';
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
    // a rounded leg on a flared foot, with a collar where the arch springs from it
    flat.extrude(moved(b, d, -6, 0), roundRect(1.25, 1.45, 0.5, 2), 0, 19.4, BODY.steel, { grade: [0.45, 1.05] });
    flat.extrude(moved(b, d, -0.3, 0), roundRect(1.8, 2.0, 0.7, 2), 0, 1.1, BODY.light, { taper: 0.8 });
    flat.extrude(moved(b, d, 9.6, 0), roundRect(1.5, 1.7, 0.6, 2), 0, 0.8, BODY.light);
    flat.box(b, d - 0.22, d + 0.22, 0.9, 9.6, -1.62, 1.62, color, { neon: true });
    if (wantsHalo(city)) halo(city, at(b, d, 8, -1.8), 9, color, 0.25);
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
    for (const a of [-0.5, 0.5])
      flat.quad(
        at(b, d0, h0, a),
        at(b, d1, h1, a),
        at(b, d1, h1 + 0.9, a),
        at(b, d0, h0 + 0.9, a),
        color,
        true,
        scaled(b.f, a),
      );
    flat.quad(
      at(b, d0, h0 + 0.9, -0.5),
      at(b, d1, h1 + 0.9, -0.5),
      at(b, d1, h1 + 0.9, 0.5),
      at(b, d0, h0 + 0.9, 0.5),
      color,
      true,
      b.u,
    );
    flat.quad(
      at(b, d0, h0, -0.5),
      at(b, d1, h1, -0.5),
      at(b, d1, h1, 0.5),
      at(b, d0, h0, 0.5),
      color,
      true,
      scaled(b.u, -1),
    );
  }
  // banner: facing the karts that come up the straight
  const banner = turned(moved(b, (dl + dr) / 2, 15.6, 0), Math.PI);
  const width = (dr - dl) * 0.62;
  glyphCell(city, banner, width * 1.08, 3.6, FILL_ROW, FILL_SCAN, scaled(NEON.cyan, 0.16), 0);
  glyphLine(city, moved(banner, 0, 0, 0.2), width, 3, 6, NEON.white, 0);
  for (let k = -3; k <= 3; k++)
    icon(city, turned(moved(b, k * 2.4, 12.1, -1.5), Math.PI), 1.5, ICON_ARROW_DOWN, NEON.amber, 1);
  keepout(city, at(b, dl - 2, 0, 0), 9, true);
  keepout(city, at(b, dr + 2, 0, 0), 9, true);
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
  flat.box(b, side * front, side * back, -9, 0.9, -half, half, BODY.dark, {
    skipBottom: true,
    skipTop: true,
  });
  for (let k = 0; k < tiers; k++) {
    flat.box(
      b,
      side * (front + k * depth),
      side * back,
      0.9 + k * rise,
      0.9 + (k + 1) * rise,
      -half,
      half,
      k % 2 === 0 ? BODY.steel : BODY.roof,
      { skipBottom: true },
    );
    const spacing = 0.85 / (0.45 + 0.55 * city.density);
    for (let a = -half + 0.8; a < half - 0.8; a += spacing) {
      if (rng.chance(0.2)) continue;
      const q = at(
        b,
        side * (front + (k + 0.5) * depth + rng.range(-0.5, 0.5)),
        0.9 + (k + 1) * rise + rng.range(0.42, 0.7),
        a + rng.range(-0.3, 0.3),
      );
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
  // the back of a stand is what the rest of the city sees: give it a sign of its own
  const rear = turned(moved(b, side * (back + 0.1), 7.4, 0), (side * Math.PI) / 2);
  neonFrame(flat, rear, length * 0.8, 6, 0.4, accent);
  glyphLine(city, moved(rear, 0, 0, 0.3), length * 0.7, 4.2, 6, NEON.white);
  flat.box(b, side * back, side * (back + 0.25), -0.6, 0.1, -half, half, accent, { neon: true });
  for (const a of [-half + 0.4, half - 0.4])
    flat.box(b, side * (front + 1), side * (front + 1.6), 0.9, 12.6, a - 0.3, a + 0.3, BODY.light, {
      skipBottom: true,
    });
  flat.box(b, side * (front - 0.6), side * (back + 0.8), 12.6, 13.3, -half - 0.8, half + 0.8, BODY.steel);
  flat.box(b, side * (front - 0.9), side * (front - 0.6), 12.5, 13.4, -half - 0.8, half + 0.8, accent, {
    neon: true,
  });
  // flags along the canopy: each is three strips of cloth, the outer ones swinging wider
  for (let a = -half + 2, k = 0; a <= half - 2; a += 6, k++) {
    const pole = moved(b, side * (front - 0.2), 13.3, a);
    flat.extrude(pole, polygon(0.14, 4), 0, 4.6, BODY.light, { taper: 0.6 });
    const cloth = scaled(k % 2 === 0 ? accent : NEON.amber, 0.5);
    for (let j = 0; j < 3; j++)
      flat.withAux([k * 0.13, 12, 0.06 + j * 0.12], () =>
        flat.box(pole, -0.05, 0.05, 2.9, 4.4, 0.15 + j * 0.75, 0.15 + (j + 1) * 0.75, cloth),
      );
  }
  // the big screen on the canopy: a hologram in a chunky housing, looking down at the road
  const screen = turned(moved(b, side * (back - 2.2), 17, 0), (-side * Math.PI) / 2);
  const wide = length * 0.5;
  flat.extrude(
    { o: at(screen, 0, 0, -0.9), r: screen.r, u: screen.f, f: screen.u },
    roundRect(wide / 2 + 0.7, 3.2, 0.9, 2),
    0,
    0.8,
    BODY.panel,
  );
  for (const a of [-wide * 0.35, wide * 0.35])
    flat.box(screen, a - 0.3, a + 0.3, -3.8, -3, -0.8, -0.2, BODY.steel);
  flat.withAux([0.2, 3, 0], () => neonFrame(flat, moved(screen, 0, 0, 0.1), wide, 5.2, 0.3, accent));
  pictogram(city, moved(screen, 0, 0, 0.25), wide, 5.2, 8, scaled(accent, 0.5), side < 0 ? 50 : 51);
  pictogram(city, moved(screen, -wide * 0.28, 0, 0.35), 4.6, 4.6, side < 0 ? 5 : 6, NEON.white, side < 0 ? 50 : 51);
  pictogram(city, moved(screen, wide * 0.2, 0.9, 0.35), wide * 0.5, 2.2, 7, NEON.amber, side < 0 ? 50 : 51, side < 0);
  glyphLine(city, moved(screen, wide * 0.2, -1.5, 0.35), wide * 0.5, 1.5, 5, accent, side < 0 ? 50 : 51, 3, 1);
  if (wantsHalo(city)) halo(city, at(screen, 0, 0, 0.5), wide * 1.2, accent, 0.18);
  // camera drones hanging over the crowd
  const drones = city.quality === 'low' ? 1 : 3;
  for (let k = 0; k < drones; k++) {
    const d = uprightBasis(at(b, side * (front + 1.5 + k * 2.5), 9.5 + k * 0.9, (k - 1) * half * 0.55), b.f);
    flat.withAux([rng.next(), 13, 0.8], () => {
      flat.ball(d, 0.75, 6, 3, BODY.light, { flatten: 0.6 });
      for (const [x, z] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        flat.box(d, Math.min(0, x * 0.95), Math.max(0, x * 0.95), 0.05, 0.2, z * 0.95 - 0.07, z * 0.95 + 0.07, BODY.steel);
        flat.extrude(moved(d, x * 0.95, 0.2, z * 0.95), polygon(0.55, 6), 0, 0.12, BODY.roof);
      }
      flat.box(d, -0.25, 0.25, -0.6, -0.38, 0.25, 0.6, side < 0 ? NEON.red : NEON.cyan, { neon: true });
    });
  }
  for (const a of [-half * 0.55, 0, half * 0.55])
    keepout(city, at(b, side * (front + back) * 0.5, 0, a), half * 0.5 + 8, true);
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
  for (const d of [dl, dr]) {
    flat.extrude(moved(b, d, -4, 0), roundRect(0.6, 0.6, 0.25, 1), 0, 14, BODY.steel, { grade: [0.5, 1.05] });
    flat.extrude(moved(b, d, -0.2, 0), roundRect(0.95, 0.95, 0.35, 1), 0, 0.9, BODY.light, { taper: 0.75 });
    // a knuckle where the beam sits on the leg, a lit collar half-way up and a cap on top
    flat.ball(moved(b, d, 9.45, 0), 1.05, 8, 4, BODY.light);
    flat.torus(moved(b, d, 0, 0), 0.78, 0.15, 5.4, 10, 4, d < 0 ? NEON.magenta : NEON.cyan, true);
    flat.lathe(moved(b, d, 10, 0), [[0.7, 0], [0.55, 0.5], [0, 0.75]], 8, BODY.roof);
  }
  flat.extrude(
    { o: at(b, dl - 0.55, 9.45, 0), r: b.f, u: b.r, f: b.u },
    roundRect(0.6, 0.55, 0.22, 1),
    0,
    dr - dl + 1.1,
    BODY.dark,
    { capBottom: true, grade: [1, 1] },
  );
  flat.box(b, dl, dr, 8.75, 8.9, -0.3, 0.3, NEON.amber, { neon: true });
  const lamps = Math.max(3, sweepers.length);
  for (let k = 0; k < lamps; k++) {
    const d = (k - (lamps - 1) / 2) * 5;
    flat.extrude(
      { o: at(b, d, 8.05, 0.5), r: b.r, u: scaled(b.f, -1), f: b.u },
      roundRect(0.95, 0.85, 0.35, 2),
      0,
      1.2,
      BODY.panel,
      { grade: [1, 1] },
    );
    // a fat rim round the lens and a hanger up to the beam
    flat.torus({ o: at(b, d, 8.05, -0.7), r: b.r, u: scaled(b.f, -1), f: b.u }, 0.78, 0.13, 0, 10, 4, BODY.light);
    flat.box(b, d - 0.18, d + 0.18, 8.85, 9.1, -0.18, 0.18, BODY.steel);
    if (wantsHalo(city)) halo(city, at(b, d, 8.05, -1), 3.2, NEON.red, 0.3);
    const sw = sweepers[k];
    const period = sw ? sw.period : 2;
    const lead = 1.2 / period;
    city.beacons.push({
      p: at(b, d, 8.05, -0.85),
      color: NEON.red,
      size: 0.62,
      period,
      phase: sw ? sw.phase + lead : k / lamps,
      duty: sw ? sw.duty + lead : 0.5,
    });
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
    for (const a of [-half, half])
      flat.box(b, D(0), D(reach), -0.25, 0.5, a - 0.25, a + 0.25, a < 0 ? NEON.magenta : NEON.cyan, {
        neon: true,
        skipBottom: true,
      });
    for (let lane = 0; lane < lanes; lane++) {
      const a = (lane - (lanes - 1) / 2) * spacing;
      for (let d = 2; d + 3 < reach; d += 7)
        flat.box(b, D(d), D(d + 3.2), -0.25, -0.15, a - 0.3, a + 0.3, NEON.amber, {
          neon: true,
          skipBottom: true,
        });
      // holographic chevrons over each lane show which way its traffic runs
      const outward = lane % 2 === 0 ? side > 0 : side < 0;
      for (let d = 9; d + 6 < reach; d += 14)
        icon(
          city,
          turned(moved(b, D(d), 4.2, a), Math.PI),
          2.6,
          ICON_CHEVRON,
          NEON.amber,
          lane,
          side > 0 ? !outward : outward,
        );
    }
    // the depot the traffic comes from
    const wall = moved(b, D(reach), 0, 0);
    flat.box(wall, -1.2 * side, 5 * side, -1.6, 13, -half - 3, half + 3, BODY.dark);
    flat.box(
      wall,
      -1.45 * side,
      -1.2 * side,
      11.4,
      12.2,
      -half - 3,
      half + 3,
      side < 0 ? NEON.magenta : NEON.cyan,
      { neon: true },
    );
    for (let lane = 0; lane < lanes; lane++) {
      const a = (lane - (lanes - 1) / 2) * spacing;
      const door = turned(moved(b, D(reach) - side * 1.35, 2.6, a), (-side * Math.PI) / 2);
      glyphCell(city, door, spacing * 0.78, 5.4, FILL_ROW, FILL_SCAN, scaled(NEON.cyan, 0.5), lane);
      // each doorway has a frame you could knock on: two jambs, a lintel with a lit lip, a hood
      const w = spacing * 0.39;
      const near = D(reach) - side * 1.2;
      const proud = D(reach) - side * 2.1;
      for (const j of [-1, 1]) flat.box(b, near, proud, -0.25, 5.7, a + j * w, a + j * (w + 0.5), BODY.light);
      flat.box(b, near, proud, 5.45, 6.2, a - w - 0.5, a + w + 0.5, BODY.light);
      flat.box(b, proud, proud - side * 0.08, 5.5, 5.68, a - w, a + w, NEON.amber, { neon: true });
      flat.box(b, near, D(reach) - side * 2.9, 6.2, 6.45, a - w - 0.8, a + w + 0.8, BODY.roof);
    }
    // the depot's roof: a parapet, a tank and vents, so its top edge is not a ruled line
    flat.box(wall, -1.5 * side, 5.2 * side, 13, 13.6, -half - 3.3, half + 3.3, BODY.steel);
    tank(city, moved(wall, 2 * side, 13.6, 0), 1.7, 2.6);
    for (const j of [-1, 1]) vent(city, moved(wall, 2 * side, 13.6, j * (half * 0.62)), 2.2, 1.8, 1.6);
    // bollards with lit caps line both kerbs of the street
    for (let d = 5; d + 2 < reach; d += city.quality === 'low' ? 14 : 7)
      for (const j of [-1, 1]) {
        const post = moved(b, D(d), -0.25, j * (half - 0.9));
        flat.lathe(post, [[0.34, 0], [0.34, 0.85], [0.24, 1.1], [0, 1.22]], 6, BODY.light);
        flat.prism(post, 0.36, 0.36, 0.6, 0.78, 6, j < 0 ? NEON.magenta : NEON.cyan, true, false);
      }
    glyphLine(
      city,
      turned(moved(b, D(reach) - side * 1.35, 8.6, 0), (-side * Math.PI) / 2),
      half * 1.5,
      2.4,
      6,
      NEON.white,
    );
    for (let d = 10; d < reach; d += 22) {
      const q = at(b, D(d), -1.6, 0);
      flat.box(uprightBasis(q, b.f), -1.3, 1.3, -(q[1] - city.floorY), 0, -1.3, 1.3, BODY.dark, {
        skipBottom: true,
        skipTop: true,
      });
    }
    for (let d = 8; d <= reach + 8; d += 14) keepout(city, at(b, D(d), 0, 0), half + 9, true);
  }
}
