/**
 * What stands on a roof: water tanks on legs, vent housings that breathe steam, antenna clusters,
 * gardens under glass ribs, landing pads with a parked shuttle. Seen from the road above.
 */
import { at, moved, polygon, roundRect, turned, type Basis } from './batch';
import { BODY, NEON, NEON_LIST, halo, lightPool, steam, wantsHalo, type City } from './city';

/** One water tank on four legs, with a conical lid and a lit hoop. */
export function tank(city: City, b: Basis, radius: number, height: number): void {
  const { flat } = city;
  for (const [d, a] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const)
    flat.box(moved(b, d * radius * 0.6, 0, a * radius * 0.6), -0.18, 0.18, 0, 1.5, -0.18, 0.18, BODY.dark, {
      skipBottom: true,
    });
  flat.lathe(
    b,
    [
      [radius * 0.7, 1.1],
      [radius, 1.5],
      [radius, 1.2 + height],
      [radius * 0.55, 1.9 + height],
      [0.15, 2.2 + height],
    ],
    city.quality === 'low' ? 6 : 10,
    BODY.light,
    { grade: [0.55, 1.1] },
  );
  flat.torus(b, radius * 1.03, 0.14, 1.2 + height * 0.75, city.quality === 'low' ? 6 : 10, 3, NEON.amber, true);
}

/** A rounded machine housing with a fan ring on top and a glowing grille; some of them steam. */
export function vent(city: City, b: Basis, w: number, d: number, h: number): void {
  const { flat, rng } = city;
  flat.extrude(b, roundRect(w, d, Math.min(w, d) * 0.35, 1), 0, h, BODY.steel, { grade: [0.6, 1.05] });
  const r = Math.min(w, d) * 0.7;
  flat.torus(b, r, 0.22, h + 0.2, 8, 3, BODY.light);
  flat.extrude(b, polygon(r * 0.8, 8), h, h + 0.12, [0.06, 0.3, 0.4], { neon: true });
  if (rng.chance(0.45)) steam(city, at(b, 0, h + 0.3, 0), 1.6 + r * 1.4);
}

/** A cluster of masts with a dish and a blinking light on the tallest. */
export function antenna(city: City, b: Basis, height: number): void {
  const { flat, rng } = city;
  flat.extrude(b, roundRect(1.1, 1.1, 0.3, 1), 0, 1.3, BODY.steel);
  flat.extrude(moved(b, 0, 1.3, 0), polygon(0.3, 5), 0, height - 1.3, BODY.light, { taper: 0.3 });
  flat.extrude(moved(b, 0.7, 1.3, 0.3), polygon(0.18, 4), 0, height * 0.55, BODY.light, { taper: 0.4 });
  flat.extrude(moved(b, -0.6, 1.3, -0.4), polygon(0.18, 4), 0, height * 0.4, BODY.light, { taper: 0.4 });
  flat.box(b, -1.5, 1.5, height * 0.62, height * 0.62 + 0.25, -0.12, 0.12, BODY.light);
  // a dish, tilted up at the sky
  const dish: Basis = { o: at(b, 0.5, height * 0.42, 0), r: b.f, u: [b.r[0] * 0.7, 0.7, b.r[2] * 0.7], f: b.u };
  flat.ball(dish, 1.1, 8, 2, BODY.roof, { dome: true, flatten: 0.45 });
  city.beacons.push({
    p: at(b, 0, height + 0.5, 0),
    color: NEON.red,
    size: 1.1,
    period: rng.range(1.2, 2.4),
    phase: rng.next(),
    duty: 0.4,
  });
}

/** A chunky shuttle parked on the basis: nose toward +f. */
export function shuttle(city: City, b: Basis, scale = 1): void {
  const { flat, rng } = city;
  const tint = NEON_LIST[rng.int(3)]!;
  const along: Basis = { o: at(b, 0, 1.1 * scale, 0), r: b.r, u: b.f, f: b.u };
  flat.lathe(
    along,
    [
      [0.3 * scale, -3.1 * scale],
      [1.15 * scale, -2.5 * scale],
      [1.3 * scale, -0.4 * scale],
      [1.1 * scale, 1.6 * scale],
      [0.35 * scale, 3 * scale],
    ],
    8,
    BODY.light,
    { squash: 0.8, grade: [1, 1] },
  );
  flat.ball(moved(b, 0, 1.55 * scale, 0.9 * scale), 0.75 * scale, 6, 2, [0.16, 0.55, 0.75], { dome: true });
  for (const side of [-1, 1]) {
    flat.extrude(
      { o: at(b, side * 1.1 * scale, 0.9 * scale, -1.6 * scale), r: b.f, u: [b.r[0] * side, 0, b.r[2] * side], f: b.u },
      roundRect(1.1 * scale, 0.16 * scale, 0.1 * scale, 1),
      0,
      1.5 * scale,
      BODY.steel,
      { taper: 0.5 },
    );
    flat.box(b, side * 0.9 * scale - 0.1, side * 0.9 * scale + 0.1, 0, 0.5 * scale, -0.8 * scale, 0.8 * scale, BODY.dark);
  }
  flat.box(b, -0.5 * scale, 0.5 * scale, 0.7 * scale, 1.5 * scale, -3.25 * scale, -3.05 * scale, tint, { neon: true });
}

/** A raised landing pad: a disc with a lit rim, a cross, and sometimes a shuttle parked on it. */
export function landingPad(city: City, b: Basis, radius: number): void {
  const { flat, rng } = city;
  const color = NEON_LIST[rng.int(3)]!;
  const sides = city.quality === 'low' ? 8 : city.quality === 'high' ? 18 : 14;
  flat.lathe(
    b,
    [
      [radius * 0.85, 0],
      [radius, 0.35],
      [radius, 0.6],
      [radius * 0.95, 0.7],
    ],
    sides,
    BODY.steel,
    { grade: [0.7, 1] },
  );
  flat.extrude(b, polygon(radius * 0.95, sides), 0.69, 0.7, BODY.deck);
  flat.withAux([rng.next(), 3, 0], () => flat.torus(b, radius * 0.98, 0.16, 0.72, sides, 3, color, true));
  flat.box(b, -radius * 0.5, radius * 0.5, 0.7, 0.78, -0.3, 0.3, NEON.white, { neon: true, skipBottom: true });
  flat.box(b, -0.3, 0.3, 0.7, 0.78, -radius * 0.5, radius * 0.5, NEON.white, { neon: true, skipBottom: true });
  if (radius > 3.2 && rng.chance(0.6)) shuttle(city, turned(moved(b, 0, 0.72, 0), rng.range(0, 6)), Math.min(1.5, radius / 4.2));
  if (wantsHalo(city)) halo(city, at(b, 0, 1.2, 0), radius * 2.4, color, 0.12);
}

/** A roof garden under ribs of glass: bushes in a ring bed, a lamp in the middle. */
export function garden(city: City, b: Basis, radius: number): void {
  const { flat, rng } = city;
  const sides = city.quality === 'low' ? 6 : 10;
  flat.extrude(b, polygon(radius, sides), 0, 0.6, BODY.steel);
  const bushes = city.quality === 'low' ? 3 : city.quality === 'high' ? 9 : 6;
  for (let k = 0; k < bushes; k++) {
    const a = (k / bushes) * Math.PI * 2 + rng.next();
    const r = radius * rng.range(0.25, 0.62);
    flat.ball(moved(b, Math.cos(a) * r, 0.5, Math.sin(a) * r), radius * rng.range(0.2, 0.32), 6, 2, [0.05, 0.42, 0.24], {
      dome: true,
      flatten: rng.range(0.8, 1.5),
      grade: [0.5, 1.5],
    });
  }
  // ribs: half hoops of light meeting over the middle
  const ribs = city.quality === 'low' ? 2 : city.quality === 'high' ? 4 : 3;
  for (let k = 0; k < ribs; k++) {
    const rib = turned(moved(b, 0, 0.6, 0), (k / ribs) * Math.PI);
    const standing: Basis = { o: rib.o, r: rib.r, u: rib.f, f: rib.u };
    flat.torus(standing, radius * 0.96, 0.13, 0, city.quality === 'low' ? 6 : 10, 3, [0.5, 1.5, 1.7], true, [0, Math.PI]);
  }
  flat.box(moved(b, 0, 0.6, 0), -0.12, 0.12, 0, radius * 0.5, -0.12, 0.12, BODY.light);
  flat.ball(moved(b, 0, 0.6 + radius * 0.5, 0), 0.4, 6, 3, [1.7, 1.5, 0.9], { neon: true });
  lightPool(city, moved(b, 0, 0.75, 0), radius * 1.3, radius * 1.3, [0.3, 1, 0.6], 0.16);
}

/** Fills a roof of half-size hx × hz with a few things. `above` is the roof's height over the road. */
export function roofProps(city: City, top: Basis, hx: number, hz: number, above: number): void {
  const { rng, flat } = city;
  // a parapet light along the edge makes the roof read as a shape from above
  const edge = NEON_LIST[rng.weighted([3, 3, 2])]!;
  flat.box(top, -hx, hx, 0, 0.5, -hz, -hz + 0.4, edge, { neon: true, skipBottom: true });
  flat.box(top, -hx, hx, 0, 0.5, hz - 0.4, hz, edge, { neon: true, skipBottom: true });
  const count = Math.round((1 + rng.int(3)) * (0.5 + 0.5 * city.density)) + (city.quality === 'high' ? 2 : 0);
  const big = hx > 8 && hz > 8;
  if (big && rng.chance(0.3)) {
    landingPad(city, top, Math.min(hx, hz) * 0.6);
    return;
  }
  if (big && rng.chance(0.3)) {
    garden(city, top, Math.min(hx, hz) * 0.62);
    return;
  }
  for (let k = 0; k < count; k++) {
    const spot = moved(top, rng.range(-0.6, 0.6) * hx, 0, rng.range(-0.6, 0.6) * hz);
    const kind = rng.int(4);
    if (kind === 0) tank(city, spot, rng.range(1.6, 2.6), rng.range(2.5, 4));
    else if (kind === 1) vent(city, spot, rng.range(1.4, 2.6), rng.range(1.4, 2.2), rng.range(1, 2.2));
    // masts only on roofs that stay below the road, where a thin line cannot hide anything
    else if (kind === 2 && above < 0) antenna(city, spot, rng.range(6, 14));
    else {
      // a skylight: a low glazed lantern with light coming up through it
      flat.extrude(spot, roundRect(2.2, 1.3, 0.4, 1), 0, 0.5, BODY.steel);
      flat.extrude(moved(spot, 0, 0.5, 0), roundRect(1.9, 1.0, 0.3, 1), 0, 0.5, [0.16, 0.7, 0.85], { neon: true, taper: 0.7 });
    }
  }
}
