/**
 * The city itself: towers on a jittered grid around the track in three layers (near the road,
 * mid distance, and a far silhouette ring that is not fogged), with window walls and neon trim.
 * Towers rise along world +Y from streets far below: the city has one "down", the road need not.
 */
import { at, mix, moved, polygon, roundRect, scaled, turned, type Basis, type Batch, type V3 } from './batch';
import {
  BODY,
  NEON,
  NEON_LIST,
  SKY,
  glyphLine,
  halo,
  icon,
  inKeepout,
  lightPool,
  makeNearRoad,
  nearestRoad,
  neonFrame,
  pictogram,
  steam,
  uprightBasis,
  wantsHalo,
  type City,
} from './city';
import { roofProps } from './rooftops';
import { ICON_ARROW_DOWN, ICON_DIAMOND, ICON_RING } from './textures';

const CELL = 46;
const REACH = 300;
/** One window tile covers this many metres of wall. */
const TILE_W = 44;
const TILE_H = 58;

const TINTS: readonly V3[] = [
  [1.0, 1.0, 1.15],
  [0.8, 1.02, 1.3],
  [1.25, 0.85, 1.2],
  [1.15, 1.0, 0.9],
];

const near = makeNearRoad();

/** Streams of flying traffic: decided first, so the towers can leave them room. */
export function planLanes(city: City): void {
  const { bounds, rng } = city;
  const count = city.quality === 'low' ? 5 : city.quality === 'medium' ? 7 : 9;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  for (let k = 0; k < count; k++) {
    const axis: 0 | 2 = k % 2 === 0 ? 2 : 0;
    const span = axis === 0 ? bounds.maxZ - bounds.minZ : bounds.maxX - bounds.minX;
    const mid = axis === 0 ? cz : cx;
    const role = k % 3;
    // 0: high over the track, 1: down in the streets below it, 2: out in the distance
    const cross =
      role === 2
        ? mid + (rng.chance(0.5) ? -1 : 1) * (span / 2 + rng.range(70, 190))
        : mid + rng.range(-0.42, 0.42) * span;
    const y = role === 1 ? bounds.minY - rng.range(34, 80) : bounds.maxY + rng.range(26, 64);
    const centre = axis === 0 ? cx : cz;
    city.lanes.push({ axis, cross, y, from: centre - 420, to: centre + 420 });
  }
  // the airship's circle, out beyond the track and above most roofs
  const reach = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
  city.airship = { x: cx, y: bounds.maxY + 100, z: cz, r: reach + 95, speed: 0, room: 24, cars: false };
  city.orbits.push(city.airship);
}

/** Lowest lane passing over a footprint, or Infinity: towers stay below it. */
function laneCeiling(city: City, x: number, z: number, half: number): number {
  let ceiling = Infinity;
  for (const lane of city.lanes) {
    const across = lane.axis === 0 ? z : x;
    if (Math.abs(across - lane.cross) < half + 11) ceiling = Math.min(ceiling, lane.y - 12);
  }
  // the airship and the circuits round the landmarks need their air too
  for (const o of city.orbits) {
    const d = Math.hypot(x - o.x, z - o.z);
    if (Math.abs(d - o.r) < half * 1.42 + o.room) ceiling = Math.min(ceiling, o.y - o.room);
  }
  return ceiling;
}

/** Window walls along a closed outline in plan ([right, forward] pairs), from h0 to h1 above the basis origin. */
export function outlineWalls(
  city: City,
  b: Basis,
  outline: ReadonlyArray<readonly [number, number]>,
  h0: number,
  h1: number,
  tint: V3,
  aux?: V3,
  top: ReadonlyArray<readonly [number, number]> = outline,
  batch: Batch = city.towers,
  tile = 1,
): void {
  const before = batch.aux;
  batch.aux = aux ?? [city.rng.next(), city.rng.range(0.15, 0.8), 0];
  let u = city.rng.next();
  const n = outline.length;
  const v0 = (b.o[1] + h0) / (TILE_H * tile);
  const v1 = (b.o[1] + h1) / (TILE_H * tile);
  // light from above and from the street: a wall is a little darker at its foot
  const grade = [0.78, 0.78, 1.06, 1.06] as const;
  for (let k = 0; k < n; k++) {
    const [d0, a0] = outline[k]!;
    const [d1, a1] = outline[(k + 1) % n]!;
    const [e0, c0] = top[k]!;
    const [e1, c1] = top[(k + 1) % n]!;
    const width = Math.hypot(d1 - d0, a1 - a0);
    const mx = (d0 + d1) / 2;
    const mz = (a0 + a1) / 2;
    const out: V3 = [b.r[0] * mx + b.f[0] * mz, 0, b.r[2] * mx + b.f[2] * mz];
    batch.quad(
      at(b, d0, h0, a0),
      at(b, d1, h0, a1),
      at(b, e1, h1, c1),
      at(b, e0, h1, c0),
      tint,
      false,
      out,
      [u, v0, u + width / (TILE_W * tile), v1],
      grade,
    );
    u += width / (TILE_W * tile);
  }
  batch.aux = before;
}

/** Four window walls of one tier, from h0 to h1 above the basis origin. */
export function walls(city: City, b: Basis, hx: number, hz: number, h0: number, h1: number, tint: V3): void {
  outlineWalls(
    city,
    b,
    [
      [-hx, -hz],
      [hx, -hz],
      [hx, hz],
      [-hx, hz],
    ],
    h0,
    h1,
    tint,
  );
}

/** Window walls round an upright shaft that may taper. */
export function ringWalls(
  city: City,
  b: Basis,
  r0: number,
  r1: number,
  h0: number,
  h1: number,
  sides: number,
  tint: V3,
  aux?: V3,
): void {
  outlineWalls(city, b, polygon(r0, sides), h0, h1, tint, aux, polygon(r1, sides));
}

/** A flat lid on an outline. */
export function lid(
  batch: Batch,
  b: Basis,
  outline: ReadonlyArray<readonly [number, number]>,
  h: number,
  color: V3,
): void {
  const n = outline.length;
  const p = (k: number): V3 => at(b, outline[k % n]![0], h, outline[k % n]![1]);
  const centre = at(b, 0, h, 0);
  for (let k = 0; k < n; k += 2) batch.quad(centre, p(k), p(k + 1), p(k + 2), color, false, b.u);
}

function grown(outline: ReadonlyArray<readonly [number, number]>, k: number): Array<[number, number]> {
  return outline.map(([x, z]) => [x * k, z * k]);
}

/** A glowing band round a tier, just proud of the walls. */
export function band(
  city: City,
  b: Basis,
  hx: number,
  hz: number,
  h: number,
  thick: number,
  color: V3,
): void {
  const e = 0.25;
  city.flat.box(b, -hx - e, hx + e, h, h + thick, -hz - e, hz + e, color, {
    neon: true,
    skipTop: true,
    skipBottom: true,
  });
}

interface TowerPlan {
  x: number;
  z: number;
  half: number;
  top: number;
  clearance: number;
  roadY: number;
  roadX: number;
  roadZ: number;
  detail: boolean;
}

/** How round things are built at each quality: corner segments of a rounded tower. */
function corners(city: City): number {
  return city.quality === 'high' ? 3 : city.quality === 'medium' ? 2 : 1;
}

function tower(city: City, t: TowerPlan): void {
  const { rng, flat } = city;
  const yaw = rng.chance(0.25) ? rng.range(-0.5, 0.5) : 0;
  const base = turned(uprightBasis([t.x, city.floorY, t.z], [0, 0, -1]), yaw);
  const tint = scaled(TINTS[rng.int(TINTS.length)]!, rng.range(0.85, 1.15));
  const accent = NEON_LIST[rng.weighted([4, 4, 2])]!;
  const height = t.top - city.floorY;
  const aspect = rng.range(0.72, 1);
  let hx = t.half * (rng.chance(0.5) ? 1 : aspect);
  let hz = t.half * (hx === t.half ? aspect : 1);
  const above = t.top - t.roadY;
  // on High the towers of the middle distance get the full architecture too
  const near = t.clearance < (city.quality === 'high' ? 135 : 90);
  const rich = t.detail && near;
  const aux: V3 = [rng.next(), rng.range(0.1, 0.85), rng.weighted([5, 2, 2])];
  // footprint: chamfered, rounded, many-sided or round
  const shape = rng.weighted([4, 3, 1.5, 1.5]);
  const footprint = (x: number, z: number): Array<[number, number]> => {
    if (!t.detail) return roundRect(x, z, 0.1, 1).filter((_, k) => k % 2 === 0);
    if (shape === 0) return roundRect(x, z, Math.min(x, z) * 0.22, 1);
    if (shape === 1) return roundRect(x, z, Math.min(x, z) * 0.5, corners(city));
    if (shape === 2) return polygon(Math.min(x, z) * 1.08, 6, 0.5, 1);
    return polygon(Math.min(x, z), city.quality === 'low' ? 8 : 12);
  };
  const tiers = above > 50 && rng.chance(0.8) ? (rng.chance(0.45) ? 3 : 2) : 1;
  let h0 = 0;
  let outline = footprint(hx, hz);
  for (let k = 0; k < tiers; k++) {
    // the setbacks sit in the part of the tower that rises above the road, where they can be seen
    const h1 = k === tiers - 1 ? height : height - above * (1 - (k + 1) / tiers) * rng.range(0.75, 1);
    outlineWalls(city, base, outline, h0, h1, tint, aux);
    const roofTone = mix(BODY.roof, BODY.dark, rng.range(0.2, 0.7));
    if (rich && city.quality === 'high') {
      // ledges every few floors on the part of the tower that shows above the road: they catch
      // the rim light and break the wall into storeys
      const from = Math.max(h0, height - above - 6) + 7;
      const step = Math.max(8, (h1 - from) / 6);
      for (let y = from; y < h1 - 6; y += step)
        flat.extrude(base, grown(outline, 1.022), y, y + 0.4, BODY.steel);
    }
    if (t.detail) {
      // a cornice proud of the wall gives every tier a lip that catches the light
      flat.extrude(base, grown(outline, 1.035), h1 - 1.1, h1 + 0.5, BODY.steel, { capTop: false });
      lid(flat, base, grown(outline, 1.035), h1 + 0.5, roofTone);
      if (k === tiers - 1 || rng.chance(0.6))
        flat.withAux([rng.next(), rng.chance(0.12) ? 2 : 0, 0], () =>
          flat.extrude(base, grown(outline, 1.045), h1 - 2.4, h1 - 1.5, accent, { neon: true, capTop: false }),
        );
    } else {
      lid(flat, base, outline, h1, roofTone);
    }
    if (k < tiers - 1) {
      hx *= rng.range(0.62, 0.82);
      hz *= rng.range(0.62, 0.82);
      outline = footprint(hx, hz);
    }
    h0 = h1;
  }
  const top = moved(base, 0, height + (t.detail ? 0.5 : 0), 0);
  // fins: tall blades up two opposite walls and past the roof, with a lit edge
  if (rich && shape < 2 && above > 30 && rng.chance(0.55)) {
    const span = Math.min(height, above + 30);
    const over = rng.range(3, 9);
    for (const side of [-1, 1] as const) {
      const d0 = side * (hx - 0.2);
      const d1 = side * (hx + 2.4);
      flat.box(top, d0, d1, -span, over, -0.6, 0.6, BODY.steel, { skipBottom: true });
      flat.box(top, side > 0 ? d1 : d1 - 0.3, side > 0 ? d1 + 0.3 : d1, -span + 2, over - 0.4, -0.35, 0.35, accent, {
        neon: true,
      });
    }
  } else if (t.detail && rng.chance(0.5)) {
    // vertical neon on two walls, from below the road up to the roof
    const span = Math.min(height, above + 40);
    for (const side of [-1, 1] as const) {
      const strip = rng.range(0.6, 1.1);
      const offset = shape < 2 ? rng.range(-0.5, 0.5) * hz : 0;
      const reach = shape < 2 ? hx : Math.min(hx, hz) * (shape === 2 ? 0.94 : 1);
      flat.box(top, side * reach - 0.25, side * reach + 0.25, -span, -2.6, offset - strip, offset + strip, accent, {
        neon: true,
        skipTop: true,
        skipBottom: true,
      });
    }
  }
  // an outside lift on the wall that faces the road: a lit car rides up and down its shaft
  if (rich && above > 26 && shape < 2 && rng.chance(0.4)) liftShaft(city, t, base, hx, hz, height, above);
  if (above > 45) {
    crown(city, t, top, hx, hz, accent, aux, tint);
    if (t.clearance > 40) city.roofs.push({ p: at(top, 0, 0.5, 0), clearance: t.clearance });
  } else if (t.detail && t.clearance < 110) {
    roofProps(city, top, hx * 0.92, hz * 0.92, above);
  }
  if (t.detail && above > 24)
    city.tops.push({ x: t.x, z: t.z, half: Math.min(hx, hz), top: t.top, roadY: t.roadY, clearance: t.clearance });
  if (t.detail && t.clearance < 70 && above > 18) billboard(city, t, base, hx, hz);
}

/** What ends a tall tower: a stepped crown, a dome, a spire, a ring of vents or a slanted cap, and a beacon. */
function crown(city: City, t: TowerPlan, top: Basis, hx: number, hz: number, accent: V3, aux: V3, tint: V3): void {
  const { rng, flat } = city;
  const r = Math.min(hx, hz);
  const kind = t.detail ? rng.weighted([3, 2, 2, 2, 1.5]) : 5;
  let tip = 0;
  if (kind === 0) {
    // stepped crown: three short storeys, each smaller, each with a lit rim
    let k = 0.78;
    for (let step = 0; step < 3; step++) {
      const h = 3.2 + step * 1.4;
      const outline = roundRect(hx * k, hz * k, r * k * 0.3, 1);
      outlineWalls(city, moved(top, 0, tip, 0), outline, 0, h, tint, aux);
      lid(flat, top, outline, tip + h, BODY.roof);
      flat.extrude(top, grown(outline, 1.04), tip + h - 0.7, tip + h - 0.2, accent, { neon: true, capTop: false });
      tip += h;
      k *= 0.66;
    }
    const mast = rng.range(8, 20);
    flat.extrude(top, polygon(0.55, 5), tip, tip + mast, BODY.light, { taper: 0.3 });
    tip += mast;
  } else if (kind === 1) {
    // dome on a drum
    flat.extrude(top, polygon(r * 0.72, 10), 0, 2.2, BODY.steel, { capTop: false });
    flat.ball(moved(top, 0, 2.2, 0), r * 0.7, 10, 3, BODY.light, { dome: true, flatten: 0.8 });
    flat.torus(top, r * 0.73, 0.3, 2.2, 10, 3, accent, true);
    tip = 2.2 + r * 0.56;
    flat.extrude(top, polygon(0.4, 4), tip - 0.3, tip + 7, BODY.light, { taper: 0.3 });
    tip += 7;
  } else if (kind === 2) {
    // spire: a tapering needle on a collar
    const h = rng.range(16, 34);
    flat.extrude(top, polygon(r * 0.55, 6), 0, 3, BODY.steel, { taper: 0.75 });
    flat.extrude(top, polygon(r * 0.38, 6), 3, 3 + h, BODY.light, { taper: 0.06 });
    flat.torus(top, r * 0.42, 0.28, 3.2, 8, 3, accent, true);
    flat.torus(top, r * 0.27, 0.24, 3 + h * 0.4, 8, 3, accent, true);
    tip = 3 + h;
  } else if (kind === 3) {
    // a big ventilation ring on struts, breathing steam
    const ring = r * 0.62;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.4;
      flat.box(moved(top, Math.cos(a) * ring, 0, Math.sin(a) * ring), -0.4, 0.4, 0, 3.4, -0.4, 0.4, BODY.steel, {
        skipBottom: true,
      });
    }
    flat.torus(top, ring, 1.5, 4.2, city.quality === 'low' ? 8 : 12, 5, BODY.light);
    flat.torus(top, ring, 0.35, 5.9, city.quality === 'low' ? 8 : 12, 3, accent, true);
    flat.extrude(top, polygon(ring * 0.55, 8), 0, 2.4, BODY.dark);
    steam(city, at(top, 0, 4.5, 0), 6.5);
    tip = 6.4;
    const mast = rng.range(6, 14);
    flat.extrude(moved(top, ring + 1.2, 0, 0), polygon(0.35, 4), 0, mast, BODY.light, { taper: 0.4 });
    tip = mast;
    city.beacons.push({
      p: at(top, ring + 1.2, mast + 1, 0),
      color: NEON.red,
      size: 1.6,
      period: 2.4,
      phase: blinkGroup(t),
      duty: 0.3,
    });
    return;
  } else if (kind === 4) {
    // a slanted cap with an antenna cluster
    const outline = roundRect(hx * 0.8, hz * 0.8, r * 0.2, 1);
    flat.extrude(top, outline, 0, 6, BODY.steel, { taper: 0.55 });
    flat.extrude(top, grown(outline, 1.03), 0.2, 0.8, accent, { neon: true, capTop: false });
    for (let k = 0; k < 3; k++) {
      const h = rng.range(7, 18);
      flat.extrude(moved(top, (k - 1) * 1.6, 6, rng.range(-1, 1)), polygon(0.3, 4), 0, h, BODY.light, { taper: 0.35 });
      tip = Math.max(tip, 6 + h);
    }
  } else {
    tip = 0;
  }
  // aircraft warning lights blink in groups: every tower of a district keeps the same time
  city.beacons.push({
    p: at(top, 0, tip + 1.2, 0),
    color: rng.chance(0.75) ? NEON.red : NEON.amber,
    size: t.clearance > 120 ? 3.2 : 2.2,
    period: 2.4,
    phase: blinkGroup(t),
    duty: 0.3,
  });
}

/** Towers blink by district: a phase shared by everything in the same 180 m square. */
function blinkGroup(t: TowerPlan): number {
  const k = Math.floor(t.x / 180) * 3 + Math.floor(t.z / 180) * 5;
  return (((k % 4) + 4) % 4) * 0.25;
}

/** A glazed lift shaft up the wall that faces the road, with a lit car that travels it. */
function liftShaft(city: City, t: TowerPlan, base: Basis, hx: number, hz: number, height: number, above: number): void {
  const { rng, flat } = city;
  const toRoad: V3 = [t.roadX - t.x, 0, t.roadZ - t.z];
  const dr = toRoad[0] * base.r[0] + toRoad[2] * base.r[2];
  const df = toRoad[0] * base.f[0] + toRoad[2] * base.f[2];
  const alongR = Math.abs(dr) > Math.abs(df);
  const sign = (alongR ? dr : df) >= 0 ? 1 : -1;
  const wall = turned(base, alongR ? (sign > 0 ? Math.PI / 2 : -Math.PI / 2) : sign > 0 ? 0 : Math.PI);
  const reach = alongR ? hx : hz;
  const across = (alongR ? hz : hx) * rng.range(-0.5, 0.5);
  const from = height - above - 14;
  const to = height - 3;
  const shaft = moved(wall, across, 0, reach);
  flat.extrude(shaft, roundRect(1.5, 1.3, 0.5, 1), from, to + 2.2, BODY.light, { grade: [0.5, 1.1] });
  for (const d of [-1.55, 1.55])
    flat.box(shaft, d - 0.12, d + 0.12, from + 1, to, 1.2, 1.45, NEON.cyan, { neon: true, skipTop: true, skipBottom: true });
  flat.torus(shaft, 1.7, 0.3, to + 2.2, 8, 3, NEON.cyan, true);
  // the car: a lantern of warm light sliding on the outside of the shaft
  flat.withAux([rng.next(), 10, to - from - 6], () => {
    flat.extrude(moved(shaft, 0, 0, 1.2), roundRect(1.2, 0.7, 0.4, 1), from + 1, from + 4.2, NEON.amber, {
      neon: true,
      capBottom: true,
    });
  });
}

/** A big neon billboard on the wall that faces the road. */
function billboard(city: City, t: TowerPlan, base: Basis, hx: number, hz: number): void {
  const { rng } = city;
  if (!rng.chance(0.3 + 0.45 * city.density)) return;
  // which of the four walls looks most squarely at the road
  const toRoad: V3 = [t.roadX - t.x, 0, t.roadZ - t.z];
  const dr = toRoad[0] * base.r[0] + toRoad[2] * base.r[2];
  const df = toRoad[0] * base.f[0] + toRoad[2] * base.f[2];
  const alongR = Math.abs(dr) > Math.abs(df);
  const sign = (alongR ? dr : df) >= 0 ? 1 : -1;
  const wallHalf = alongR ? hz : hx;
  const reach = alongR ? hx : hz;
  const normal: V3 = alongR ? scaled(base.r, sign) : scaled(base.f, sign);
  const width = Math.min(wallHalf * 1.7, rng.range(12, 22));
  const heightAboveRoad = rng.range(9, Math.min(34, t.top - t.roadY - 6));
  const centre = at(
    base,
    alongR ? sign * (reach + 0.9) : 0,
    t.roadY - city.floorY + heightAboveRoad,
    alongR ? 0 : sign * (reach + 0.9),
  );
  const panel = uprightBasis(centre, normal);
  const color = NEON_LIST[rng.weighted([4, 4, 2])]!;
  const flat = city.flat;
  if (rng.chance(0.3)) {
    // a tall blade sign with the letters stacked, lighting up one after another
    const w = 3.4;
    const n = 3 + rng.int(3);
    flat.extrude(
      { o: at(panel, 0, 0, -0.9), r: panel.r, u: panel.f, f: panel.u },
      roundRect(w / 2 + 0.5, n * 1.9 + 0.5, 0.7, 2),
      0,
      0.9,
      BODY.panel,
    );
    flat.withAux([rng.next(), 2, 0], () => neonFrame(flat, panel, w, n * 3.8, 0.35, color));
    const group = rng.int(30);
    const chase = rng.chance(0.6);
    for (let k = 0; k < n; k++) {
      glyphLine(
        city,
        moved(panel, 0, ((n - 1) / 2 - k) * 3.8, 0.3),
        w * 0.86,
        3.3,
        1,
        NEON.white,
        group,
        chase ? 1 : 0,
        0,
        chase ? k / n : -1,
      );
    }
    if (wantsHalo(city)) halo(city, at(panel, 0, 0, 0.6), n * 5, color, 0.22);
    lightPool(city, moved({ o: at(panel, 0, 0, -0.35), r: panel.r, u: panel.f, f: panel.u }, 0, 0, 0), w * 1.8, n * 3.2, color, 0.1);
    return;
  }
  const h = width * rng.range(0.4, 0.55);
  // the housing: a bevelled slab bolted to the wall on two brackets
  flat.extrude(
    { o: at(panel, 0, 0, -0.9), r: panel.r, u: panel.f, f: panel.u },
    roundRect(width / 2 + 0.6, h / 2 + 0.6, 0.8, 2),
    0,
    0.9,
    BODY.panel,
  );
  flat.withAux([rng.next(), rng.chance(0.3) ? 2 : 3, 0], () => neonFrame(flat, panel, width, h, 0.45, color));
  const group = rng.int(30);
  const second = NEON_LIST[rng.int(3)]!;
  const kind = rng.weighted([3, 1.2, 1.2, 1.2]);
  if (kind === 0) {
    glyphLine(city, moved(panel, 0, h * 0.14, 0.3), width * 0.86, h * 0.5, 3 + rng.int(3), NEON.white, group);
    glyphLine(city, moved(panel, -width * 0.12, -h * 0.28, 0.3), width * 0.6, h * 0.2, 6, second, group, 3, 0.6);
    icon(
      city,
      moved(panel, width * 0.34, -h * 0.27, 0.3),
      h * 0.26,
      rng.pick([ICON_RING, ICON_DIAMOND, ICON_ARROW_DOWN]),
      color,
      group,
    );
  } else {
    // a picture sign: an eye that blinks, a drink that fills, or running arrows, with a caption
    pictogram(city, moved(panel, -width * 0.2, 0, 0.3), h * 0.95, h * 0.95, 4 + kind, color, group);
    glyphLine(city, moved(panel, width * 0.24, h * 0.12, 0.3), width * 0.42, h * 0.4, 2, NEON.white, group);
    glyphLine(city, moved(panel, width * 0.24, -h * 0.25, 0.3), width * 0.42, h * 0.18, 4, second, group, 3, 0.8);
  }
  if (wantsHalo(city)) halo(city, at(panel, 0, 0, 0.6), width * 1.5, color, 0.2);
  // the sign lights the wall round it
  lightPool(city, { o: at(panel, 0, 0, -0.35), r: panel.r, u: panel.f, f: panel.u }, width * 0.95, h * 1.1, color, 0.12);
}

/**
 * Sky-bridges: glazed tubes between pairs of neighbouring towers, high above the road. Each is
 * checked along its length against every road and every other tower before it is built.
 */
export function buildSkyBridges(city: City): void {
  const { flat, rng, track } = city;
  const wanted = city.quality === 'low' ? 3 : city.quality === 'medium' ? 7 : 12;
  const tops = city.tops;
  let built = 0;
  const used = new Set<number>();
  for (let i = 0; i < tops.length && built < wanted; i++) {
    if (used.has(i)) continue;
    const a = tops[i]!;
    for (let j = i + 1; j < tops.length; j++) {
      if (used.has(j)) continue;
      const b = tops[j]!;
      const gap = Math.hypot(b.x - a.x, b.z - a.z);
      if (gap < a.half + b.half + 8 || gap > 64) continue;
      const roadY = Math.max(a.roadY, b.roadY);
      const y = Math.min(a.top, b.top) - rng.range(5, 12);
      if (y < roadY + 17) continue;
      const dx = (b.x - a.x) / gap;
      const dz = (b.z - a.z) / gap;
      const from = a.half * 0.9;
      const length = gap - a.half * 0.9 - b.half * 0.9;
      let clear = true;
      for (let d = 0; d <= length && clear; d += 3) {
        const x = a.x + dx * (from + d);
        const z = a.z + dz * (from + d);
        // nothing may hang lower than 15 m over any road
        if (nearestRoad(track, x, z, near).clearance < 3 && y < near.y + 15) clear = false;
        for (let k = 0; k < tops.length && clear; k++) {
          if (k === i || k === j) continue;
          const o = tops[k]!;
          if (Math.hypot(o.x - x, o.z - z) < o.half * 1.5 + 2 && o.top > y - 2) clear = false;
        }
        if (inKeepout(city, x, z, 1)) clear = false;
      }
      if (!clear) continue;
      const accent = NEON_LIST[built % 3]!;
      const along: Basis = { o: [a.x + dx * from, y, a.z + dz * from], r: [-dz, 0, dx], u: [dx, 0, dz], f: [0, 1, 0] };
      flat.extrude(along, roundRect(1.7, 1.5, 0.7, 2), 0, length, BODY.light, { capTop: false, grade: [1, 1] });
      for (const end of [0, length - 1.6])
        flat.extrude(along, roundRect(2.3, 2.1, 0.8, 2), end, end + 1.6, BODY.steel, { capBottom: true, grade: [1, 1] });
      // a ribbon of lit windows down each side, and a keel light
      for (const side of [-1.75, 1.75])
        flat.box(along, side - 0.08, side + 0.08, 1.8, length - 1.8, -0.1, 0.55, [1.05, 0.85, 0.5], { neon: true });
      flat.box(along, -0.25, 0.25, 1.8, length - 1.8, -1.62, -1.45, accent, { neon: true });
      used.add(i);
      used.add(j);
      built++;
      break;
    }
  }
}

export function buildTowers(city: City): void {
  const { track, rng, bounds } = city;
  const x0 = bounds.minX - REACH;
  const z0 = bounds.minZ - REACH;
  const nx = Math.ceil((bounds.maxX - bounds.minX + 2 * REACH) / CELL);
  const nz = Math.ceil((bounds.maxZ - bounds.minZ + 2 * REACH) / CELL);
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      // every cell draws the same numbers whatever is built, so one cell never shifts another
      const r = rng.fork();
      const x = x0 + (ix + 0.5 + r.range(-0.22, 0.22)) * CELL;
      const z = z0 + (iz + 0.5 + r.range(-0.22, 0.22)) * CELL;
      let half = r.range(10, 17);
      const keep = r.next();
      const heightRoll = r.next();
      const lowRoll = r.next();
      nearestRoad(track, x, z, near);
      const clearance = near.clearance;
      if (clearance > REACH) continue;
      const isNear = clearance < 75;
      if (keep > (isNear ? 0.72 + 0.2 * city.density : 0.25 + 0.6 * city.density)) continue;
      // tall walls stay well back, further still on the inside of a corner where they would hide the exit
      const margin = near.inside ? 13 : 6.5;
      const fit = (clearance - margin) / 1.25;
      if (fit < 7) continue;
      half = Math.min(half, fit);
      if (inKeepout(city, x, z, half * 1.3)) continue;
      let top: number;
      if (isNear)
        top = lowRoll < 0.3 ? near.y - 6 - heightRoll * 34 : near.y + 24 + heightRoll * heightRoll * 120;
      else top = near.y - 20 + heightRoll * 150 + clearance * 0.12;
      top = Math.min(top, laneCeiling(city, x, z, half));
      if (top < city.floorY + 30) continue;
      const saved = city.rng;
      city.rng = r;
      tower(city, {
        x,
        z,
        half,
        top,
        clearance,
        roadY: near.y,
        roadX: near.x,
        roadZ: near.z,
        detail: isNear || city.quality !== 'low',
      });
      city.rng = saved;
    }
  }
}

/**
 * The far ring: big pale shapes well beyond the haze, so there is a skyline whichever way you
 * look. Simple silhouettes (a slab, a setback, now and then a spire or a twin) with huge windows.
 */
export function buildFarRing(city: City): void {
  const { rng, bounds, far } = city;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const reach = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
  const count = Math.round(46 + 50 * city.density);
  for (let k = 0; k < count; k++) {
    const angle = ((k + rng.range(-0.4, 0.4)) / count) * Math.PI * 2;
    const layer = k % 3;
    const distance = reach + 330 + layer * 90 + rng.range(-30, 30);
    const half = rng.range(22, 46) * (1 + layer * 0.25);
    const top = bounds.maxY + rng.range(60, 190) + layer * 70 + (rng.chance(0.12) ? 140 : 0);
    const base = turned(
      uprightBasis(
        [cx + Math.cos(angle) * distance, city.floorY, cz + Math.sin(angle) * distance],
        [0, 0, -1],
      ),
      rng.range(0, Math.PI),
    );
    const height = top - city.floorY;
    const tint = scaled([1.0 + layer * 0.1, 0.95, 1.25], rng.range(0.9, 1.2));
    const aux: V3 = [rng.next(), rng.range(0.1, 0.5), rng.weighted([3, 2, 2])];
    const hz = half * rng.range(0.5, 0.9);
    const shape = rng.weighted([3, 2, 1.5]);
    const outline = shape === 2 ? polygon(half * 0.8, 8) : roundRect(half, hz, Math.min(half, hz) * 0.3, 1);
    const shoulder = height - rng.range(30, 80);
    if (shape === 0) {
      outlineWalls(city, base, outline, 0, height, tint, aux, outline, far, 4);
      lid(far, base, outline, height, BODY.dark);
    } else {
      // a setback: the top third steps in
      const upper = outline.map(([x, z]) => [x * 0.62, z * 0.62] as [number, number]);
      outlineWalls(city, base, outline, 0, shoulder, tint, aux, outline, far, 4);
      lid(far, base, outline, shoulder, BODY.dark);
      outlineWalls(city, base, upper, shoulder, height, tint, aux, upper, far, 4);
      lid(far, base, upper, height, BODY.dark);
    }
    let tip = height;
    if (rng.chance(0.4)) {
      const spire = rng.range(30, 80);
      city.flat.extrude(moved(base, 0, height, 0), polygon(half * 0.16, 4), 0, spire, BODY.steel, { taper: 0.1 });
      tip += spire;
    }
    if (rng.chance(0.6))
      city.beacons.push({
        p: at(base, 0, tip + 4, 0),
        color: NEON.red,
        size: 6,
        period: 3.2,
        phase: (k % 4) * 0.25,
        duty: 0.3,
      });
  }
}
