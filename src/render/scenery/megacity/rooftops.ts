/** What stands on a roof: tanks, vents, antennae, skylights, a landing pad. Seen from the road above. */
import { at, moved, type Basis } from './batch';
import { BODY, NEON, NEON_LIST, type City } from './city';

/** One water tank on legs. */
export function tank(city: City, b: Basis, radius: number, height: number): void {
  city.flat.box(b, -radius * 0.7, radius * 0.7, 0, 1.2, -radius * 0.7, radius * 0.7, BODY.dark, {
    skipBottom: true,
  });
  city.flat.prism(b, radius, radius, 1.2, 1.2 + height, 8, BODY.light);
  city.flat.prism(
    b,
    radius * 1.04,
    radius * 1.04,
    1.2 + height * 0.7,
    1.2 + height * 0.82,
    8,
    NEON.amber,
    true,
    false,
  );
}

/** A box of machinery with a glowing grille on top. */
export function vent(city: City, b: Basis, w: number, d: number, h: number): void {
  city.flat.box(b, -w, w, 0, h, -d, d, BODY.steel, { skipBottom: true });
  city.flat.quad(
    at(b, -w * 0.7, h + 0.05, -d * 0.7),
    at(b, w * 0.7, h + 0.05, -d * 0.7),
    at(b, w * 0.7, h + 0.05, d * 0.7),
    at(b, -w * 0.7, h + 0.05, d * 0.7),
    [0.04, 0.2, 0.26],
    true,
    b.u,
  );
}

/** A mast with a blinking light on top. */
export function antenna(city: City, b: Basis, height: number): void {
  city.flat.box(b, -0.9, 0.9, 0, 1.4, -0.9, 0.9, BODY.steel, { skipBottom: true });
  city.flat.box(b, -0.22, 0.22, 1.4, height, -0.22, 0.22, BODY.light, { skipBottom: true });
  city.flat.box(b, -1.5, 1.5, height * 0.62, height * 0.62 + 0.25, -0.12, 0.12, BODY.light);
  city.beacons.push({
    p: at(b, 0, height + 0.5, 0),
    color: NEON.red,
    size: 1.1,
    period: city.rng.range(1.2, 2.4),
    phase: city.rng.next(),
    duty: 0.4,
  });
}

/** A landing pad painted on the roof: a ring, a cross and four corner lights. */
export function landingPad(city: City, b: Basis, radius: number): void {
  const color = NEON_LIST[city.rng.int(3)]!;
  city.flat.flatRing(b, radius * 0.82, radius, 0.12, 12, color);
  city.flat.box(b, -radius * 0.5, radius * 0.5, 0.08, 0.16, -0.35, 0.35, NEON.white, {
    neon: true,
    skipBottom: true,
  });
  city.flat.box(b, -0.35, 0.35, 0.08, 0.16, -radius * 0.5, radius * 0.5, NEON.white, {
    neon: true,
    skipBottom: true,
  });
}

/** Fills a roof of half-size hx × hz with a few things. `above` is the roof's height over the road. */
export function roofProps(city: City, top: Basis, hx: number, hz: number, above: number): void {
  const { rng } = city;
  // a parapet light along the edge makes the roof read as a shape from above
  const edge = NEON_LIST[rng.weighted([3, 3, 2])]!;
  city.flat.box(top, -hx, hx, 0, 0.5, -hz, -hz + 0.4, edge, { neon: true, skipBottom: true });
  city.flat.box(top, -hx, hx, 0, 0.5, hz - 0.4, hz, edge, { neon: true, skipBottom: true });
  const count = Math.round((1 + rng.int(3)) * (0.5 + 0.5 * city.density));
  if (hx > 9 && hz > 9 && rng.chance(0.3)) {
    landingPad(city, top, Math.min(hx, hz) * 0.55);
    return;
  }
  for (let k = 0; k < count; k++) {
    const spot = moved(top, rng.range(-0.6, 0.6) * hx, 0, rng.range(-0.6, 0.6) * hz);
    const kind = rng.int(4);
    if (kind === 0) tank(city, spot, rng.range(1.6, 2.6), rng.range(2.5, 4));
    else if (kind === 1) vent(city, spot, rng.range(1.2, 2.6), rng.range(1.2, 2.2), rng.range(1, 2.2));
    // masts only on roofs that stay below the road, where a thin line cannot hide anything
    else if (kind === 2 && above < 0) antenna(city, spot, rng.range(6, 14));
    else
      city.flat.box(spot, -2, 2, 0.05, 0.25, -1.2, 1.2, [0.16, 0.7, 0.85], { neon: true, skipBottom: true });
  }
}
