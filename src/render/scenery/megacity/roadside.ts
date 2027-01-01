/**
 * What follows the road all the way round: pylons under it, lamp masts beside it, holographic
 * chevrons on the outside of corners and hologram billboards a little further out.
 */
import { EDGE_WALL, SURF_GAP, SURF_TUNNEL } from '@/core/track';
import { scatterAlongRoad } from '../common/placement';
import { at, moved, turned } from './batch';
import {
  BODY,
  NEON,
  icon,
  inKeepout,
  keepout,
  makeNearRoad,
  nearestRoad,
  roadBasis,
  roadCrossing,
  uprightBasis,
  type City,
} from './city';
import { hologramBillboard } from './heights';
import { ICON_CHEVRON } from './textures';

const probe = makeNearRoad();

/**
 * Columns from the underside of the road down into the haze. They stand upright (the city has
 * one "down") and only under road that is the right way up; none where another road, a roof or a
 * set piece is underneath.
 */
export function pylons(city: City): void {
  const { track, flat } = city;
  for (const rb of track.ribbons) {
    if (rb.index !== 0) continue;
    const count = Math.max(1, Math.round(rb.length / 44));
    for (let k = 0; k < count; k++) {
      const s = ((k + 0.5) * rb.length) / count;
      const f = roadBasis(track, rb.index, s);
      if (f.b.u[1] < 0.85 || (f.surface & (SURF_TUNNEL | SURF_GAP)) !== 0) continue;
      if (inKeepout(city, f.b.o[0], f.b.o[2], 0)) continue;
      if (roadCrossing(track, f.b.o, 14, 3) < 0) continue;
      const w = Math.min(f.left, f.right) * 0.8;
      flat.box(f.b, -w, w, -2.1, -0.62, -1.6, 1.6, BODY.steel, { skipTop: true });
      flat.box(f.b, -w, w, -1.5, -1.1, -1.7, 1.7, NEON.magenta, {
        neon: true,
        skipTop: true,
        skipBottom: true,
      });
      const foot = at(f.b, 0, -2.1, 0);
      const column = uprightBasis(foot, f.b.f);
      flat.box(column, -1.7, 1.7, -(foot[1] - city.floorY), 0.2, -1.4, 1.4, BODY.dark, {
        skipBottom: true,
        skipTop: true,
      });
      flat.box(column, -1.8, 1.8, -9, -8.2, -1.5, 1.5, NEON.cyan, {
        neon: true,
        skipTop: true,
        skipBottom: true,
      });
    }
  }
}

/** Slim masts just outside the walls with a bar of light on top: rhythm for the sense of speed. */
export function lampMasts(city: City): void {
  const { track, flat } = city;
  const places = scatterAlongRoad(track, city.rng, {
    spacing: 34 / (0.6 + 0.4 * city.density),
    minOffset: 1.3,
    maxOffset: 1.3,
    margin: 0.9,
    jitter: 0,
    ribbons: 'main',
    filter: (_ribbon, _s, _side, surface) => (surface & (SURF_TUNNEL | SURF_GAP)) === 0,
  });
  for (const p of places) {
    const f = roadBasis(track, p.ribbon, p.s);
    if ((p.side < 0 ? f.edgeL : f.edgeR) !== EDGE_WALL) continue;
    if (nearestRoad(track, p.pos.x, p.pos.z, probe).clearance < 0.9 || inKeepout(city, p.pos.x, p.pos.z, -2))
      continue;
    const b = { o: [p.pos.x, p.pos.y, p.pos.z] as const, r: f.b.r, u: f.b.u, f: f.b.f };
    flat.box(b, -0.18, 0.18, -1.5, 9, -0.18, 0.18, BODY.light, { skipBottom: true });
    flat.box(b, -0.3, 0.3, 8.4, 9.3, -1.5, 1.5, p.side < 0 ? NEON.magenta : NEON.cyan, { neon: true });
  }
}

/** Holographic chevrons on the outside of every real corner, pointing the way round. */
export function cornerChevrons(city: City): void {
  const { track } = city;
  const rb = track.main;
  const spacing = 9 / (0.6 + 0.4 * city.density);
  for (let s = 0; s < rb.length; s += spacing) {
    const f = roadBasis(track, 0, s);
    if (Math.abs(f.curvature) < 0.018 || (f.surface & (SURF_TUNNEL | SURF_GAP)) !== 0) continue;
    const side = f.curvature > 0 ? -1 : 1;
    if ((side < 0 ? f.edgeL : f.edgeR) !== EDGE_WALL) continue;
    const d = side * ((side < 0 ? f.left : f.right) + 3.2);
    const q = at(f.b, d, 0, 0);
    if (nearestRoad(track, q[0], q[2], probe).clearance < 2.8 || inKeepout(city, q[0], q[2], -3)) continue;
    // faces back down the road; the picture points right, so mirror it in left-hand corners
    const panel = turned(moved(f.b, d, 3.1, 0), Math.PI);
    icon(
      city,
      panel,
      3.4,
      ICON_CHEVRON,
      f.curvature > 0 ? NEON.cyan : NEON.magenta,
      Math.floor(s / spacing),
      f.curvature > 0,
    );
  }
}

/** Free-standing hologram billboards beside the road, turned to face oncoming karts. */
export function roadsideHolograms(city: City): void {
  const { track, rng } = city;
  const places = scatterAlongRoad(track, rng, {
    spacing: 95 / city.density,
    minOffset: 9,
    maxOffset: 17,
    margin: 8.5,
    ribbons: 'main',
    filter: (_ribbon, _s, _side, surface) => (surface & SURF_TUNNEL) === 0,
  });
  for (const p of places) {
    const f = roadBasis(track, p.ribbon, p.s);
    // never on the inside of a corner, where it would stand between the kart and the exit
    if (f.curvature * p.side > 0.006) continue;
    if (nearestRoad(track, p.pos.x, p.pos.z, probe).clearance < 8.5 || inKeepout(city, p.pos.x, p.pos.z, 9))
      continue;
    const height = rng.range(7, 13);
    const centre = at(f.b, p.side * ((p.side < 0 ? f.left : f.right) + p.offset), height, 0);
    // three-quarters on to the traffic: readable on the way in, out of the way on the way past
    const facing = turned({ o: centre, r: f.b.r, u: f.b.u, f: f.b.f }, Math.PI - p.side * 0.9);
    hologramBillboard(city, facing, rng.range(11, 15), rng.range(5.5, 7.5));
    keepout(city, centre, 9);
  }
}
