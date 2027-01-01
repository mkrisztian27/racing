/**
 * The city itself: towers on a jittered grid around the track in three layers (near the road,
 * mid distance, and a far silhouette ring that is not fogged), with window walls and neon trim.
 * Towers rise along world +Y from streets far below: the city has one "down", the road need not.
 */
import { linear } from '../../core/palette';
import { at, mix, moved, scaled, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  NEON_LIST,
  SKY,
  glyphLine,
  icon,
  inKeepout,
  makeNearRoad,
  nearestRoad,
  neonFrame,
  uprightBasis,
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
}

/** Lowest lane passing over a footprint, or Infinity: towers stay below it. */
function laneCeiling(city: City, x: number, z: number, half: number): number {
  let ceiling = Infinity;
  for (const lane of city.lanes) {
    const across = lane.axis === 0 ? z : x;
    if (Math.abs(across - lane.cross) < half + 11) ceiling = Math.min(ceiling, lane.y - 12);
  }
  return ceiling;
}

/** Four window walls of one tier, from h0 to h1 above the basis origin. */
export function walls(city: City, b: Basis, hx: number, hz: number, h0: number, h1: number, tint: V3): void {
  const u0 = city.rng.next();
  const corners: Array<[number, number]> = [
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
  ];
  let u = u0;
  for (let k = 0; k < 4; k++) {
    const [d0, a0] = corners[k]!;
    const [d1, a1] = corners[(k + 1) % 4]!;
    const width = Math.hypot(d1 - d0, a1 - a0);
    const mx = (d0 + d1) / 2;
    const mz = (a0 + a1) / 2;
    const out: V3 = [b.r[0] * mx + b.f[0] * mz, 0, b.r[2] * mx + b.f[2] * mz];
    const v0 = (b.o[1] + h0) / TILE_H;
    const v1 = (b.o[1] + h1) / TILE_H;
    city.towers.quad(
      at(b, d0, h0, a0),
      at(b, d1, h0, a1),
      at(b, d1, h1, a1),
      at(b, d0, h1, a0),
      tint,
      false,
      out,
      [u, v0, u + width / TILE_W, v1],
    );
    u += width / TILE_W;
  }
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

function tower(city: City, t: TowerPlan): void {
  const { rng } = city;
  const yaw = rng.chance(0.25) ? rng.range(-0.5, 0.5) : 0;
  const base = turned(uprightBasis([t.x, city.floorY, t.z], [0, 0, -1]), yaw);
  const tint = scaled(TINTS[rng.int(TINTS.length)]!, rng.range(0.85, 1.1));
  const accent = NEON_LIST[rng.weighted([4, 4, 2])]!;
  const height = t.top - city.floorY;
  const aspect = rng.range(0.75, 1);
  let hx = t.half * (rng.chance(0.5) ? 1 : aspect);
  let hz = t.half * (hx === t.half ? aspect : 1);
  const above = t.top - t.roadY;
  const tiers = above > 50 && rng.chance(0.75) ? (rng.chance(0.4) ? 3 : 2) : 1;
  let h0 = 0;
  for (let k = 0; k < tiers; k++) {
    // the setbacks sit in the part of the tower that rises above the road, where they can be seen
    const h1 = k === tiers - 1 ? height : height - above * (1 - (k + 1) / tiers) * rng.range(0.75, 1);
    walls(city, base, hx, hz, h0, h1, tint);
    const roofTone = mix(BODY.roof, BODY.dark, rng.range(0.2, 0.7));
    city.flat.quad(
      at(base, -hx, h1, -hz),
      at(base, hx, h1, -hz),
      at(base, hx, h1, hz),
      at(base, -hx, h1, hz),
      roofTone,
      false,
      [0, 1, 0],
    );
    if (t.detail && (k === tiers - 1 || rng.chance(0.6))) band(city, base, hx, hz, h1 - 1.4, 0.9, accent);
    if (k < tiers - 1) {
      hx *= rng.range(0.62, 0.82);
      hz *= rng.range(0.62, 0.82);
    }
    h0 = h1;
  }
  const top = moved(base, 0, height, 0);
  // vertical neon on two walls, from below the road up to the roof
  if (t.detail && rng.chance(0.55)) {
    const span = Math.min(height, above + 40);
    for (const side of [-1, 1] as const) {
      const strip = rng.range(0.6, 1.1);
      const offset = rng.range(-0.6, 0.6) * hz;
      city.flat.box(
        top,
        side * hx - 0.2,
        side * hx + 0.2,
        -span,
        -1.6,
        offset - strip,
        offset + strip,
        accent,
        { neon: true, skipTop: true, skipBottom: true },
      );
    }
  }
  if (above > 45) {
    // crown: a mast and a blinking beacon on anything that stands above the road
    const mast = rng.range(8, 26);
    if (t.detail) city.flat.box(top, -0.5, 0.5, 0, mast, -0.5, 0.5, BODY.light, { skipBottom: true });
    const beaconColor = rng.chance(0.7) ? NEON.red : NEON.amber;
    city.beacons.push({
      p: at(top, 0, (t.detail ? mast : 0) + 1.2, 0),
      color: beaconColor,
      size: t.clearance > 120 ? 3.2 : 2.2,
      period: rng.range(1.6, 3.2),
      phase: rng.next(),
      duty: 0.45,
    });
    if (t.clearance > 40) city.roofs.push({ p: at(top, 0, 0.5, 0), clearance: t.clearance });
  } else if (t.detail && t.clearance < 110) {
    roofProps(city, top, hx, hz, above);
  }
  if (t.detail && t.clearance < 70 && above > 18) billboard(city, t, base, hx, hz);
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
    alongR ? sign * (reach + 0.5) : 0,
    t.roadY - city.floorY + heightAboveRoad,
    alongR ? 0 : sign * (reach + 0.5),
  );
  const panel = uprightBasis(centre, normal);
  const color = NEON_LIST[rng.weighted([4, 4, 2])]!;
  if (rng.chance(0.3)) {
    // a tall blade sign with the letters stacked
    const w = 3.4;
    const n = 3 + rng.int(3);
    city.flat.box(panel, -w / 2 - 0.4, w / 2 + 0.4, -n * 1.9 - 0.4, n * 1.9 + 0.4, -0.5, 0, BODY.panel);
    neonFrame(city.flat, panel, w, n * 3.8, 0.35, color);
    const group = rng.int(3);
    for (let k = 0; k < n; k++)
      glyphLine(city, moved(panel, 0, (k - (n - 1) / 2) * 3.8, 0.3), w * 0.86, 3.3, 1, NEON.white, group);
    return;
  }
  const h = width * rng.range(0.4, 0.55);
  city.flat.box(panel, -width / 2 - 0.5, width / 2 + 0.5, -h / 2 - 0.5, h / 2 + 0.5, -0.5, 0, BODY.panel);
  neonFrame(city.flat, panel, width, h, 0.45, color);
  const group = rng.int(3);
  const second = NEON_LIST[rng.int(3)]!;
  glyphLine(city, moved(panel, 0, h * 0.14, 0.3), width * 0.86, h * 0.5, 3 + rng.int(3), NEON.white, group);
  glyphLine(
    city,
    moved(panel, -width * 0.12, -h * 0.28, 0.3),
    width * 0.6,
    h * 0.2,
    5 + rng.int(3),
    second,
    group,
  );
  icon(
    city,
    moved(panel, width * 0.34, -h * 0.27, 0.3),
    h * 0.26,
    rng.pick([ICON_RING, ICON_DIAMOND, ICON_ARROW_DOWN]),
    color,
    group,
  );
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

/** The far ring: big dim slabs well beyond the fog, so there is a skyline whichever way you look. */
export function buildFarRing(city: City): void {
  const { rng, bounds } = city;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const reach = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
  const count = Math.round(46 + 50 * city.density);
  const haze = linear(SKY.fog);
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
    // further layers are paler: distance reads as haze, and the ring never merges into one wall
    const body = scaled([0.55 + layer * 0.16, 0.5 + layer * 0.1, 0.95 + layer * 0.2], 0.85);
    const u0 = rng.next();
    const hz = half * rng.range(0.5, 0.9);
    const corners: Array<[number, number]> = [
      [-half, -hz],
      [half, -hz],
      [half, hz],
      [-half, hz],
    ];
    const bottom = scaled(haze, 3.2);
    for (let c = 0; c < 4; c++) {
      const [d0, a0] = corners[c]!;
      const [d1, a1] = corners[(c + 1) % 4]!;
      const width = Math.hypot(d1 - d0, a1 - a0);
      // the wall sinks into the colour of the haze below, as the fogged towers in front of it do
      city.far.gradientQuad(
        at(base, d1, 0, a1),
        at(base, d0, 0, a0),
        at(base, d0, height, a0),
        at(base, d1, height, a1),
        bottom,
        body,
        [u0, 0, u0 + width / 150, height / 200],
      );
    }
    city.far.gradientQuad(
      at(base, -half, height, -hz),
      at(base, half, height, -hz),
      at(base, half, height, hz),
      at(base, -half, height, hz),
      body,
      body,
      [0.02, 0.02, 0.03, 0.03],
    );
    if (rng.chance(0.55))
      city.beacons.push({
        p: at(base, 0, height + 4, 0),
        color: NEON.red,
        size: 6,
        period: rng.range(2, 3.6),
        phase: rng.next(),
        duty: 0.5,
      });
  }
}
