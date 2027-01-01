/**
 * The plants and stones the scatter is made of, as unit shapes (base at the origin, growing along
 * +Y). Glowing parts are white: each instance tints them with its own hue.
 */
import {
  BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  Matrix4,
  SphereGeometry,
  Vector2,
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

const STEM: Paint = { c: 0x30585c, c2: 0xa8c8c0, gain: 0.8, facet: 0.5 };
const CAP: Paint = { c: WHITE, c2: 0x8c8c8c, gain: 1.45, facet: 0.3 };
const GILLS: Paint = { c: WHITE, gain: GLOW };

/** Unit mushrooms, base at the origin, growing along +Y. The caps are white: the instance tints them. */
export const MUSHROOM_SHAPES: ReadonlyArray<{
  make(): BufferGeometry;
  height: number;
  capRadius: number;
  capHeight: number;
}> = [
  {
    // the classic: fat stem, wide dome
    height: 4.5,
    capRadius: 2,
    capHeight: 3.3,
    make: () =>
      merged([
        piece(new CylinderGeometry(0.28, 0.52, 3.8, 6, 1, true), STEM, 0, 1.5),
        piece(new SphereGeometry(2, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2), CAP, 0, 3.3, 0, 1, 0.6, 1),
        piece(new CircleGeometry(1.92, 8), GILLS, 0, 3.32, 0, 1, 1, 1, Math.PI / 2),
        piece(new CylinderGeometry(0.62, 0.5, 0.18, 6, 1, true), GILLS, 0, 2.55),
      ]),
  },
  {
    // the lantern: a tall thin stalk with a bell
    height: 7.6,
    capRadius: 1.35,
    capHeight: 5.6,
    make: () =>
      merged([
        piece(new CylinderGeometry(0.15, 0.34, 6.6, 5, 1, true), STEM, 0, 2.9),
        piece(
          new LatheGeometry(
            [
              new Vector2(1.35, -0.3),
              new Vector2(1.18, 0.25),
              new Vector2(0.92, 0.95),
              new Vector2(0.5, 1.45),
              new Vector2(0.001, 1.62),
            ],
            7,
          ),
          CAP,
          0,
          5.9,
        ),
        piece(new CircleGeometry(1.3, 7), GILLS, 0, 5.62, 0, 1, 1, 1, Math.PI / 2),
        piece(new SphereGeometry(0.3, 5, 3), GILLS, 0, 5.0),
      ]),
  },
  {
    // the shelf tree: a trunk with three glowing plates
    height: 5.6,
    capRadius: 2.1,
    capHeight: 2.4,
    make: () =>
      merged([
        piece(new CylinderGeometry(0.4, 0.78, 5.4, 6, 1, true), STEM, 0, 2.5),
        piece(new CylinderGeometry(1.25, 1.5, 0.32, 7), CAP, 0.85, 2.5, 0.2, 1, 1, 1, 0, -0.12),
        piece(new CylinderGeometry(1.0, 1.25, 0.3, 7), CAP, -0.75, 3.7, -0.3, 1, 1, 1, 0, 0.14),
        piece(new CylinderGeometry(1.5, 1.1, 0.5, 7), CAP, 0.1, 5.2, 0.1),
        piece(new CircleGeometry(1.45, 7), GILLS, 0.85, 2.33, 0.2, 1, 1, 1, Math.PI / 2),
        piece(new CircleGeometry(1.2, 7), GILLS, -0.75, 3.54, -0.3, 1, 1, 1, Math.PI / 2),
      ]),
  },
];

/** A unit crystal: a six-sided shaft with a point, base at the origin, 3 m tall, white. */
export function crystalGeometry(): BufferGeometry {
  return merged([
    piece(
      new CylinderGeometry(0.4, 0.5, 2.2, 6, 1, true),
      { c: 0x6a6a6a, c2: WHITE, gain: 1.35, facet: 0.7 },
      0,
      1.1,
    ),
    piece(new ConeGeometry(0.4, 0.85, 6, 1, true), { c: WHITE, gain: GLOW, facet: 0.6 }, 0, 2.62),
  ]);
}

export function fernGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + (k % 2) * 0.3;
    const reach = k % 2 === 0 ? 1.7 : 1.25;
    const rows: Float32Array[] = [];
    for (let j = 0; j <= 3; j++) {
      const t = j / 3;
      const r = 0.12 + reach * t;
      const y = Math.sin(t * 2.2) * reach * 0.62;
      const w = 0.3 * (1 - t * 0.85);
      rows.push(
        Float32Array.from([
          Math.cos(a) * r - Math.sin(a) * w,
          y,
          Math.sin(a) * r + Math.cos(a) * w,
          Math.cos(a) * r + Math.sin(a) * w,
          y,
          Math.sin(a) * r - Math.cos(a) * w,
        ]),
      );
    }
    parts.push(painted(gridGeometry(rows), { c: 0x0f5a3c, c2: WHITE, gain: 1.25 }));
  }
  return merged(parts);
}

export function tentacleGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const lean = 0.5 + (k % 3) * 0.28;
    const tall = 2.6 + (k % 2) * 1.3;
    const pts: number[] = [];
    for (let j = 0; j <= 5; j++) {
      const t = j / 5;
      // out, up, then curling back over itself
      const r = 0.15 + lean * Math.sin(t * 2.6);
      pts.push(Math.cos(a + t * 0.9) * r, tall * t, Math.sin(a + t * 0.9) * r);
    }
    parts.push(
      painted(
        tubeGeometry(pts, (t) => 0.17 * (1 - t) + 0.035, 4),
        { c: 0x1d4a58, c2: WHITE, gain: 1.5 },
      ),
    );
    parts.push(piece(new SphereGeometry(0.16, 4, 3), { c: WHITE, gain: GLOW }, pts[15]!, pts[16]!, pts[17]!));
  }
  return merged(parts);
}

export function rockGeometry(): BufferGeometry {
  const g = new IcosahedronGeometry(1, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // the same squash for every copy of a corner keeps the faces joined
    const k = 0.78 + 0.4 * Math.abs(Math.sin(p.getX(i) * 12.9 + p.getY(i) * 78.2 + p.getZ(i) * 37.7));
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k);
  }
  return painted(g, { c: C.rockDark, c2: C.rockPale });
}
