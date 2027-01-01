/**
 * The plants, stones and small animals the scatter is made of, as unit shapes (base at the origin,
 * growing along +Y). Glowing parts are white: each instance tints them with its own hue. Every
 * piece carries its wind weight and pulse code (see shaders.ts), so one shader animates them all.
 * `detail` is 0 on Low, 1 on Medium, 2 on High: the silhouette is the same, the roundness grows.
 */
import {
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  Matrix4,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  type BufferAttribute,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { C, GLOW, gridGeometry, painted, tubeGeometry, type Paint } from './kit';

const WHITE = 0xffffff;

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

function piece(
  geo: BufferGeometry,
  paint: Paint,
  x = 0,
  y = 0,
  z = 0,
  sx = 1,
  sy = 1,
  sz = 1,
  rotX = 0,
  rotZ = 0,
): BufferGeometry {
  const m = new Matrix4().makeTranslation(x, y, z);
  if (rotX !== 0) m.multiply(new Matrix4().makeRotationX(rotX));
  if (rotZ !== 0) m.multiply(new Matrix4().makeRotationZ(rotZ));
  m.multiply(new Matrix4().makeScale(sx, sy, sz));
  return painted(geo, paint, m);
}

function lathe(profile: ReadonlyArray<readonly [number, number]>, segments: number): LatheGeometry {
  return new LatheGeometry(
    profile.map(([r, y]) => new Vector2(Math.max(r, 0.001), y)),
    segments,
  );
}

/** Alternates the brightness of a turned piece by sector: gills, ribs, petals. */
function striped(g: BufferGeometry, sectors: number, dark: number): BufferGeometry {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color') as BufferAttribute;
  for (let i = 0; i < pos.count; i += 3) {
    const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    const k = Math.floor(((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * sectors);
    if (k % 2 === 0) continue;
    for (let j = 0; j < 3; j++)
      col.setXYZ(i + j, col.getX(i + j) * dark, col.getY(i + j) * dark, col.getZ(i + j) * dark);
  }
  return g;
}

const STEM: Paint = { c: 0x24484e, c2: 0xa8d0c4, gain: 0.85, facet: 0.5, ao: 0.5 };
// big surfaces stay under 1.0 so that they do not bloom; the small lights on them do
const CAP_GAIN = 1.0;

interface CapOptions {
  /** Radius of the rim and height of the dome above it. */
  r: number;
  h: number;
  /** Height of the cap's rim above the ground. */
  y: number;
  /** 0 = round dome, 1 = pointed bell. */
  point: number;
  spots: number;
  drops: number;
}

/**
 * A chunky cap: the rim rolls under into a gilled underside that glows, spots sit on the dome and
 * little lights hang from the edge on threads. Everything bobs a little in the wind.
 */
function cap(o: CapOptions, detail: number, bob: number): BufferGeometry[] {
  const seg = [6, 8, 10][detail]!;
  const { r, h, y } = o;
  const k = o.point;
  const parts: BufferGeometry[] = [];
  const dome: Array<[number, number]> = [
    [r * 0.86, -0.16 * h],
    [r, 0.02 * h],
    [r * (0.93 - 0.1 * k), 0.3 * h],
    [r * (0.72 - 0.22 * k), 0.62 * h],
    [r * (0.4 - 0.16 * k), 0.88 * h],
    [0, h],
  ];
  if (detail < 2) dome.splice(3, 1);
  if (detail === 0) dome.splice(2, 1);
  parts.push(
    piece(lathe(dome, seg), { c: WHITE, c2: 0x6c6c6c, gain: CAP_GAIN, facet: 0.5, wind: bob, fx: 0.6 }, 0, y),
  );
  // gills: a shallow funnel back to the stem, striped light and dark
  parts.push(
    striped(
      piece(
        lathe(
          [
            [r * 0.12, 0.1 * h],
            [r * 0.86, -0.16 * h],
          ],
          detail === 0 ? seg : seg * 2,
        ),
        { c: WHITE, gain: 1.35, wind: bob, fx: 1 },
        0,
        y,
      ),
      detail === 0 ? seg : seg * 2,
      0.42,
    ),
  );
  const spots = Math.min(o.spots, [3, 4, 6][detail]!);
  for (let i = 0; i < spots; i++) {
    const a = i * 2.4 + 0.5;
    const u = 0.25 + 0.55 * ((i * 0.618) % 1);
    const rr = r * (0.93 - 0.1 * k) * (1 - u * 0.75);
    const s = r * (0.09 + 0.07 * ((i * 0.37) % 1));
    parts.push(
      piece(
        new OctahedronGeometry(1, 0),
        { c: WHITE, gain: GLOW * 1.05, wind: bob, fx: 3 + ((i * 0.173) % 0.9) },
        Math.cos(a) * rr,
        y + h * (0.3 + 0.62 * u),
        Math.sin(a) * rr,
        s,
        s * 0.45,
        s,
      ),
    );
  }
  const drops = Math.min(o.drops, [2, 3, 5][detail]!);
  for (let i = 0; i < drops; i++) {
    const a = (i / drops) * Math.PI * 2 + 0.3;
    const len = r * (0.22 + 0.2 * ((i * 0.41) % 1));
    const x = Math.cos(a) * r * 0.92;
    const z = Math.sin(a) * r * 0.92;
    if (detail > 0)
      parts.push(
        piece(new CylinderGeometry(0.02 * r, 0.02 * r, len, 3, 1, true), { c: 0x6aa090, wind: bob * 1.3 }, x, y - len / 2, z),
      );
    parts.push(
      piece(
        new OctahedronGeometry(0.075 * r, 0),
        { c: WHITE, gain: GLOW * 1.1, wind: bob * 1.8, fx: 1 },
        x,
        y - len,
        z,
        1,
        1.4,
        1,
      ),
    );
  }
  return parts;
}

/** A stem that swells at the foot, with a skirt ring; a vein of light climbs it. */
function stem(r0: number, r1: number, height: number, detail: number, sway: number, ring = 0.68): BufferGeometry[] {
  const seg = [5, 5, 7][detail]!;
  const profile: Array<[number, number]> = [
    [r0 * 1.5, -0.6],
    [r0 * 1.12, height * 0.06],
    [r0, height * 0.2],
    [(r0 + r1) / 2, height * 0.55],
    [r1, height],
  ];
  if (detail < 2) profile.splice(3, 1);
  if (detail === 0) profile.splice(1, 1);
  const parts = [
    piece(
      lathe(profile, seg),
      { ...STEM, wind: (t) => sway * t * t, fx: (t) => 2 + Math.min(0.99, t) },
    ),
  ];
  parts.push(
    piece(
      lathe(
        detail === 0
          ? [
              [r1 * 1.15, 0.12],
              [r1 * 2.3, -0.12],
            ]
          : [
              [r1 * 1.15, 0.12],
              [r1 * 2.3, -0.12],
              [r1 * 1.2, -0.02],
            ],
        seg,
      ),
      { c: WHITE, gain: GLOW, wind: sway * ring * ring, fx: 1 },
      0,
      height * ring,
    ),
  );
  return parts;
}

export interface MushroomShape {
  make(detail: number): BufferGeometry;
  height: number;
  capRadius: number;
  capHeight: number;
}

/** Unit mushrooms, base at the origin, growing along +Y. The caps are white: the instance tints them. */
export const MUSHROOM_SHAPES: readonly MushroomShape[] = [
  {
    // the toadstool: fat stem, wide spotted dome
    height: 4.6,
    capRadius: 2.1,
    capHeight: 3.3,
    make: (d) =>
      merged([
        ...stem(0.5, 0.3, 3.5, d, 0.12),
        ...cap({ r: 2.1, h: 1.35, y: 3.45, point: 0, spots: 9, drops: 6 }, d, 0.14),
      ]),
  },
  {
    // the lantern: a tall thin stalk with a bell
    height: 7.7,
    capRadius: 1.4,
    capHeight: 5.6,
    make: (d) =>
      merged([
        ...stem(0.32, 0.15, 5.9, d, 0.32, 0.8),
        ...cap({ r: 1.4, h: 1.9, y: 5.8, point: 1, spots: 5, drops: 5 }, d, 0.36),
      ]),
  },
  {
    // the shelf tree: a trunk with glowing brackets and a small crown
    height: 6,
    capRadius: 2.1,
    capHeight: 2.4,
    make: (d) => {
      const seg = [6, 7, 9][d]!;
      const shelf = (x: number, y: number, z: number, r: number, tilt: number): BufferGeometry[] => [
        piece(
          lathe(
            [
              [r * 0.8, -0.16],
              [r, 0.04],
              [r * 0.7, 0.22],
              [0, 0.3],
            ],
            seg,
          ),
          { c: WHITE, c2: 0xa0a0a0, gain: CAP_GAIN, facet: 0.3, wind: 0.05 * y, fx: 0.6 },
          x,
          y,
          z,
          1,
          1,
          1,
          0,
          tilt,
        ),
        striped(
          piece(
            lathe(
              [
                [0, -0.3],
                [r * 0.8, -0.16],
              ],
              d === 0 ? seg : seg * 2,
            ),
            { c: WHITE, gain: GLOW, wind: 0.05 * y, fx: 1 },
            x,
            y,
            z,
            1,
            1,
            1,
            0,
            tilt,
          ),
          d === 0 ? seg : seg * 2,
          0.45,
        ),
      ];
      return merged([
        ...stem(0.78, 0.42, 4.9, d, 0.1, 0.3),
        ...shelf(0.95, 2.4, 0.2, 1.45, -0.14),
        ...shelf(-0.85, 3.6, -0.3, 1.2, 0.16),
        ...(d === 2 ? shelf(0.2, 1.3, -0.9, 0.9, 0.05) : []),
        ...cap({ r: 1.7, h: 0.9, y: 4.95, point: 0, spots: 3, drops: 3 }, Math.max(0, d - 1), 0.12),
      ]);
    },
  },
];

/** A unit crystal cluster piece: a six-sided shaft with a chiselled point and a bevelled foot, 3 m tall. */
export function crystalGeometry(detail: number): BufferGeometry {
  const parts = [
    piece(
      new CylinderGeometry(0.44, 0.5, 2.0, 6, 1, true),
      { c: 0x5c5c5c, c2: WHITE, gain: 1.05, facet: 0.7, fx: 0.8 },
      0,
      1.0,
    ),
    piece(new ConeGeometry(0.44, 0.95, 6, 1, true), { c: WHITE, gain: GLOW, facet: 0.6, fx: 1 }, 0, 2.47),
  ];
  if (detail > 1) {
    // two shards leaning out of the foot, so every crystal reads as a cluster
    for (const [x, z, s, tilt] of [
      [0.42, 0.1, 0.5, -0.5],
      [-0.3, -0.32, 0.38, 0.55],
    ] as const) {
      parts.push(
        piece(
          new ConeGeometry(0.4, 2.6, 5, 1, true),
          { c: 0x707070, c2: WHITE, gain: 1.4, facet: 0.7, fx: 1 },
          x,
          1.3 * s,
          z,
          s,
          s,
          s,
          tilt * 0.5,
          tilt,
        ),
      );
    }
  }
  return merged(parts);
}

/** A spray of fronds whose tips curl over: they nod in the wind. */
export function fernGeometry(detail: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const fronds = detail === 2 ? 6 : 5;
  const steps = detail === 2 ? 4 : 3;
  for (let k = 0; k < fronds; k++) {
    const a = (k / fronds) * Math.PI * 2 + (k % 2) * 0.3;
    const reach = k % 2 === 0 ? 1.7 : 1.25;
    const rows: Float32Array[] = [];
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      // out and up, then the tip rolls back down like a fiddlehead
      const r = 0.12 + reach * (t - 0.18 * t * t * t);
      const y = Math.sin(t * 2.5) * reach * 0.62;
      const w = 0.34 * (1 - t * 0.85);
      rows.push(
        Float32Array.from([
          Math.cos(a) * r - Math.sin(a) * w,
          y - 0.08,
          Math.sin(a) * r + Math.cos(a) * w,
          Math.cos(a) * r,
          y + 0.1 * (1 - t),
          Math.sin(a) * r,
          Math.cos(a) * r + Math.sin(a) * w,
          y - 0.08,
          Math.sin(a) * r - Math.cos(a) * w,
        ]),
      );
    }
    parts.push(
      painted(gridGeometry(rows), { c: 0x0c4a34, c2: WHITE, gain: 1.2, wind: (t) => 0.5 * t * t, fx: (t) => t * 0.8 }),
    );
  }
  return merged(parts);
}

/** Ground cover: a tuft of glowing blades with a bead of light in it. Cheap, and there are thousands. */
export function tuftGeometry(detail: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const blades = detail === 2 ? 5 : detail === 1 ? 4 : 3;
  for (let k = 0; k < blades; k++) {
    const a = (k / blades) * Math.PI * 2 + 0.4;
    const lean = 0.25 + 0.2 * (k % 2);
    const tall = 0.7 + 0.35 * ((k * 0.61) % 1);
    const w = 0.13;
    const cx = Math.cos(a);
    const sz = Math.sin(a);
    const rows = [0, 0.55, 1].map((t) =>
      Float32Array.from([
        cx * lean * t * t - sz * w * (1 - t),
        tall * t,
        sz * lean * t * t + cx * w * (1 - t),
        cx * lean * t * t + sz * w * (1 - t),
        tall * t,
        sz * lean * t * t - cx * w * (1 - t),
      ]),
    );
    parts.push(
      painted(gridGeometry(rows), { c: 0x0a3a2c, c2: WHITE, gain: 1.15, wind: (t) => 0.3 * t * t, fx: (t) => t }),
    );
  }
  if (detail > 0) parts.push(piece(new OctahedronGeometry(0.09, 0), { c: WHITE, gain: GLOW, wind: 0.1, fx: 3.4 }, 0.12, 0.42, 0.05));
  return merged(parts);
}

/** Tentacle plants: arms that reach up and curl over, each tipped with a light. */
export function tentacleGeometry(detail: number): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const arms = detail === 2 ? 5 : detail === 1 ? 4 : 3;
  for (let k = 0; k < arms; k++) {
    const a = (k / arms) * Math.PI * 2;
    const lean = 0.5 + (k % 3) * 0.28;
    const tall = 2.6 + (k % 2) * 1.3;
    const pts: number[] = [];
    const steps = detail === 2 ? 6 : 4;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const r = 0.15 + lean * Math.sin(t * 2.6);
      pts.push(Math.cos(a + t * 0.9) * r, tall * t, Math.sin(a + t * 0.9) * r);
    }
    parts.push(
      painted(
        tubeGeometry(pts, (t) => 0.2 * (1 - t) + 0.045, detail === 0 ? 3 : 4),
        { c: 0x1d4a58, c2: WHITE, gain: 1.45, wind: (t) => 0.55 * t * t, fx: (t) => 2 + Math.min(0.99, t) },
      ),
    );
    const e = pts.length - 3;
    parts.push(
      piece(new OctahedronGeometry(0.2, 0), { c: WHITE, gain: GLOW, wind: 0.55, fx: 1 }, pts[e]!, pts[e + 1]!, pts[e + 2]!),
    );
  }
  return merged(parts);
}

/** A bulb tree: a bent trunk whose branches end in glowing seed pods. */
export function bulbTreeGeometry(detail: number): BufferGeometry {
  const sides = detail === 0 ? 5 : 6;
  const parts: BufferGeometry[] = [
    painted(
      tubeGeometry([0, -0.6, 0, 0.15, 1.6, 0.1, -0.2, 3.4, 0.2, 0.25, 5.0, 0], (t) => 0.42 - 0.2 * t, sides),
      { c: 0x2a2a52, c2: 0x7a6ab0, gain: 0.9, facet: 0.5, ao: 0.5, wind: (t) => 0.1 * t * t },
    ),
  ];
  const pods: ReadonlyArray<readonly [number, number, number, number]> = [
    [1.5, 5.6, 0.3, 0.62],
    [-1.3, 6.3, 0.6, 0.5],
    [0.3, 7.2, -1.0, 0.7],
    [-0.5, 5.0, -1.4, 0.42],
    [0.9, 4.2, 1.3, 0.4],
  ];
  pods.slice(0, [3, 3, 5][detail]!).forEach(([x, y, z, r], i) => {
    parts.push(
      painted(
        tubeGeometry([0.1, 4.2 - (i % 2) * 0.8, 0, x * 0.5, y - 0.2, z * 0.5, x, y + r * 1.25, z], (t) => 0.16 - 0.08 * t, detail === 2 ? 4 : 3),
        { c: 0x3a3068, c2: 0x8a7ac0, gain: 0.9, wind: (t) => 0.1 + 0.2 * t },
      ),
    );
    parts.push(
      piece(
        detail === 0 ? new IcosahedronGeometry(r, 0) : new SphereGeometry(r, detail === 2 ? 7 : 6, 4),
        { c: 0x8a8a8a, c2: WHITE, gain: 1.3, facet: 0.55, wind: 0.34, fx: 1 },
        x,
        y,
        z,
        1,
        1.25,
        1,
      ),
    );
    if (detail > 0) parts.push(piece(new ConeGeometry(r * 0.55, r * 0.7, 5, 1, true), { c: 0x3a3068, c2: 0x8a7ac0, wind: 0.34 }, x, y + r * 1.25, z));
  });
  return merged(parts);
}

/**
 * A trumpet flower: the petals (wind weight 1) are opened by the shader as the camera comes near.
 * Drawn with the creature material, mode 3.
 */
export function trumpetGeometry(detail: number): BufferGeometry {
  const seg = detail === 0 ? 6 : 8;
  return merged([
    painted(
      tubeGeometry([0, -0.3, 0, 0.12, 0.9, 0, -0.08, 1.8, 0.06, 0, 2.5, 0], (t) => 0.13 - 0.04 * t, detail === 0 ? 3 : 4),
      { c: 0x14503c, c2: 0x5ac890, gain: 1.1 },
    ),
    striped(
      piece(
        lathe(
          [
            [0.1, 0],
            [0.2, 0.5],
            [0.5, 0.95],
            [0.95, 1.15],
          ],
          seg,
        ),
        { c: 0x707070, c2: WHITE, gain: 1.3, wind: (t) => t, fx: 1 },
        0,
        2.4,
        0,
      ),
      seg,
      0.6,
    ),
    piece(new OctahedronGeometry(0.16, 0), { c: WHITE, gain: GLOW * 1.2, fx: 3.2 }, 0, 2.95, 0),
    ...(detail === 0 ? [] : [piece(new ConeGeometry(0.5, 0.12, 5), { c: 0x14503c, c2: 0x5ac890, gain: 1.1 }, 0, 0.02, 0, 1.6, 1, 1)]),
  ]);
}

/** A puffball: a fat ribbed ball with a chimney that spores rise from. */
export function puffballGeometry(detail: number): BufferGeometry {
  const seg = detail === 2 ? 8 : 6;
  return merged([
    striped(
      piece(
        lathe(
          [
            [0.5, -0.2],
            [0.95, 0.25],
            [1.0, 0.65],
            [0.72, 1.1],
            [0.3, 1.32],
            [0.22, 1.5],
          ],
          seg,
        ),
        { c: 0x8a8a8a, c2: WHITE, gain: 1.15, facet: 0.35, ao: 0.4, fx: 0.7 },
      ),
      seg,
      0.72,
    ),
    piece(new TorusGeometry(0.24, 0.07, 4, seg), { c: WHITE, gain: GLOW * 1.1, fx: 1 }, 0, 1.5, 0, 1, 1, 1, Math.PI / 2),
  ]);
}

/** Boulders with knocked-off corners, mossy on top. */
export function rockGeometry(detail: number): BufferGeometry {
  void detail;
  const g = new IcosahedronGeometry(1, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // the same squash for every copy of a corner keeps the faces joined
    const k = 0.8 + 0.34 * Math.abs(Math.sin(p.getX(i) * 12.9 + p.getY(i) * 78.2 + p.getZ(i) * 37.7));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k);
  }
  return painted(g, { c: C.rockDark, c2: 0x4c7a78, ao: 0.4, mottle: 0.1 });
}

/** A grazer: a round little body on two feet, two eye stalks, a glowing tail tuft. Faces −Z. */
export function grazerGeometry(detail: number): BufferGeometry {
  const ws = [6, 8, 10][detail]!;
  const hs = [4, 5, 6][detail]!;
  const parts = [
    piece(new SphereGeometry(0.55, ws, hs), { c: 0x6a4aa8, c2: 0xf0c8ff, gain: 1.1, facet: 0.4 }, 0, 0.62, 0, 1, 0.88, 1.15),
    piece(new OctahedronGeometry(0.2, 0), { c: WHITE, gain: GLOW, fx: 1 }, 0, 0.78, 0.68),
    piece(detail === 0 ? new OctahedronGeometry(0.34, 0) : new SphereGeometry(0.34, 6, 4), { c: 0xffd8f0, c2: 0xfff0ff, gain: 1.15 }, 0, 0.42, -0.3, 1, 0.7, 1),
  ];
  for (const e of [-1, 1]) {
    parts.push(piece(new CylinderGeometry(0.1, 0.14, 0.34, detail === 0 ? 3 : 5, 1, true), { c: 0x3a2a68, c2: 0x6a4aa8 }, e * 0.26, 0.12, 0));
    parts.push(piece(new CylinderGeometry(0.035, 0.05, 0.42, 3, 1, true), { c: 0x6a4aa8 }, e * 0.2, 1.2, -0.36, 1, 1, 1, -0.3, -e * 0.25));
    parts.push(piece(new OctahedronGeometry(0.1, 0), { c: WHITE, gain: GLOW * 1.1, fx: 1 }, e * 0.26, 1.42, -0.42));
  }
  return merged(parts);
}

/** A glow-wing: a small body between two broad wings (wind weight 1 = they beat). Faces −Z. */
export function flierGeometry(): BufferGeometry {
  const parts = [piece(new OctahedronGeometry(0.22, 0), { c: 0x8ad0ff, c2: WHITE, gain: 1.3 }, 0, 0, 0, 0.8, 0.7, 2.2)];
  for (const e of [-1, 1]) {
    const rows = [
      Float32Array.from([e * 0.1, 0, -0.35, e * 0.1, 0, 0.3]),
      Float32Array.from([e * 0.9, 0.05, -0.55, e * 0.8, 0.05, 0.42]),
      Float32Array.from([e * 1.6, 0, -0.1, e * 1.5, 0, 0.12]),
    ];
    parts.push(painted(gridGeometry(rows), { c: WHITE, gain: GLOW, wind: 0.75, fx: 1 }));
  }
  return merged(parts);
}

/** A jelly balloon: a bell with a bright core and trailing threads (wind weight 1 = they do not pulse). */
export function jellyGeometry(detail: number): BufferGeometry {
  const seg = detail === 2 ? 10 : detail === 1 ? 7 : 6;
  const parts = [
    striped(
      piece(
        lathe(
          [
            [0.82, -0.25],
            [1.0, 0.05],
            [0.85, 0.55],
            [0.45, 0.9],
            [0, 1.0],
          ],
          seg,
        ),
        { c: 0x909090, c2: WHITE, gain: 1.2, facet: 0.25, fx: 1 },
      ),
      seg,
      0.7,
    ),
    piece(new OctahedronGeometry(0.34, 0), { c: WHITE, gain: GLOW * 1.2, fx: 1 }, 0, 0.3, 0),
  ];
  const threads = detail === 2 ? 5 : detail === 1 ? 3 : 2;
  for (let k = 0; k < threads; k++) {
    const a = (k / threads) * Math.PI * 2;
    const len = 1.4 + 0.8 * (k % 2);
    parts.push(
      piece(
        new CylinderGeometry(0.05, 0.015, len, 3, 1, true),
        { c: 0x606060, c2: WHITE, gain: 1.5, wind: 1 },
        Math.cos(a) * 0.5,
        -0.2 - len / 2,
        Math.sin(a) * 0.5,
      ),
    );
  }
  return merged(parts);
}
