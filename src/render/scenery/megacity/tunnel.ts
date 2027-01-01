/**
 * The underpass: the frames round a tunnel's mouths and the building the tunnel runs through.
 * The renderer draws the tube itself; this dresses its outside.
 */
import { SURF_TUNNEL, type TrackRuntime } from '@/core/track';
import { at, moved, turned } from './batch';
import { BODY, NEON, glyphLine, icon, keepout, neonFrame, roadBasis, roadCrossing, type City } from './city';
import { band, walls } from './skyline';
import type { Place } from './street';
import { ICON_ARROW_DOWN } from './textures';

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
  for (let k = 0; k < n; k++)
    icon(city, moved(face, (k - (n - 1) / 2) * 3.2, 0, 0), 1.5, ICON_ARROW_DOWN, NEON.amber, 2);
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
    flat.quad(
      at(base, -hx, rise, -hz),
      at(base, hx, rise, -hz),
      at(base, hx, rise, hz),
      at(base, -hx, rise, hz),
      BODY.roof,
      false,
      base.u,
    );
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
