/**
 * What follows the road all the way round: pylons under it, lamp masts beside it, holographic
 * chevrons on the outside of corners and hologram billboards a little further out.
 */
import { EDGE_WALL, SURF_GAP, SURF_TUNNEL } from '@/core/track';
import { scatterAlongRoad } from '../common/placement';
import { at, moved, polygon, roundRect, scaled, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  NEON_LIST,
  glyphLine,
  halo,
  icon,
  inKeepout,
  keepout,
  lightPool,
  steam,
  wantsHalo,
  makeNearRoad,
  nearestRoad,
  roadBasis,
  roadCrossing,
  uprightBasis,
  type City,
} from './city';
import { hologramBillboard } from './heights';
import { shuttle, vent } from './rooftops';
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
      const drop = foot[1] - city.floorY;
      // a rounded column that flares into a head under the road, with a lit collar
      const section = roundRect(1.7, 1.4, 0.55, city.quality === 'low' ? 1 : 2);
      flat.extrude(moved(column, 0, -drop, 0), section, 0, drop - 3.4, BODY.dark, { capTop: false, grade: [0.2, 1] });
      flat.extrude(moved(column, 0, -3.4, 0), section, 0, 3.6, BODY.steel, { taper: Math.min(2.4, (w * 0.9) / 1.7), capTop: false });
      flat.withAux([k * 0.21, 3, 0], () =>
        flat.extrude(moved(column, 0, -9, 0), roundRect(1.82, 1.52, 0.6, 1), 0, 0.8, NEON.cyan, { neon: true, capTop: false }),
      );
    }
  }
}

/**
 * Lamp masts just outside the walls: a tapered pole on a foot with a hooded lamp, and strings of
 * lanterns from mast to mast where the run between them stays clear of the road. Rhythm for the
 * sense of speed.
 */
export function lampMasts(city: City): void {
  const { track, flat, rng } = city;
  const places = scatterAlongRoad(track, city.rng, {
    spacing: 34 / (0.6 + 0.4 * city.density),
    minOffset: 1.3,
    maxOffset: 1.3,
    margin: 0.9,
    jitter: 0,
    ribbons: 'main',
    filter: (_ribbon, _s, _side, surface) => (surface & (SURF_TUNNEL | SURF_GAP)) === 0,
  });
  const last: Array<{ top: V3; s: number } | null> = [null, null];
  for (const p of places) {
    const f = roadBasis(track, p.ribbon, p.s);
    if ((p.side < 0 ? f.edgeL : f.edgeR) !== EDGE_WALL) continue;
    if (nearestRoad(track, p.pos.x, p.pos.z, probe).clearance < 0.9 || inKeepout(city, p.pos.x, p.pos.z, -2))
      continue;
    const b: Basis = { o: [p.pos.x, p.pos.y, p.pos.z], r: f.b.r, u: f.b.u, f: f.b.f };
    const color = p.side < 0 ? NEON.magenta : NEON.cyan;
    flat.extrude(moved(b, 0, -1.5, 0), polygon(0.42, 5), 0, 2.1, BODY.steel, { taper: 0.6 });
    flat.extrude(moved(b, 0, 0.6, 0), polygon(0.22, 5), 0, 8.1, BODY.light, { taper: 0.7, capTop: false });
    // the lamp: a bar of light under a rounded hood
    flat.extrude(moved(b, 0, 8.7, 0), roundRect(0.5, 1.7, 0.4, 1), 0, 0.35, BODY.steel, { taper: 0.75 });
    flat.box(b, -0.3, 0.3, 8.25, 8.7, -1.5, 1.5, color, { neon: true });
    if (wantsHalo(city)) halo(city, at(b, 0, 8.5, 0), 6.5, color, 0.32);
    // lanterns strung from the last mast on this side to this one
    const slot = p.side < 0 ? 0 : 1;
    const top = at(b, 0, 8.1, 0);
    const from = last[slot];
    last[slot] = { top, s: p.s };
    if (!from || Math.abs(p.s - from.s) > 60) continue;
    const cable: V3[] = [];
    let clear = true;
    for (let j = 0; j <= 8 && clear; j++) {
      const t = j / 8;
      const q: V3 = [
        from.top[0] + (top[0] - from.top[0]) * t,
        from.top[1] + (top[1] - from.top[1]) * t - Math.sin(Math.PI * t) * 1.5,
        from.top[2] + (top[2] - from.top[2]) * t,
      ];
      if (nearestRoad(track, q[0], q[2], probe).clearance < 0.7 || inKeepout(city, q[0], q[2], -2)) clear = false;
      cable.push(q);
    }
    if (!clear) continue;
    flat.tube(cable, 0.05, 3, BODY.panel);
    // Low keeps the strings with three lanterns each: they are what sways beside the road
    for (let j = city.quality === 'low' ? 2 : 1; j < 8; j += city.quality === 'high' ? 1 : 2) {
      const q = cable[j]!;
      const tint = NEON_LIST[(j + slot) % 3]!;
      flat.withAux([rng.next(), 12, 0.12], () =>
        flat.ball({ o: [q[0], q[1] - 0.5, q[2]], r: b.r, u: [0, 1, 0], f: b.f }, 0.3, city.quality === 'low' ? 4 : 5, 2, tint, { neon: true, flatten: 1.2 }),
      );
    }
  }
}

/**
 * Street life on decks bracketed to the outside of the straights: a kiosk under an awning with a
 * vending machine and a steaming vent, a rank of parked hover-cars, or a row of shopfronts. Low
 * things, well beyond the wall, never on a bend.
 */
export function roadsideDecks(city: City): void {
  const { track, flat, rng } = city;
  const places = scatterAlongRoad(track, rng, {
    spacing: (city.quality === 'high' ? 46 : 64) / (0.5 + 0.5 * city.density),
    minOffset: 2.4,
    maxOffset: 2.4,
    margin: 2,
    jitter: 0.3,
    ribbons: 'main',
    filter: (_ribbon, _s, _side, surface) => (surface & (SURF_TUNNEL | SURF_GAP)) === 0,
  });
  let n = 0;
  for (const p of places) {
    const f = roadBasis(track, p.ribbon, p.s);
    if (Math.abs(f.curvature) > 0.006 || f.b.u[1] < 0.97) continue;
    if ((p.side < 0 ? f.edgeL : f.edgeR) !== EDGE_WALL) continue;
    const edge = p.side < 0 ? f.left : f.right;
    const D = (d: number): number => p.side * (edge + d);
    // the whole deck is measured against every road before anything is built on it
    let clear = true;
    for (const d of [2.2, 6, 10.5])
      for (const a of [-8, 0, 8]) {
        const q = at(f.b, D(d), 0, a);
        if (nearestRoad(track, q[0], q[2], probe).clearance < d - 0.6 || inKeepout(city, q[0], q[2], 1)) clear = false;
      }
    if (!clear) continue;
    const deck: Basis = { o: at(f.b, D(6.2), -0.35, 0), r: f.b.r, u: f.b.u, f: f.b.f };
    const out = p.side;
    flat.extrude(moved(deck, 0, -0.9, 0), roundRect(4.2, 7.6, 1.2, 2), 0, 0.9, BODY.deck, { grade: [0.6, 1] });
    // brackets back to the road and a column down into the haze
    for (const a of [-5, 5]) flat.box(deck, -out * 4.2, -out * 6.4, -0.8, -0.3, a - 0.4, a + 0.4, BODY.steel);
    const foot = at(deck, 0, -0.9, 0);
    flat.extrude(uprightBasis([foot[0], city.floorY, foot[2]], f.b.f), polygon(1.3, 6), 0, foot[1] - city.floorY, BODY.dark, {
      taper: 0.7,
      capTop: false,
      grade: [0.2, 1],
    });
    // a rail with a lit cap round the outer edge
    flat.box(deck, out * 3.95, out * 4.15, 0, 1.0, -6.4, 6.4, BODY.steel, { skipBottom: true });
    flat.box(deck, out * 3.9, out * 4.2, 1.0, 1.15, -6.4, 6.4, out < 0 ? NEON.magenta : NEON.cyan, { neon: true });
    const tint = NEON_LIST[n % 3]!;
    const kind = n % 3;
    n++;
    if (kind === 0) {
      // kiosk, vending machine, steaming vent
      const booth = moved(deck, out * 1.2, 0, -2.5);
      flat.extrude(booth, roundRect(1.7, 1.9, 0.45, 1), 0, 2.7, BODY.steel, { grade: [0.6, 1.05] });
      flat.extrude(moved(booth, 0, 2.7, 0), roundRect(2.5, 2.7, 0.5, 1), 0, 0.9, scaled(tint, 0.42), { taper: 0.6 });
      flat.box(booth, -out * 1.72, -out * 1.9, 1.0, 1.25, -1.6, 1.6, tint, { neon: true });
      flat.box(booth, -out * 1.7, -out * 1.78, 1.4, 2.4, -1.3, 1.3, [0.95, 0.72, 0.4], { neon: true });
      glyphLine(city, turned(moved(booth, 0, 4.3, 0), (-out * Math.PI) / 2), 3.6, 1.3, 3, NEON.white, 300 + n, 2);
      const machine = moved(deck, out * 2.2, 0, 2.2);
      flat.extrude(machine, roundRect(0.6, 0.75, 0.2, 1), 0, 2.1, BODY.light);
      flat.box(machine, -out * 0.6, -out * 0.68, 0.5, 1.8, -0.55, 0.55, [0.35, 1.5, 1.7], { neon: true });
      vent(city, moved(deck, out * 1.6, 0, 5), 0.8, 0.8, 0.7);
      steam(city, at(deck, out * 1.6, 0.9, 5), 2.4);
      lightPool(city, moved(deck, -out * 1, 0.06, -2.5), 2.6, 3, tint, 0.22);
      if (wantsHalo(city)) halo(city, at(booth, -out * 1.9, 1.9, 0), 6, [1.5, 1.2, 0.7], 0.3);
    } else if (kind === 1) {
      // a rank of parked hover-cars, each over its own pool of light, and a charging post
      for (const a of [-3.6, 0.4]) {
        const bay = turned(moved(deck, out * 0.8, 0.25, a), rng.range(-0.2, 0.2) + Math.PI / 2);
        shuttle(city, bay, 0.8);
        lightPool(city, moved(deck, out * 0.8, 0.06, a), 2.6, 1.6, NEON.cyan, 0.3);
      }
      const post = moved(deck, out * 2.6, 0, 4.6);
      flat.extrude(post, polygon(0.35, 6), 0, 2.6, BODY.light, { taper: 0.7 });
      flat.withAux([rng.next(), 3, 0], () => flat.torus(post, 0.55, 0.12, 2.2, 8, 3, NEON.green, true));
    } else {
      // a row of shopfronts: lit windows under awnings and a ticker along the fascia
      const row = moved(deck, out * 2.3, 0, 0);
      flat.extrude(row, roundRect(1.5, 6.2, 0.5, 1), 0, 3.3, BODY.steel, { grade: [0.6, 1.05] });
      for (let k = -1; k <= 1; k++) {
        const c = NEON_LIST[(k + 1 + n) % 3]!;
        flat.box(row, -out * 1.5, -out * 1.58, 0.5, 2.1, k * 3.9 - 1.4, k * 3.9 + 1.4, [0.95, 0.74, 0.42], { neon: true });
        flat.extrude(
          { o: at(row, -out * 1.5, 2.3, k * 3.9), r: row.f, u: scaled(row.r, -out), f: row.u },
          roundRect(1.7, 0.3, 0.12, 1),
          0,
          1.2,
          scaled(c, 0.42),
          { taper: 0.85 },
        );
      }
      glyphLine(city, turned(moved(row, -out * 1.62, 2.95, 0), (-out * Math.PI) / 2), 11, 0.7, 7, tint, 300 + n, 3, 0.8);
      lightPool(city, moved(deck, -out * 1.2, 0.06, 0), 2.4, 6, [1.5, 1.2, 0.7], 0.16);
    }
    keepout(city, at(deck, 0, 0, 0), 10, true);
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
      1,
      // lit one after another round the corner
      1 - ((Math.floor(s / spacing) * 0.17) % 1),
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
    keepout(city, centre, 9, true);
  }
}
