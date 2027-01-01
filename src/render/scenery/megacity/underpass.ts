/**
 * The inside of the underpass and the arches round its mouths. The track renderer draws the tube
 * (walls, ceiling, light frames); this makes it a place: buttressed arches with a neon lip and a
 * name over each mouth, pilasters with haunches, cable trunks in the upper corners, wall lamps
 * that streak past, chevrons running along the walls the way the karts drive, posters in an
 * alphabet nobody reads, fans turning behind lit grilles in the ceiling and drips off the lintel.
 *
 * Everything is built in the road's own frame. Solid parts hug the walls (less than 0.3 m proud
 * below head height) or sit in the upper corners; what lies flat on a wall or the ceiling is light
 * only, drawn with the sign and fx materials.
 */
import { at, scaled, type Basis, type V3 } from './batch';
import { BODY, NEON, glyphLine, halo, pictogram, roadBasis, wantsHalo, type City } from './city';

/** The renderer's tunnel: its ceiling height, and how far before the first roofed sample it starts. */
const CEILING = 6.5;
const LEAD = 1;
const STEP = 2;

const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];

/** An upright panel on a wall: it faces into the tunnel, its width runs along the road. */
function wallPanel(b: Basis, side: -1 | 1, edge: number, inset: number, h: number): Basis {
  const inward = side < 0 ? b.r : neg(b.r);
  // width runs against the traffic on the right wall and with it on the left, as a reader would see it
  return { o: at(b, side * (edge - inset), h, 0), f: inward, u: b.u, r: side < 0 ? b.f : neg(b.f) };
}

/**
 * The arch in front of a tunnel mouth at `s`: two buttressed legs, a lintel carrying the tunnel's
 * name, a neon lip round the opening and a curtain of drips. `out` is -1 when the open road lies
 * behind `s` (the way in), +1 when it lies ahead (the way out).
 */
function mouthArch(city: City, ribbon: number, s: number, out: -1 | 1): void {
  const { track, flat } = city;
  const F = roadBasis(track, ribbon, s + out * (LEAD + 0.2));
  const depth = LEAD + 1.5;
  // a basis lying on its back: "up" runs out of the mouth along the road, "forward" is the road's up
  const lying: Basis = {
    o: at(F.b, 0, 0, -out * (LEAD + 0.2)),
    r: F.b.r,
    u: out > 0 ? F.b.f : neg(F.b.f),
    f: F.b.u,
  };
  const top = CEILING + 3.9;
  const under = CEILING + 1.55;
  for (const side of [-1, 1] as const) {
    const e = (side < 0 ? F.left : F.right) + 0.72;
    const leg: Array<[number, number]> = [
      [e, -2.2],
      [e + 2.9, -2.2],
      [e + 2.9, 0.5],
      [e + 2.1, 1.9],
      [e + 2.1, top - 1.5],
      [e + 0.9, top],
      [e, top],
    ];
    const outline = leg.map(([d, h]): [number, number] => [side * d, h]);
    if (side < 0) outline.reverse();
    flat.extrude(lying, outline, 0, depth, BODY.steel, { grade: [0.8, 1.05] });
    // a lit collar round the foot of each leg and a lamp on its face
    flat.box(lying, side * (e - 0.05), side * (e + 2.15), depth, depth + 0.12, 2.3, 2.75, side < 0 ? NEON.magenta : NEON.cyan, {
      neon: true,
    });
    flat.box(lying, side * (e + 0.85), side * (e + 1.25), depth, depth + 0.16, 3.9, 6.1, scaled(NEON.amber, 0.72), { neon: true });
    if (wantsHalo(city)) halo(city, at(lying, side * (e + 1.05), depth + 0.4, 5), 5, NEON.white, 0.3);
  }
  // the lintel between the legs, with a bevelled cornice and a keystone
  const l = F.left + 0.72;
  const r = F.right + 0.72;
  flat.box(lying, -l, r, 0, depth, under, top, BODY.dark);
  flat.box(lying, -l - 0.5, r + 0.5, 0, depth + 0.35, top, top + 0.55, BODY.light);
  flat.box(lying, -l + 0.8, r - 0.8, 0, depth + 0.15, top + 0.55, top + 0.95, BODY.steel);
  // brackets under the cornice, like the teeth of a comb
  for (let x = -l + 2; x <= r - 2; x += 4) flat.box(lying, x - 0.35, x + 0.35, depth, depth + 0.3, top - 0.7, top, BODY.roof);
  // the neon lip: one tube round the opening with rounded shoulders
  const lip: V3[] = [];
  const ll = l + 0.42;
  const rr = r + 0.42;
  const hh = under + 0.32;
  const reach = depth + 0.1;
  lip.push(at(lying, -ll, reach, 0.3), at(lying, -ll, reach, hh - 1.1));
  for (let k = 1; k <= 3; k++) {
    const a = (k / 4) * (Math.PI / 2);
    lip.push(at(lying, -ll + 1.1 * (1 - Math.cos(a)), reach, hh - 1.1 + 1.1 * Math.sin(a)));
  }
  lip.push(at(lying, -ll + 1.1, reach, hh), at(lying, rr - 1.1, reach, hh));
  for (let k = 1; k <= 3; k++) {
    const a = (k / 4) * (Math.PI / 2);
    lip.push(at(lying, rr - 1.1 * (1 - Math.sin(a)), reach, hh - 1.1 + 1.1 * Math.cos(a)));
  }
  lip.push(at(lying, rr, reach, hh - 1.1), at(lying, rr, reach, 0.3));
  flat.withAux([0.37, 3, 0], () => flat.tube(lip, 0.17, city.quality === 'low' ? 4 : 6, NEON.amber, true));
  // the name of the tunnel on the lintel, and what it asks of you underneath
  const face: Basis = {
    o: at(lying, 0, depth + 0.06, (under + top) / 2 + 0.25),
    f: lying.u,
    u: F.b.u,
    r: out > 0 ? F.b.r : neg(F.b.r),
  };
  const width = Math.min(15, l + r - 6);
  glyphLine(city, { ...face, o: at(face, 0, 0.35, 0) }, width, 1.5, 7, NEON.white, 40 + out);
  glyphLine(city, { ...face, o: at(face, 0, -0.85, 0) }, width * 0.7, 0.6, 8, NEON.cyan, 40 + out, 3, out);
  for (const side of [-1, 1])
    pictogram(city, { ...face, o: at(face, side * (width / 2 + 2.2), 0, 0) }, 3.2, 1.7, 7, NEON.amber, 40 + out, side * out < 0);
  // rain runs off the lintel: a curtain of drips across the mouth, seen through
  if (city.quality !== 'low') {
    const x0 = -F.left + 0.3;
    const x1 = F.right - 0.3;
    city.fx.withAux([city.rng.next(), 6, Math.round((x1 - x0) * 1.6)], () =>
      city.fx.quad(
        at(lying, x0, depth - 0.3, 0.2),
        at(lying, x1, depth - 0.3, 0.2),
        at(lying, x1, depth - 0.3, under),
        at(lying, x0, depth - 0.3, under),
        [0.36, 0.5, 0.8],
        true,
      ),
    );
  }
}

/** Dresses the inside of the roofed stretch s0..s1 of a ribbon and frames both its mouths. */
export function tunnelInterior(city: City, ribbon: number, s0: number, s1: number): void {
  const { track, flat, sign } = city;
  const low = city.quality === 'low';
  mouthArch(city, ribbon, s0, -1);
  mouthArch(city, ribbon, s1, 1);

  const from = s0 + 1;
  const count = Math.floor((s1 - 1 - from) / STEP);
  if (count < 4) return;
  const trunks: V3[][] = [[], [], [], []];
  let poster = 0;
  for (let i = 0; i <= count; i++) {
    const s = from + i * STEP;
    const F = roadBasis(track, ribbon, s);
    const G = roadBasis(track, ribbon, Math.min(s + STEP, s1 - 1));
    for (const side of [-1, 1] as const) {
      const edge = side < 0 ? F.left : F.right;
      const edgeG = side < 0 ? G.left : G.right;
      const tint = side < 0 ? NEON.magenta : NEON.cyan;
      // cable trunks in the upper corner: a fat duct and a thin lit conduit under it
      // (tucked closer to the wall where the tunnel bends, for the same reason as `proud` below)
      trunks[side < 0 ? 0 : 1]!.push(at(F.b, side * (edge - 0.3 + Math.min(0.16, 8 * Math.abs(F.curvature))), CEILING - 0.46, 0));
      trunks[side < 0 ? 2 : 3]!.push(at(F.b, side * (edge - 0.16), CEILING - 0.98, 0));
      // chevrons run along the wall the way the karts drive
      if (i < count) {
        const u0 = (i * STEP) / 3.2;
        const u1 = ((i + 1) * STEP) / 3.2;
        sign.withAux([0.11, 7, 0], () =>
          sign.quad(
            at(F.b, side * (edge - 0.05), 1.55, 0),
            at(G.b, side * (edgeG - 0.05), 1.55, 0),
            at(G.b, side * (edgeG - 0.05), 2.35, 0),
            at(F.b, side * (edge - 0.05), 2.35, 0),
            scaled(tint, 0.5),
            true,
            undefined,
            [u0, 0.02, u1, 0.98],
          ),
        );
      }
      const inward = side < 0 ? F.b.r : neg(F.b.r);
      // how far a solid part may stand off the wall: less where the tunnel bends, because the
      // corridor is measured from the neighbouring stretches of road as well
      const proud = Math.max(0.08, 0.2 - 6 * Math.abs(F.curvature));
      if (i % 4 === 2) {
        // a pilaster with a darker foot, a bevelled haunch under the ceiling and a bracket for the trunks
        flat.box(F.b, side * edge, side * (edge - proud), 0, 4.9, -0.5, 0.5, BODY.light);
        flat.box(F.b, side * edge, side * (edge - proud - 0.02), 0, 1.25, -0.62, 0.62, BODY.dark);
        flat.quad(
          at(F.b, side * (edge - proud), 4.9, -0.5),
          at(F.b, side * (edge - proud), 4.9, 0.5),
          at(F.b, side * (edge - proud - 0.32), 5.45, 0.5),
          at(F.b, side * (edge - proud - 0.32), 5.45, -0.5),
          BODY.steel,
          false,
          inward,
        );
        flat.box(F.b, side * edge, side * (edge - proud - 0.32), 5.45, CEILING - 0.02, -0.5, 0.5, BODY.steel);
        flat.box(F.b, side * (edge - proud), side * (edge - proud - 0.02), 1.5, 4.3, -0.09, 0.09, tint, { neon: true });
        // a clamp round the trunk where the haunch carries it
        if (!low && Math.abs(F.curvature) < 0.004 && i > 8 && i < count - 6) {
          const clamp: Basis = { o: at(F.b, side * (edge - 0.3), CEILING - 0.46, 0), r: F.b.r, u: F.b.f, f: F.b.u };
          flat.torus(clamp, 0.25, 0.055, -0.32, 8, 4, BODY.light);
          flat.torus(clamp, 0.25, 0.055, 0.32, 8, 4, BODY.light);
        }
      } else if (i % 4 === 0 && i > 0 && i < count) {
        const bay = i / 4;
        if (bay % 3 === 1 && (bay % 2 === 0 ? side < 0 : side > 0) && poster < 4) {
          // a poster: a dark board in a lit frame, a picture and two lines nobody can read
          poster++;
          const board = wallPanel(F.b, side, edge, 0, 3.75);
          flat.box(board, -2.5, 2.5, -1.25, 1.25, 0, 0.08, BODY.panel);
          for (const [x0, x1, y0, y1] of [
            [-2.62, 2.62, 1.25, 1.4],
            [-2.62, 2.62, -1.4, -1.25],
            [-2.62, -2.5, -1.25, 1.25],
            [2.5, 2.62, -1.25, 1.25],
          ] as const)
            flat.box(board, x0, x1, y0, y1, 0, 0.13, poster % 2 === 0 ? NEON.amber : tint, { neon: true });
          const art = wallPanel(F.b, side, edge, 0.11, 3.75);
          pictogram(city, { ...art, o: at(art, -1.45, 0, 0) }, 1.9, 1.9, poster % 2 === 0 ? 6 : 5, NEON.white, 50 + poster);
          glyphLine(city, { ...art, o: at(art, 0.95, 0.45, 0) }, 2.6, 0.9, 3, NEON.amber, 50 + poster);
          glyphLine(city, { ...art, o: at(art, 0.95, -0.55, 0) }, 2.6, 0.5, 6, NEON.cyan, 50 + poster);
        } else {
          // a wall lamp: a pill of light in a dark tray
          const lamp: Basis = { o: at(F.b, side * edge, 3.5, 0), r: F.b.f, u: inward, f: F.b.u };
          flat.box(lamp, -1.25, 1.25, 0, 0.07, -0.34, 0.34, BODY.dark);
          flat.extrude(
            lamp,
            [
              [-0.85, -0.17],
              [0.85, -0.17],
              [1.02, 0],
              [0.85, 0.17],
              [-0.85, 0.17],
              [-1.02, 0],
            ],
            0.07,
            proud - 0.04,
            scaled(NEON.white, 0.95),
            { neon: true },
          );
          if (low) halo(city, at(lamp, 0, 0.3, 0), 3.2, NEON.white, 0.22);
        }
      }
    }
    // a fan turning behind a lit grille in the ceiling, every 16 m, between the light strips
    if (i % 8 === 4) {
      const R = Math.min(1.7, F.half * 0.5 - 0.5);
      if (R > 0.8)
        sign.withAux([(i * 0.37) % 1, 9, 0], () =>
          sign.quad(
            at(F.b, -R, CEILING - 0.07, -R),
            at(F.b, R, CEILING - 0.07, -R),
            at(F.b, R, CEILING - 0.07, R),
            at(F.b, -R, CEILING - 0.07, R),
            scaled(NEON.white, 0.55),
            true,
          ),
        );
    }
  }
  const sides = low ? 4 : city.quality === 'high' ? 8 : 6;
  flat.tube(trunks[0]!, 0.24, sides, BODY.roof);
  flat.tube(trunks[1]!, 0.24, sides, BODY.roof);
  flat.tube(trunks[2]!, 0.09, 4, scaled(NEON.amber, 0.8), true);
  flat.tube(trunks[3]!, 0.09, 4, scaled(NEON.amber, 0.8), true);
}
