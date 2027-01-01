/**
 * What crosses the sky on its own business: the monorail that rings the district, the advertising
 * airship, and the great hologram koi that swims round the arcade tower.
 */
import { BufferAttribute, Group, Mesh, type BufferGeometry } from 'three';
import { Batch, at, moved, roundRect, type Basis, type V3 } from './batch';
import type { Animated } from './ambient';
import {
  BODY,
  NEON,
  beam,
  inKeepout,
  keepout,
  makeNearRoad,
  nearestRoad,
  uprightBasis,
  type City,
} from './city';
import type { CityMaterials, Shared } from './shaders';
import { GLYPH_CELLS, GLYPH_ROWS } from './textures';

const probe = makeNearRoad();
const LOCAL: Basis = { o: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] };

/**
 * A monorail on a ring through the district, high over every road it crosses: a beam on pylons
 * (none of them near a road or inside a set piece) and two trains the vertex shader carries round.
 * Returns the ring, or null when the track leaves no room for one.
 */
export function buildMonorail(city: City, shared: Shared): { x: number; z: number; r: number; y: number } | null {
  const { bounds, flat, movers, track } = city;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const span = Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  if (span < 120) return null;
  const y = bounds.maxY + 16;
  // the widest ring that stays clear of every set piece standing taller than the beam
  let radius = 0;
  for (let r = Math.min(150, span * 0.8); r >= 60 && radius === 0; r -= 6) {
    let clear = true;
    for (let k = 0; k < 90 && clear; k++) {
      const a = (k / 90) * Math.PI * 2;
      if (inKeepout(city, cx + Math.cos(a) * r, cz + Math.sin(a) * r, 5, true)) clear = false;
    }
    if (clear) radius = r;
  }
  if (radius === 0) return null;
  shared.uRing.value.set(cx, cz, 0);
  const ring = uprightBasis([cx, 0, cz], [0, 0, -1]);
  const segments = city.quality === 'low' ? 40 : city.quality === 'high' ? 112 : 72;
  flat.torus(ring, radius, 0.85, y, segments, city.quality === 'low' ? 4 : 6, BODY.steel);
  flat.withAux([0.2, 3, 0], () => flat.torus(ring, radius, 0.22, y - 0.95, segments, 3, NEON.cyan, true));
  const pylons = city.quality === 'low' ? 10 : 18;
  for (let k = 0; k < pylons; k++) {
    const a = ((k + 0.5) / pylons) * Math.PI * 2;
    const x = cx + Math.cos(a) * radius;
    const z = cz + Math.sin(a) * radius;
    // a pylon stands only where no road and no set piece is anywhere near its foot
    if (nearestRoad(track, x, z, probe).clearance < 7 || inKeepout(city, x, z, 3)) continue;
    const p = uprightBasis([x, city.floorY, z], [Math.cos(a), 0, Math.sin(a)]);
    const H = y - city.floorY;
    flat.extrude(p, roundRect(1.5, 2.2, 0.6, 1), 0, H - 3.5, BODY.dark, { taper: 0.8, grade: [0.3, 1] });
    flat.extrude(moved(p, 0, H - 3.5, 0), roundRect(1.2, 1.8, 0.5, 1), 0, 2.8, BODY.steel, { taper: 1.7 });
    flat.extrude(moved(p, 0, H - 9, 0), roundRect(1.55, 2.2, 0.6, 1), 0, 0.7, NEON.magenta, { neon: true, capTop: false });
    keepout(city, [x, 0, z], 9);
  }
  // keep the towers off the line: they may stand beside it, not in it
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2;
    keepout(city, [cx + Math.cos(a) * radius, 0, cz + Math.sin(a) * radius], 6.5);
  }
  // two trains of chunky cars, half a ring apart
  const cars = city.quality === 'low' ? 3 : 5;
  const laps = 34;
  for (const start of [0.35, 0.35 + Math.PI]) {
    for (let c = 0; c < cars; c++) {
      const a = start - (c * 13.4) / radius;
      const o: V3 = [cx + Math.cos(a) * radius, y + 2.15, cz + Math.sin(a) * radius];
      // up is along the car: the lathe's axis lies along the rail
      const along: Basis = { o, r: [Math.cos(a), 0, Math.sin(a)], u: [-Math.sin(a), 0, Math.cos(a)], f: [0, 1, 0] };
      movers.withAux([0, 11, laps], () => {
        movers.lathe(
          along,
          [
            [0.5, -6.2],
            [1.55, -5.2],
            [1.85, -3.4],
            [1.85, 3.4],
            [1.55, 5.2],
            [0.5, 6.2],
          ],
          city.quality === 'low' ? 6 : 8,
          c === 0 ? BODY.light : BODY.steel,
          { squash: 0.9, grade: [1, 1] },
        );
        // window bands down both flanks and a skirt light
        for (const side of [-1.9, 1.9])
          movers.box(along, side - 0.08, side + 0.08, -3.6, 3.6, 0.05, 0.75, [1.15, 0.95, 0.55], { neon: true });
        movers.box(along, -0.5, 0.5, -4.6, 4.6, -1.75, -1.55, NEON.magenta, { neon: true });
        if (c === 0) movers.box(along, -0.9, 0.9, 6.0, 6.3, -0.5, 0.3, [2.2, 2.1, 1.7], { neon: true });
        if (c === cars - 1) movers.box(along, -0.9, 0.9, -6.3, -6.0, -0.5, 0.3, NEON.red, { neon: true });
      });
    }
  }
  return { x: cx, z: cz, r: radius, y };
}

/**
 * The airship: a fat, friendly hull with fins, a gondola and a ticker of lettering along both
 * flanks, cruising a wide circle above the skyline.
 */
export function buildAirship(city: City, mats: CityMaterials): Animated | null {
  const { rng } = city;
  const route = city.airship;
  if (!route) return null;
  const { x: cx, z: cz, r: radius } = route;
  const height = route.y;
  const hull = new Batch();
  const sides = city.quality === 'low' ? 8 : city.quality === 'high' ? 20 : 14;
  // the lathe's axis lies along the ship: nose toward +z
  const along: Basis = { o: [0, 0, 0], r: [1, 0, 0], u: [0, 0, 1], f: [0, 1, 0] };
  const profile: Array<[number, number]> = [];
  const L = 38;
  const steps = city.quality === 'low' ? 6 : 10;
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const z = -L + 2 * L * t;
    // fuller toward the nose, as a whale is
    const r = 13.5 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.62) + 0.2;
    profile.push([r, z]);
  }
  hull.lathe(along, profile, sides, [0.3, 0.2, 0.55], { grade: [0.75, 1.1] });
  // belly stripe and nose ring
  hull.box(LOCAL, -0.6, 0.6, -13.9, -13.3, -20, 22, NEON.cyan, { neon: true });
  hull.torus(along, 10.6, 0.45, 26, sides, 3, NEON.magenta, true);
  hull.torus(along, 12.6, 0.45, -8, sides, 3, NEON.amber, true);
  // tail fins: four tapered blades
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const fin: Basis = {
      o: [Math.cos(a) * 6, Math.sin(a) * 6, -30],
      r: [0, 0, 1],
      u: [Math.cos(a), Math.sin(a), 0],
      f: [-Math.sin(a), Math.cos(a), 0],
    };
    hull.extrude(fin, roundRect(6, 0.8, 0.6, 1), 0, 10, [0.42, 0.25, 0.7], { taper: 0.45 });
  }
  // gondola with lit windows, and two engine pods on stubby pylons
  hull.extrude({ ...LOCAL, o: [0, -17.2, 2] }, roundRect(3, 9, 2.2, 2), 0, 3.6, BODY.light, { capBottom: true });
  hull.box(LOCAL, -3.1, 3.1, -15.6, -14.7, -4, 8, [1.5, 1.3, 0.8], { neon: true });
  for (const side of [-1, 1]) {
    hull.box(LOCAL, side * 8, side * 14, -8.6, -7.8, -9, -6, BODY.steel);
    hull.lathe(
      { o: [side * 15, -8.2, -7.5], r: [1, 0, 0], u: [0, 0, 1], f: [0, 1, 0] },
      [
        [0.4, -4],
        [1.9, -2.6],
        [2.1, 1.5],
        [1.2, 3.2],
      ],
      8,
      BODY.light,
    );
    hull.box(LOCAL, side * 15 - 1.1, side * 15 + 1.1, -9.3, -7.1, -11.7, -11.4, NEON.amber, { neon: true });
  }
  // the ticker: lettering that runs along both flanks, on a dark panel proud of the hull
  const sign = new Batch(true);
  for (const side of [-1, 1]) {
    const panel: Basis = { o: [side * 13.2, 1.5, 0], r: [0, 0, -side], u: [0, 1, 0], f: [side, 0, 0] };
    hull.box(panel, -19, 19, -4.2, 4.2, -1.2, -0.2, BODY.panel);
    const row = rng.int(GLYPH_ROWS);
    sign.withAux([0.1, 3, 1], () =>
      sign.quad(at(panel, -18, -3.2, 0), at(panel, 18, -3.2, 0), at(panel, 18, 3.2, 0), at(panel, -18, 3.2, 0), NEON.amber, true, undefined, [
        0,
        row / GLYPH_CELLS,
        6 / GLYPH_CELLS,
        (row + 1) / GLYPH_CELLS,
      ]),
    );
  }
  const body = new Mesh(hull.build()!, mats.body);
  body.name = 'megacity-airship';
  const letters = new Mesh(sign.build()!, mats.sign);
  letters.name = 'megacity-airship-sign';
  const ship = new Group();
  ship.name = 'megacity-airship-group';
  ship.add(body, letters);
  ship.userData.ignoreRoadCheck = true;
  const a0 = rng.next() * Math.PI * 2;
  const rate = 11 / radius;
  const fly = (time: number): void => {
    const a = a0 + time * rate;
    ship.position.set(cx + Math.cos(a) * radius, height + Math.sin(time * 0.4) * 1.5, cz + Math.sin(a) * radius);
    ship.rotation.y = -a;
  };
  fly(0);
  return { object: ship, update: fly };
}

/** The koi in local space: nose toward +x, 2 units to the metre of nothing in particular. */
function koiGeometry(city: City): BufferGeometry {
  const fish = new Batch();
  const rings = city.quality === 'low' ? 9 : city.quality === 'high' ? 26 : 16;
  const sides = city.quality === 'low' ? 8 : city.quality === 'high' ? 16 : 12;
  const L = 24;
  // the body is a lathe along x, deeper than it is wide
  const along: Basis = { o: [0, 0, 0], r: [0, 1, 0], u: [1, 0, 0], f: [0, 0, 1] };
  const profile: Array<[number, number]> = [];
  for (let k = 0; k <= rings; k++) {
    const t = k / rings;
    const x = -L + 2 * L * t;
    const r = 6.2 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.94)), 0.75) * (0.45 + 0.55 * t) + 0.5;
    profile.push([r, x]);
  }
  const white: V3 = [1.25, 1.45, 1.7];
  const patches: readonly V3[] = [
    [1.9, 0.35, 1.1],
    [1.9, 0.9, 0.15],
    [0.2, 1.3, 1.9],
  ];
  fish.lathe(along, profile, sides, white, { neon: true, squash: 0.55 });
  // fins: a forked tail, a dorsal sail, two pectorals; all thin sheets of light
  const sheet = (pts: readonly V3[], c: V3): void => {
    for (let k = 1; k + 1 < pts.length; k += 2) fish.quad(pts[0]!, pts[k]!, pts[k + 1]!, pts[Math.min(k + 2, pts.length - 1)]!, c, true);
  };
  sheet(
    [
      [-L + 2, 0, 0],
      [-L - 14, 11, 0],
      [-L - 9, 4, 0],
      [-L - 6, 0, 0],
      [-L - 9, -4, 0],
      [-L - 14, -11, 0],
      [-L - 4, -1, 0],
    ],
    patches[0]!,
  );
  sheet(
    [
      [6, 5.5, 0],
      [0, 12.5, 0],
      [-8, 9.5, 0],
      [-13, 4.5, 0],
      [-4, 5.2, 0],
    ],
    patches[1]!,
  );
  for (const side of [-1, 1])
    sheet(
      [
        [9, -2.5, side * 2.6],
        [4, -9, side * 8],
        [0, -8, side * 9],
        [2, -3, side * 3],
      ],
      patches[2]!,
    );
  // whiskers
  for (const side of [-1, 1])
    fish.tube(
      [
        [L - 2, -1.5, side * 1.6],
        [L + 3, -3.5, side * 4],
        [L + 4, -7, side * 5],
      ],
      0.3,
      3,
      patches[1]!,
      true,
    );
  const g = fish.build()!;
  // koi markings: big blotches of colour on the back, by where the vertex sits
  const position = g.getAttribute('position');
  const color = g.getAttribute('color') as BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (Math.abs(z) > 4 || x < -L + 1 || color.getX(i) !== white[0]) continue;
    const blot = Math.sin(x * 0.33 + 1.3) + Math.sin(x * 0.17 + z * 0.9) * 0.6 + y * 0.12;
    if (blot > 0.75) {
      const c = patches[Math.abs(Math.floor(x * 0.11 + 7)) % 2]!;
      color.setXYZ(i, c[0], c[1], c[2]);
    }
  }
  return g;
}

/**
 * The hero hologram: a koi of scan lines forty-odd metres long, swimming a slow circle over the
 * arcade tower (or over the middle of a track without one), on a cone of projector light.
 */
export function buildKoi(city: City, mats: CityMaterials): Animated | null {
  const { bounds } = city;
  const hero = city.hero ?? {
    x: (bounds.minX + bounds.maxX) / 2,
    y: bounds.maxY + 60,
    z: (bounds.minZ + bounds.maxZ) / 2,
  };
  const mesh = new Mesh(koiGeometry(city), mats.koi);
  mesh.name = 'megacity-koi';
  mesh.frustumCulled = false;
  mesh.userData.ignoreRoadCheck = true;
  mesh.scale.setScalar(1.3);
  const radius = 30;
  const y = hero.y + 26;
  const swim = (time: number): void => {
    const a = time * 0.16;
    mesh.position.set(hero.x + Math.cos(a) * radius, y + Math.sin(time * 0.5) * 2.5, hero.z + Math.sin(a) * radius);
    mesh.rotation.y = -a - Math.PI / 2;
    mesh.rotation.z = Math.sin(time * 0.5 + 1) * 0.08;
  };
  swim(0);
  return { object: mesh, update: swim };
}

/** The projector under the koi: a ring of lamps on a roof throwing a cone of light up into the rain. */
export function koiProjector(city: City, top: Basis, radius: number): void {
  const { flat } = city;
  flat.torus(top, radius, 0.5, 0.6, 10, 4, BODY.light);
  flat.withAux([0.5, 3, 0], () => flat.torus(top, radius * 0.8, 0.3, 0.9, 10, 3, NEON.cyan, true));
  for (let k = 0; k < 2; k++) {
    const a = (k / 2) * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    beam(
      city,
      at(top, -c * radius, 0.8, -s * radius),
      at(top, c * radius, 0.8, s * radius),
      at(top, c * 30, 30, s * 30),
      at(top, -c * 30, 30, -s * 30),
      NEON.cyan,
      0.22,
    );
  }
}
