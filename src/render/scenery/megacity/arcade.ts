/**
 * The arcade alley: the sign over its mouth, frames of lanterns and shop signs along it (all of
 * it above 7 m or outside the walls), and the block of shopfronts the alley bends round.
 */
import { EDGE_WALL } from '@/core/track';
import { at, moved, roundRect, scaled, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  NEON_LIST,
  glyphCell,
  glyphLine,
  halo,
  icon,
  keepout,
  makeNearRoad,
  nearestRoad,
  neonFrame,
  roadBasis,
  steam,
  uprightBasis,
  wantsHalo,
  type City,
} from './city';
import { koiProjector } from './transit';
import { walls } from './skyline';
import type { Place } from './street';
import { FILL_ROW, FILL_SCAN, ICON_ARROW_DOWN, ICON_DIAMOND } from './textures';

const probe = makeNearRoad();

/** Metres from every road (own included) at which a post may stand. */
const POST_ROOM = 0.45;

/** First spot beyond the edge on one side of the place where a post fits, or -1. */
function postSpot(city: City, p: Place, side: -1 | 1, from: number, to: number): number {
  for (let d = from; d <= to; d += 0.5) {
    const q = at(p.b, side * ((side < 0 ? p.left : p.right) + d), 0, 0);
    if (nearestRoad(city.track, q[0], q[2], probe).clearance >= POST_ROOM)
      return (side < 0 ? p.left : p.right) + d;
  }
  return -1;
}

/** A sign hung over the mouth of the alley from a post beside the road. Its underside is at 7.3 m. */
export function arcadeSign(city: City, p: Place): void {
  const { b } = p;
  const { flat } = city;
  let side: -1 | 1 = 1;
  let post = postSpot(city, p, 1, 0.8, 14);
  if (post < 0) {
    side = -1;
    post = postSpot(city, p, -1, 0.8, 14);
  }
  if (post < 0) return;
  const d = side * post;
  flat.box(b, d - 0.5, d + 0.5, -4, 11.6, -0.5, 0.5, BODY.steel, { skipBottom: true });
  flat.box(b, Math.min(d, -side * 4.5), Math.max(d, -side * 4.5), 10.6, 11.3, -0.4, 0.4, BODY.steel);
  flat.box(b, d - 0.55, d + 0.55, 1, 10, -0.55, 0.55, NEON.magenta, {
    neon: true,
    skipTop: true,
    skipBottom: true,
  });
  const panel = turned(moved(b, 0, 8.9, -0.1), Math.PI);
  flat.box(panel, -4.4, 4.4, -1.6, 1.7, -0.5, 0, BODY.panel);
  neonFrame(flat, panel, 8.4, 2.9, 0.3, NEON.magenta);
  glyphLine(city, moved(panel, 0, 0, 0.3), 7.6, 2.5, 5, NEON.white, 0);
  for (const k of [-1, 0, 1])
    icon(city, moved(panel, k * 2.6, 3.6, 0.3), 2.2, ICON_ARROW_DOWN, NEON.amber, 1);
}

/** Frames over the alley wherever it runs between its own walls: lanterns on the bar, signs above. */
export function arcadeAlley(city: City, ribbon: number): void {
  const { track, flat, rng } = city;
  const rb = track.ribbons[ribbon]!;
  const spacing = 11 / (0.55 + 0.45 * city.density);
  let k = 0;
  let previous: { b: Basis; dl: number; dr: number } | null = null;
  // pipes run along the outside of both walls, clipped to the frames' posts
  for (const side of [-1, 1] as const) {
    let run: V3[] = [];
    const flush = (): void => {
      if (run.length > 1) {
        flat.tube(run, 0.22, 5, BODY.light);
        flat.tube(run.map((q) => [q[0], q[1] + 0.5, q[2]] as V3), 0.12, 4, side < 0 ? NEON.magenta : NEON.cyan, true);
      }
      run = [];
    };
    for (let s = 2; s < rb.length - 2; s += 4) {
      const f = roadBasis(track, ribbon, s);
      const q = at(f.b, side * ((side < 0 ? f.left : f.right) + 0.75), 3.3, 0);
      if ((side < 0 ? f.edgeL : f.edgeR) !== EDGE_WALL || nearestRoad(track, q[0], q[2], probe).clearance < 0.45) flush();
      else run.push(q);
    }
    flush();
  }
  for (let s = spacing / 2; s < rb.length; s += spacing, k++) {
    const f = roadBasis(track, ribbon, s);
    if (f.edgeL !== EDGE_WALL || f.edgeR !== EDGE_WALL) {
      previous = null;
      continue;
    }
    const p: Place = { b: f.b, left: f.left, right: f.right };
    const dl = postSpot(city, p, -1, 0.8, 1.6);
    const dr = postSpot(city, p, 1, 0.8, 1.6);
    const { b } = p;
    const colors = [NEON_LIST[k % 3]!, NEON_LIST[(k + 1) % 3]!];
    for (const [d, side] of [
      [dl, -1],
      [dr, 1],
    ] as const) {
      if (d < 0) continue;
      flat.box(b, side * d - 0.22, side * d + 0.22, -1.2, 8.3, -0.22, 0.22, BODY.light, { skipBottom: true });
      // a shop sign down the outside of the post: a strip of letters, see-through from the road
      const outer = at(b, side * (d + 1.5), 0, 0);
      if (nearestRoad(track, outer[0], outer[2], probe).clearance < 0.2) continue;
      const blade = turned(moved(b, side * (d + 0.75), 5, 0), Math.PI);
      for (let j = 0; j < 3; j++)
        glyphLine(city, moved(blade, 0, (j - 1) * 1.5, 0), 1.2, 1.35, 1, colors[side < 0 ? 0 : 1]!, k);
    }
    // a food stall outside the wall wherever there is room for one: booth, awning, sign, steam
    for (const side of [-1, 1] as const) {
      if ((k + (side < 0 ? 0 : 1)) % 2 !== 0) continue;
      const edge = side < 0 ? p.left : p.right;
      const centre = at(b, side * (edge + 3), 0, 3.5);
      if (nearestRoad(track, centre[0], centre[2], probe).clearance < 2.9) continue;
      const stall: Basis = { o: centre, r: b.r, u: b.u, f: b.f };
      const tint = colors[side < 0 ? 0 : 1]!;
      flat.extrude(moved(stall, 0, -1.2, 0), roundRect(1.7, 1.9, 0.45, 1), 0, 3.9, BODY.steel, { grade: [0.5, 1.05] });
      flat.extrude(moved(stall, 0, 2.7, 0), roundRect(2.5, 2.6, 0.5, 1), 0, 0.9, scaled(tint, 0.42), { taper: 0.62 });
      flat.box(stall, -side * 1.75, -side * 1.95, 1.0, 1.25, -1.6, 1.6, tint, { neon: true });
      flat.box(stall, -side * 1.72, -side * 1.8, 1.4, 2.5, -1.3, 1.3, [0.95, 0.72, 0.4], { neon: true });
      glyphLine(city, turned(moved(stall, 0, 4.4, 0), (-side * Math.PI) / 2), 3.4, 1.3, 3, NEON.white, 200 + k, 2);
      steam(city, at(stall, 0, 3.7, 0), 1.9, [0.2, 0.2, 0.3]);
      if (wantsHalo(city)) halo(city, at(stall, -side * 1.9, 2, 0), 6, tint, 0.3);
    }
    if (dl < 0 || dr < 0) {
      previous = null;
      continue;
    }
    flat.box(b, -dl, dr, 7.7, 8.25, -0.2, 0.2, BODY.steel);
    const lanterns = 5;
    for (let j = 0; j < lanterns; j++) {
      const d = -dl + ((dl + dr) * (j + 0.5)) / lanterns;
      // paper lanterns: round, ribbed, swinging a little on the bar
      flat.withAux([rng.next(), 12, 0.07], () => {
        flat.ball(moved(b, d, 7.42, 0), 0.4, 6, 3, j % 2 === 0 ? colors[0]! : colors[1]!, { neon: true, flatten: 0.8 });
        flat.box(b, d - 0.12, d + 0.12, 7.08, 7.16, -0.12, 0.12, BODY.dark);
      });
    }
    // strings of small lanterns from the last frame to this one, sagging between them
    if (previous) {
      for (const third of [0.25, 0.75]) {
        const a0 = at(previous.b, -previous.dl + (previous.dl + previous.dr) * third, 8.75, 0);
        const a1 = at(b, -dl + (dl + dr) * third, 8.75, 0);
        const cable: V3[] = [];
        for (let j = 0; j <= 6; j++) {
          const t = j / 6;
          cable.push([
            a0[0] + (a1[0] - a0[0]) * t,
            a0[1] + (a1[1] - a0[1]) * t - Math.sin(Math.PI * t) * 0.55,
            a0[2] + (a1[2] - a0[2]) * t,
          ]);
        }
        flat.tube(cable, 0.05, 3, BODY.panel);
        for (let j = 1; j < 6; j++) {
          const q = cable[j]!;
          const tint = NEON_LIST[(j + k) % 3]!;
          flat.withAux([rng.next(), 12, 0.1], () =>
            flat.ball({ o: [q[0], q[1] - 0.42, q[2]], r: b.r, u: b.u, f: b.f }, 0.26, 5, 2, tint, { neon: true, flatten: 1.25 }),
          );
        }
      }
    }
    previous = { b, dl, dr };
    if (k % 2 === 0) {
      const panel = turned(moved(b, rng.range(-1, 1), 9.6, 0), Math.PI);
      flat.box(panel, -2.9, 2.9, -1.1, 1.1, -0.15, 0.15, BODY.panel);
      neonFrame(flat, moved(panel, 0, 0, 0.1), 5.6, 2, 0.22, colors[0]!);
      glyphLine(city, moved(panel, 0, 0, 0.35), 5, 1.7, 4, NEON.white, k);
    } else {
      icon(city, turned(moved(b, 0, 9.6, 0), Math.PI), 2.4, ICON_DIAMOND, colors[1]!, k);
    }
  }
}

/**
 * The block inside the alley's bend: a ring of low shopfronts under an awning of light and a
 * slim tower with hologram panels. Kept narrow so the exit of the bend stays in view.
 */
export function arcadeCore(city: City, ribbon: number, s: number): void {
  const { track, flat } = city;
  const f = roadBasis(track, ribbon, s);
  if (Math.abs(f.curvature) < 0.02) return;
  const turn = 1 / f.curvature;
  const room = Math.abs(turn) - (turn > 0 ? f.right : f.left) - 2.2;
  if (room < 6) return;
  const c = at(f.b, turn, 0, 0);
  if (nearestRoad(track, c[0], c[2], probe).clearance < room) return;
  const ground = uprightBasis([c[0], city.floorY, c[2]], f.b.f);
  const level = c[1] - city.floorY;
  const sides = 12;
  const radius = Math.min(room, 12);
  flat.prism(ground, radius, radius, 0, level + 3.4, sides, BODY.dark);
  flat.prism(ground, radius + 0.5, radius + 0.5, level + 3.0, level + 3.5, sides, NEON.magenta, true, false);
  flat.prism(ground, radius + 0.15, radius + 0.15, level + 0.1, level + 0.35, sides, NEON.cyan, true, false);
  for (let k = 0; k < sides; k++) {
    const a = ((k + 0.5) / sides) * Math.PI * 2;
    const out: V3 = [
      ground.r[0] * Math.cos(a) + ground.f[0] * Math.sin(a),
      0,
      ground.r[2] * Math.cos(a) + ground.f[2] * Math.sin(a),
    ];
    const reach = radius * Math.cos(Math.PI / sides) + 0.15;
    const shop = uprightBasis([c[0] + out[0] * reach, c[1] + 1.7, c[2] + out[2] * reach], out);
    const color = NEON_LIST[k % 3]!;
    glyphCell(city, shop, 4.6, 2.3, FILL_ROW, FILL_SCAN, scaled(color, 0.3), k);
    glyphLine(city, moved(shop, 0, 0, 0.1), 4, 1.5, 3, NEON.white, k);
  }
  const shaft = Math.min(6, radius * 0.55);
  const tower = moved(ground, 0, level + 3.4, 0);
  walls(city, tower, shaft, shaft, 0, 52, [1.2, 0.9, 1.25]);
  flat.quad(
    at(tower, -shaft, 52, -shaft),
    at(tower, shaft, 52, -shaft),
    at(tower, shaft, 52, shaft),
    at(tower, -shaft, 52, shaft),
    BODY.roof,
    false,
    [0, 1, 0],
  );
  flat.box(tower, -shaft - 0.25, shaft + 0.25, 50, 51, -shaft - 0.25, shaft + 0.25, NEON.amber, {
    neon: true,
    skipTop: true,
    skipBottom: true,
  });
  for (let k = 0; k < 4; k++) {
    const panel = turned(moved(tower, 0, 13, 0), (k * Math.PI) / 2);
    const face = moved(panel, 0, 0, shaft + 0.6);
    flat.box(face, -shaft, shaft, -3.4, 3.4, -0.4, 0, BODY.panel);
    neonFrame(flat, face, shaft * 2 - 0.8, 6, 0.3, NEON_LIST[k % 3]!);
    glyphLine(city, moved(face, 0, 0, 0.3), shaft * 1.7, 4.6, 2, NEON.white, k);
  }
  // the roof is the projector of the great hologram that swims round this tower
  city.hero = { x: c[0], y: c[1] + 3.4 + 52, z: c[2] };
  koiProjector(city, moved(tower, 0, 52, 0), shaft * 0.75);
  keepout(city, c, radius + 14);
}
