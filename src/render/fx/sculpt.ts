/**
 * A small modelling kit for the effect bodies: every model is a handful of rounded primitives
 * (lathes, capsules, bevelled extrusions, tori, squashed spheres) merged into one geometry.
 *
 * Each part gets
 *   - normals split by crease angle (smooth curves, crisp hard edges),
 *   - a base colour, a gloss amount and a glow amount per vertex,
 * and the finished model gets a top-to-bottom gradient and a cheap ambient occlusion baked into
 * the vertex colours: vertices that sit inside or close to ANOTHER part are darkened, so spikes,
 * fins and pods look planted in the body instead of floating on it.
 *
 * Model space matches the karts: +Y up, -Z forward, +X right. Everything here runs once, when the
 * effects are created; nothing is called per frame.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  ExtrudeGeometry,
  LatheGeometry,
  Matrix4,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Surface {
  /** Base colour (sRGB hex). */
  color: number;
  /** 0 matte … 1 glossy (gets the hard toon highlight). */
  gloss?: number;
  /** 0 lit … 1 unlit neon (skips the baked shading). */
  glow?: number;
  /** Crease angle in degrees: faces meeting at less than this share a smooth normal. */
  crease?: number;
  /** False for thin decorative parts that should not darken their neighbours. */
  occludes?: boolean;
  /** True for trim that lies ON another part (lips, stripes, eyes): it takes no occlusion itself. */
  inset?: boolean;
}

interface Baked {
  geometry: BufferGeometry;
  surface: Surface;
  /** Takes a model-space point into the part's own space, where its bounds are an axis box. */
  inverse: Matrix4;
  centre: Vector3;
  half: Vector3;
}

const IDENTITY = new Matrix4();

/** Translation, then Euler rotation (XYZ, radians), then scale — the usual "place this part" matrix. */
export function at(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): Matrix4 {
  return new Matrix4().compose(
    new Vector3(x, y, z),
    new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ')),
    new Vector3(sx, sy, sz),
  );
}

/** A solid of revolution about +Y from (radius, height) pairs, bottom to top. */
export function lathe(profile: readonly (readonly [number, number])[], segments: number): BufferGeometry {
  return new LatheGeometry(
    profile.map(([r, y]) => new Vector2(Math.max(r, 0), y)),
    segments,
  );
}

/** A rounded spike standing on +Y with a soft tip; `rows` 3 or 4 bands of faces. */
export function spike(radius: number, height: number, segments: number, rows = 4): BufferGeometry {
  return lathe(
    rows >= 4
      ? [
          [radius, 0],
          [radius * 0.8, height * 0.25],
          [radius * 0.42, height * 0.68],
          [radius * 0.16, height * 0.93],
          [0, height],
        ]
      : [
          [radius, 0],
          [radius * 0.7, height * 0.35],
          [radius * 0.24, height * 0.86],
          [0, height],
        ],
    segments,
  );
}

/** A flat outline (x, y) given thickness along Z with rounded, bevelled edges; centred on Z. */
export function slab(
  outline: readonly (readonly [number, number])[],
  thickness: number,
  bevel: number,
  bevelSegments = 2,
): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  const depth = Math.max(0.001, thickness - bevel * 2);
  const geo = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments,
    curveSegments: 4,
    steps: 1,
  });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

/** Moves every vertex with `fn` (taper, bend, noise). Normals are rebuilt later by `part`. */
export function deform(geo: BufferGeometry, fn: (p: Vector3) => void): BufferGeometry {
  const pos = geo.getAttribute('position');
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    fn(p);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  return geo;
}

/** Collects the parts of one model, then bakes and merges them. */
export class Sculpt {
  private readonly parts: Baked[] = [];

  /** Adds `source` (consumed) with a surface, placed by `matrix`. Mirrored matrices are handled. */
  add(source: BufferGeometry, surface: Surface, matrix: Matrix4 = IDENTITY): this {
    let geo = source.index ? source.toNonIndexed() : source;
    if (geo !== source) source.dispose();
    for (const name of Object.keys(geo.attributes)) if (name !== 'position') geo.deleteAttribute(name);
    geo.computeBoundingBox();
    const box = geo.boundingBox!;
    const centre = box.getCenter(new Vector3());
    const half = box.getSize(new Vector3()).multiplyScalar(0.5).addScalar(0.01);
    geo.applyMatrix4(matrix);
    if (matrix.determinant() < 0) flipWinding(geo);
    geo = toCreasedNormals(geo, ((surface.crease ?? 42) * Math.PI) / 180);
    this.parts.push({ geometry: geo, surface, inverse: matrix.clone().invert(), centre, half });
    return this;
  }

  /** The finished model: position, normal, color (rgb) and aSurf (gloss, glow). */
  build(): BufferGeometry {
    let minY = Infinity;
    let maxY = -Infinity;
    let reach = 0;
    for (const part of this.parts) {
      const pos = part.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        reach = Math.max(reach, Math.hypot(pos.getX(i), y, pos.getZ(i)));
      }
    }
    const span = Math.max(1e-3, maxY - minY);
    const probe = reach * 0.05;
    const p = new Vector3();
    const n = new Vector3();
    const q = new Vector3();
    const base = new Color();

    for (const part of this.parts) {
      const geo = part.geometry;
      const pos = geo.getAttribute('position');
      const normal = geo.getAttribute('normal');
      const colors = new Float32Array(pos.count * 3);
      const surf = new Float32Array(pos.count * 2);
      const glow = part.surface.glow ?? 0;
      const gloss = part.surface.gloss ?? 0;
      base.set(part.surface.color);
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i);
        n.fromBufferAttribute(normal, i);
        let shade = 1;
        if (glow < 0.5) {
          // Gradient: lighter toward the top of the whole model, darker on faces that look down.
          const t = (p.y - minY) / span;
          shade = 0.74 + 0.32 * t * t * (3 - 2 * t);
          if (n.y < 0) shade *= 1 + 0.2 * n.y;
          // Occlusion: how deep a point just off the surface sits inside any other part.
          p.addScaledVector(n, probe);
          let occluded = 0;
          for (const other of this.parts) {
            if (part.surface.inset) break;
            if (other === part || other.surface.occludes === false) continue;
            q.copy(p).applyMatrix4(other.inverse).sub(other.centre);
            const d = Math.hypot(q.x / other.half.x, q.y / other.half.y, q.z / other.half.z);
            const o = Math.min(1, Math.max(0, (1.32 - d) / 0.42));
            if (o > occluded) occluded = o;
          }
          shade *= 1 - 0.5 * occluded * occluded;
        }
        colors[i * 3] = base.r * shade;
        colors[i * 3 + 1] = base.g * shade;
        colors[i * 3 + 2] = base.b * shade;
        surf[i * 2] = gloss;
        surf[i * 2 + 1] = glow;
      }
      geo.setAttribute('color', new BufferAttribute(colors, 3));
      geo.setAttribute('aSurf', new BufferAttribute(surf, 2));
    }

    const list = this.parts.map((part) => part.geometry);
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    this.parts.length = 0;
    if (!merged) throw new Error('effect model parts do not match');
    return merged;
  }
}

/** Swaps two corners of every triangle: a mirrored part would otherwise be inside-out. */
function flipWinding(geo: BufferGeometry): void {
  const pos = geo.getAttribute('position');
  const a = new Vector3();
  const b = new Vector3();
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i + 1);
    b.fromBufferAttribute(pos, i + 2);
    pos.setXYZ(i + 1, b.x, b.y, b.z);
    pos.setXYZ(i + 2, a.x, a.y, a.z);
  }
}
