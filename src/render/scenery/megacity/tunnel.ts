/**
 * The underpass: the frames round a tunnel's mouths and the building the tunnel runs through.
 * The renderer draws the tube itself; this dresses its outside.
 */
import { SURF_TUNNEL, type TrackRuntime } from '@/core/track';
import { ROAD_CLEAR_HEIGHT, roadClearance } from '../common/placement';
import { at, moved, polygon, turned, type Basis } from './batch';
import {
  BODY,
  NEON,
  glyphLine,
  keepout,
  neonFrame,
  roadBasis,
  roadCrossing,
  steam,
  type City,
} from './city';
import { band, walls } from './skyline';

/**
 * How high above the road frame a slab spanning the road must start at this stretch so that no
 * part of its underside dips into the driving corridor: measured against the road as built
 * (slope, banking and every other ribbon), not assumed. Infinity when nothing fits below `limit`.
 */
function lidHeight(city: City, b: Basis, left: number, right: number, half: number, limit: number): number {
  const along = Math.max(2, Math.ceil(half / 1.5));
  for (let h = 6.75; h <= limit; h += 0.25) {
    let clear = true;
    for (let i = -along; i <= along && clear; i++)
      for (let k = 0; k <= 6 && clear; k++) {
        const a = (half * i) / along;
        const p = at(b, -left + ((left + right) * k) / 6, h, a);
        if (roadClearance(city.track, p[0], p[1], p[2], ROAD_CLEAR_HEIGHT - 0.35, -0.4) < 0) clear = false;
      }
    if (clear) return h;
  }
  return Infinity;
}

/**
 * The building a tunnel runs through: a dark podium round the tube and a windowed tower on top
 * wherever no other road passes overhead. Built from the track's own tunnel flags.
 */
export function tunnelBuilding(
  city: City,
  ribbon: number,
  s0: number,
  s1: number,
  flank = 12,
  rise = 58,
): void {
  const { track, flat } = city;
  const chunk = 6;
  const count = Math.max(1, Math.round((s1 - s0) / chunk));
  const step = (s1 - s0) / count;
  let open0 = -1;
  const tower = (from: number, to: number): void => {
    const f = roadBasis(track, ribbon, (from + to) / 2);
    const base = moved(f.b, (f.right - f.left) / 2, 0, 0);
    const hx = (f.left + f.right) / 2 + 0.6 + flank;
    const hz = (to - from) / 2;
    // the block starts where its underside is clear of the road all the way along, as built
    const foot = lidHeight(city, base, hx, hx, hz, rise - 20);
    if (foot === Infinity) return;
    walls(city, base, hx, hz, foot, rise, [0.9, 1.0, 1.3]);
    flat.quad(
      at(base, -hx, rise, -hz),
      at(base, hx, rise, -hz),
      at(base, hx, rise, hz),
      at(base, -hx, rise, hz),
      BODY.roof,
      false,
      base.u,
    );
    band(city, base, hx, hz, foot, 1, NEON.magenta);
    band(city, base, hx, hz, rise - 1.6, 1, NEON.cyan);
    // a billboard over each mouth
    for (const end of [-1, 1] as const) {
      const panel = turned(moved(base, 0, 19, end * (hz + 0.4)), end < 0 ? Math.PI : 0);
      flat.box(panel, -12, 12, -5.6, 5.6, -0.5, 0, BODY.panel);
      neonFrame(flat, panel, 23, 10.2, 0.5, NEON.amber);
      glyphLine(city, moved(panel, 0, 1.2, 0.3), 19, 5, 4, NEON.white, 1);
      glyphLine(city, moved(panel, 0, -3.2, 0.3), 14, 1.8, 7, NEON.cyan, 1);
    }
    // the roof: a parapet, and the tunnel's lungs - fat vent rings breathing steam
    flat.box(base, -hx, hx, rise, rise + 0.9, -hz, -hz + 0.6, BODY.steel);
    flat.box(base, -hx, hx, rise, rise + 0.9, hz - 0.6, hz, BODY.steel);
    const vents = Math.max(1, Math.round((hz * 2) / 26));
    for (let k = 0; k < vents; k++) {
      const spot = moved(base, (k % 2 === 0 ? -1 : 1) * hx * 0.35, rise, ((k + 0.5) / vents - 0.5) * hz * 1.7);
      flat.extrude(spot, polygon(4.2, 10), 0, 2.2, BODY.steel, { taper: 0.85 });
      flat.torus(spot, 3.7, 1.1, 2.6, 12, 5, BODY.light);
      flat.withAux([k * 0.3, 3, 0], () => flat.torus(spot, 3.7, 0.3, 3.8, 12, 3, NEON.cyan, true));
      steam(city, at(spot, 0, 3, 0), 7);
    }
    city.beacons.push({
      p: at(base, 0, rise + 2, 0),
      color: NEON.red,
      size: 2.4,
      period: 2.2,
      phase: 0,
      duty: 0.5,
    });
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
    // the plinth stands a little proud of the block above and laps over its foot
    const top = Math.min(cap, 9.6);
    const wide = flank + 0.7;
    if (top > 1) {
      flat.box(f.b, -(L + wide), -L, -drop, top, -step / 2, step / 2, BODY.dark, { skipBottom: true });
      flat.box(f.b, R, R + wide, -drop, top, -step / 2, step / 2, BODY.dark, { skipBottom: true });
      // the slab over the road re-checks itself against the road before it is built
      const under = lidHeight(city, f.b, L, R, step / 2, top - 0.4);
      if (under < Infinity) flat.box(f.b, -L, R, under, Math.max(top, under + 0.6), -step / 2, step / 2, BODY.dark);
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
