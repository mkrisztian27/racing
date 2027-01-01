/**
 * The four towers everybody knows: each stands where a straight points, so there is always one
 * ahead. A needle with saucer decks, a slab that holds up a great ring with an eye in it, a stack
 * of discs that never quite line up, and a prism that twists as it climbs. World +Y is their up:
 * they belong to the city, not to the road.
 */
import { at, moved, polygon, roundRect, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  glyphLine,
  halo,
  inKeepout,
  keepout,
  makeNearRoad,
  nearestRoad,
  pictogram,
  roadBasis,
  uprightBasis,
  wantsHalo,
  type City,
} from './city';
import { lid, outlineWalls, ringWalls } from './skyline';

const probe = makeNearRoad();

/** A spot `ahead` metres beyond a place on the main road, along its heading there, pushed `side` metres to the right. */
function beyond(city: City, tag: string, fallbackS: number, ahead: number, side: number): V3 {
  const { track } = city;
  const hit = track.tags.get(tag);
  const s = hit && hit.ribbon === 0 ? hit.s : fallbackS * track.main.length;
  const F = roadBasis(track, 0, s).b;
  const fl = Math.hypot(F.f[0], F.f[2]) || 1;
  const fx = F.f[0] / fl;
  const fz = F.f[2] / fl;
  return [F.o[0] + fx * ahead - fz * side, F.o[1], F.o[2] + fz * ahead + fx * side];
}

/** Slides a site outward until a footprint of `radius` is well clear of every road and set piece. */
function settle(city: City, p: V3, radius: number): V3 | null {
  const { bounds } = city;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  let dx = p[0] - cx;
  let dz = p[2] - cz;
  const dl = Math.hypot(dx, dz) || 1;
  dx /= dl;
  dz /= dl;
  for (let push = 0; push <= 160; push += 10) {
    const x = p[0] + dx * push;
    const z = p[2] + dz * push;
    if (nearestRoad(city.track, x, z, probe).clearance > radius + 24 && !inKeepout(city, x, z, radius + 6))
      return [x, p[1], z];
  }
  return null;
}

function crownLight(city: City, p: V3, color: V3, size: number, phase: number): void {
  city.beacons.push({ p, color, size, period: 2.4, phase, duty: 0.3 });
  if (wantsHalo(city)) halo(city, p, size * 9, color, 0.3);
}

/** A needle: a flared foot, a slim glazed shaft, two saucer decks and a spire. */
function needle(city: City, p: V3): void {
  const { flat, rng } = city;
  const b = uprightBasis([p[0], city.floorY, p[2]], [0, 0, -1]);
  const foot = p[1] - city.floorY;
  const H = foot + 175;
  const sides = city.quality === 'low' ? 10 : city.quality === 'high' ? 24 : 16;
  flat.lathe(
    b,
    [
      [24, 0],
      [17, foot * 0.5],
      [9.5, foot + 8],
    ],
    sides,
    BODY.steel,
    { grade: [0.35, 1] },
  );
  const aux: V3 = [rng.next(), 0.75, 2];
  ringWalls(city, b, 9, 6, foot + 8, foot + 112, sides, [1.1, 1.0, 1.3], aux);
  const saucer = (h: number, r: number, color: V3): void => {
    flat.lathe(
      b,
      [
        [r * 0.32, h],
        [r * 0.92, h + r * 0.24],
        [r, h + r * 0.36],
        [r * 0.9, h + r * 0.5],
        [r * 0.3, h + r * 0.66],
      ],
      sides,
      BODY.light,
      { grade: [0.5, 1.15] },
    );
    flat.torus(b, r * 1.01, 0.5, h + r * 0.36, sides, 4, color, true);
    flat.withAux([rng.next(), 3, 0], () => flat.torus(b, r * 0.62, 0.3, h + r * 0.13, sides, 3, NEON.amber, true));
  };
  saucer(foot + 108, 20, NEON.cyan);
  ringWalls(city, b, 5.2, 3.6, foot + 120, foot + 146, sides, [1.2, 0.9, 1.25], aux);
  saucer(foot + 143, 11, NEON.magenta);
  flat.lathe(
    b,
    [
      [3.2, foot + 150],
      [1.6, foot + 160],
      [0.25, H + 18],
    ],
    6,
    BODY.light,
  );
  // four lines of light up the shaft, chasing upward
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    const pts: V3[] = [];
    for (let h = foot + 10; h <= foot + 108; h += 24.5) {
      const r = 9 - ((h - foot - 8) / 104) * 3 + 0.35;
      pts.push(at(b, Math.cos(a) * r, h, Math.sin(a) * r));
    }
    for (let i = 0; i + 1 < pts.length; i++)
      flat.withAux([i / 4, 1, 0.5], () => flat.tube([pts[i]!, pts[i + 1]!], 0.32, 4, NEON.magenta, true));
  }
  crownLight(city, at(b, 0, H + 20, 0), NEON.red, 3.4, 0);
  keepout(city, p, 34);
  city.orbits.push({ x: p[0], y: p[1] + 92, z: p[2], r: 42, speed: 34, room: 9, cars: true });
  city.orbits.push({ x: p[0], y: p[1] + 134, z: p[2], r: 26, speed: -26, room: 7, cars: true });
}

/** A slab tower holding a great ring on edge, with a hologram eye looking out of it down the street. */
function ringTower(city: City, p: V3, toward: V3): void {
  const { flat, rng } = city;
  const b = uprightBasis([p[0], city.floorY, p[2]], [toward[0] - p[0], 0, toward[2] - p[2]]);
  const foot = p[1] - city.floorY;
  const H = foot + 96;
  const aux: V3 = [rng.next(), 0.6, 1];
  const low = roundRect(21, 13, 5, city.quality === 'low' ? 1 : 3);
  const high = roundRect(16, 10, 4, city.quality === 'low' ? 1 : 3);
  outlineWalls(city, b, low, 0, foot + 52, [1.0, 1.0, 1.3], aux);
  lid(flat, b, low, foot + 52, BODY.roof);
  flat.extrude(b, low.map(([x, z]) => [x * 1.03, z * 1.03] as [number, number]), foot + 50, foot + 51, NEON.cyan, {
    neon: true,
    capTop: false,
  });
  outlineWalls(city, b, high, foot + 52, H, [1.15, 0.95, 1.25], aux);
  lid(flat, b, high, H, BODY.roof);
  // the cradle: two horns that grip the ring
  const R = 30;
  const ringY = H + R * 0.82;
  for (const side of [-1, 1] as const)
    flat.extrude(moved(b, side * 13, H, 0), roundRect(3.2, 4.2, 1.2, 1), 0, R * 0.55, BODY.steel, { taper: 0.6 });
  // the ring stands on edge, facing the way the tower faces
  const edge: Basis = { o: at(b, 0, ringY, 0), r: b.r, u: b.f, f: b.u };
  const segments = city.quality === 'low' ? 20 : city.quality === 'high' ? 56 : 36;
  flat.torus(edge, R, 3.6, 0, segments, city.quality === 'low' ? 5 : 8, BODY.light);
  flat.withAux([0.3, 3, 0], () => flat.torus(edge, R - 3.9, 0.55, 0, segments, 4, NEON.magenta, true));
  flat.torus(edge, R + 3.9, 0.4, 0, segments, 3, NEON.cyan, true);
  // the eye: a hologram hanging in the ring, seen from both sides
  const picture = moved(b, 0, ringY, 0);
  pictogram(city, picture, R * 1.5, R * 1.5, 5, NEON.cyan, 40);
  pictogram(city, picture, R * 1.62, R * 1.62, 8, [0.25, 0.1, 0.5], 40);
  if (wantsHalo(city)) halo(city, at(b, 0, ringY, 0), R * 3.2, NEON.magenta, 0.22);
  crownLight(city, at(b, 0, ringY + R + 5, 0), NEON.red, 3.2, 0.25);
  glyphLine(city, moved(b, 0, foot + 40, 13.4), 30, 7, 4, NEON.white, 41, 2);
  keepout(city, p, 40);
  city.orbits.push({ x: p[0], y: p[1] + 70, z: p[2], r: 44, speed: 30, room: 8, cars: true });
}

/** A stack of thick discs on a slim core, each slid a little off the one below. */
function discStack(city: City, p: V3): void {
  const { flat, rng } = city;
  const b = uprightBasis([p[0], city.floorY, p[2]], [0, 0, -1]);
  const foot = p[1] - city.floorY;
  const sides = city.quality === 'low' ? 10 : city.quality === 'high' ? 26 : 18;
  const aux: V3 = [rng.next(), 0.8, 1];
  ringWalls(city, b, 9, 9, 0, foot + 112, sides, [0.9, 1.05, 1.3], aux);
  const discs = 7;
  for (let k = 0; k < discs; k++) {
    const h = foot - 6 + k * 17;
    const a = k * 2.2;
    const r = 23 - k * 1.1 + (k % 2) * 3;
    const slide = 7.5;
    const disc = moved(b, Math.cos(a) * slide, h, Math.sin(a) * slide);
    flat.lathe(
      disc,
      [
        [r * 0.55, 0],
        [r * 0.96, 1.2],
        [r, 3.2],
        [r * 0.96, 5.4],
        [r * 0.7, 6.4],
      ],
      sides,
      k % 2 === 0 ? BODY.light : BODY.steel,
      { grade: [0.45, 1.15] },
    );
    lid(flat, disc, polygon(r * 0.7, sides), 6.4, BODY.roof);
    flat.withAux([k / discs, 1, 0.6], () =>
      flat.torus(disc, r * 1.01, 0.42, 3.2, sides, 3, k % 2 === 0 ? NEON.amber : NEON.cyan, true),
    );
  }
  const top = moved(b, 0, foot + 112, 0);
  flat.ball(top, 8.5, sides, 3, BODY.light, { dome: true, flatten: 0.7 });
  flat.extrude(moved(top, 0, 5.5, 0), polygon(0.6, 5), 0, 22, BODY.light, { taper: 0.25 });
  crownLight(city, at(top, 0, 29, 0), NEON.amber, 3, 0.5);
  keepout(city, p, 36);
  city.orbits.push({ x: p[0], y: p[1] + 58, z: p[2], r: 40, speed: -32, room: 8, cars: true });
}

/** A square prism that turns a little with every storey block, under a pyramid and a mast. */
function twistedPrism(city: City, p: V3): void {
  const { flat, rng } = city;
  const foot = p[1] - city.floorY;
  const blocks = city.quality === 'low' ? 9 : 14;
  const rise = 150 / blocks;
  const aux: V3 = [rng.next(), 0.7, 0];
  const b = uprightBasis([p[0], city.floorY, p[2]], [0, 0, -1]);
  outlineWalls(city, b, roundRect(19, 19, 4, 1), 0, foot - 4, [1, 1, 1.25], aux);
  let size = 17;
  for (let k = 0; k < blocks; k++) {
    const tb = turned(b, k * 0.14);
    const h0 = foot - 4 + k * rise;
    const outline = roundRect(size, size, size * 0.18, 1);
    outlineWalls(city, tb, outline, h0, h0 + rise, [1.15, 0.92, 1.28], aux);
    lid(flat, tb, outline, h0 + rise, BODY.roof);
    if (k % 2 === 1)
      flat.withAux([k / blocks, 1, 0.5], () =>
        flat.extrude(tb, outline.map(([x, z]) => [x * 1.03, z * 1.03] as [number, number]), h0 + rise - 1.2, h0 + rise - 0.4, NEON.magenta, {
          neon: true,
          capTop: false,
        }),
      );
    size *= 0.965;
  }
  const top = turned(moved(b, 0, foot - 4 + blocks * rise, 0), blocks * 0.14);
  flat.extrude(top, roundRect(size * 0.9, size * 0.9, 2, 1), 0, 16, BODY.steel, { taper: 0.12 });
  flat.extrude(moved(top, 0, 15, 0), polygon(0.7, 5), 0, 26, BODY.light, { taper: 0.25 });
  crownLight(city, at(top, 0, 42.5, 0), NEON.red, 3.2, 0.75);
  keepout(city, p, 32);
  city.orbits.push({ x: p[0], y: p[1] + 84, z: p[2], r: 38, speed: 30, room: 8, cars: true });
}

/**
 * Stands each landmark beyond the end of a straight, found from the track's own tags (or from
 * fractions of the lap on a track without them), then settles it clear of every road.
 */
export function placeLandmarks(city: City): void {
  const sites: Array<[(p: V3) => void, V3, number]> = [
    [(p) => needle(city, p), beyond(city, 'boulevard', 0.08, 215, -8), 26],
    [
      (p) => ringTower(city, p, beyond(city, 'avenue', 0.62, 0, 0)),
      beyond(city, 'avenue', 0.62, 205, 14),
      24,
    ],
    [(p) => discStack(city, p), beyond(city, 'sBend', 0.55, 120, -110), 26],
    [(p) => twistedPrism(city, p), beyond(city, 'chicane', 0.9, 40, -150), 24],
  ];
  for (const [build, wish, radius] of sites) {
    const spot = settle(city, wish, radius);
    if (spot) build(spot);
  }
}
