/**
 * Merges many small primitives into one geometry with per-vertex colour, so a whole kart and its
 * pilot draw in a single call with a shared material.
 *
 * The primitives are the toy-maker's kit: rounded boxes, lathes, lofted hulls, bent tapered tubes,
 * capsules, squashed balls, bevelled plates. Curved surfaces get smooth normals and hard edges
 * stay crisp (normals are split by crease angle).
 *
 * Every vertex carries `aColor` (rgb + one extra number), `aGloss` and the index of the bone that
 * moves it. What the extra number means depends on the material the geometry is drawn with:
 *   - solid (toon) material: how much the surface glows by itself, 0..1;
 *   - glow (fx) material: how much it hides what is behind it, 0..1, plus 2 when the part should
 *     only show at grazing angles (glass, bubbles), plus 4 when it is a soft halo that is
 *     brightest face-on and fades to nothing at its outline, plus 6 for a flame (softer than a
 *     halo), plus 8 for a force field with a honeycomb that drifts upward. See materials.ts.
 *
 * build() bakes light into the colours of solid geometry: a top-to-bottom gradient, darker
 * undersides, and contact shadow where one part meets or sinks into another.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  ExtrudeGeometry,
  IcosahedronGeometry,
  LatheGeometry,
  OctahedronGeometry,
  Matrix3,
  Matrix4,
  Quaternion,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Quality } from '@/core/types';

export type V3 = readonly [number, number, number];

export interface PartOpts {
  color: string;
  at?: V3;
  /** Euler angles, radians, applied in X, Y, Z order after the scale. */
  rot?: V3;
  scale?: number | V3;
  /** Solid parts: self-glow 0..1. Glow parts: brightness multiplier (default 1). */
  glow?: number;
  /** Solid parts: 0 matte (rubber, rock) .. 1 glossy (paint, glass, eyes). Default 0.25. */
  gloss?: number;
  /** Glow parts only: how much the part hides what is behind it, 0 = pure added light. */
  alpha?: number;
  /** Glow parts only: show mostly at grazing angles, like glass. */
  fresnel?: boolean;
  /** Brightness at the primitive's top (+Y before rotation) relative to its bottom; makes flames taper out. */
  fade?: number;
  bone?: number;
  /** Also add a copy mirrored across the kart's centre line (x → -x). */
  mirror?: boolean;
  /** Moves the primitive's own points before it is placed (taper, shear, bend). Normals are rebuilt. */
  deform?: (p: Vector3) => void;
  /** Rebuild the normals, splitting them where faces meet at more than this many degrees. */
  crease?: number;
  /** false: this part takes no baked contact shadow (decals, lamps). */
  shade?: boolean;
  /** false: this part casts no contact shadow onto others (thin, bent or see-through things). */
  cast?: boolean;
  /** Glow parts only: a soft body of light, brightest face-on and gone at its outline (flames). */
  soft?: boolean;
  /** Keep the Medium tier's roundness on Low: heads, faces, eyes. */
  fine?: boolean;
}

/** One cross-section of a lofted hull, looking along +Z. */
export interface Section {
  z: number;
  /** Half width. */
  w: number;
  /** Bottom and top. */
  y0: number;
  y1: number;
  /** Squareness: 2 is an ellipse, 4 and up a rounded rectangle. Default 2.6. */
  n?: number;
  /** Sideways offset of the centre. */
  x?: number;
}

export interface LoftOpts extends PartOpts {
  /** Only this part of the way round, in turns from the top centre (-0.5..0.5): a stripe or a belly pan. */
  arc?: readonly [number, number];
  /** Pushes the surface out by this much: for a stripe that lies on another loft. */
  lift?: number;
  /** Fewer or more points round the section than the tier's default. */
  around?: number;
  /**
   * Leave the underside out: the surface reaches this many turns down each side from the top
   * centre (0.5 would close it). For hulls nobody ever sees from below.
   */
  open?: number;
}

/** Segment counts per quality tier: round things get rounder when there are triangles to spare. */
const ROUND_SEGMENTS: Record<Quality, number> = { low: 8, medium: 10, high: 14 };
const LOD: Record<Quality, 0 | 1 | 2> = { low: 0, medium: 1, high: 2 };

const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

/** Something that darkens what touches it. `sd` is the signed distance in the part's own space. */
interface Occluder {
  part: number;
  bone: number;
  inv: Matrix4;
  scale: number;
  min: Vector3;
  max: Vector3;
  sd: (p: Vector3) => number;
}

type Solid = (p: Vector3) => number;

function boxSolid(cx: number, cy: number, cz: number, ex: number, ey: number, ez: number): Solid {
  return (p) => {
    const qx = Math.abs(p.x - cx) - ex;
    const qy = Math.abs(p.y - cy) - ey;
    const qz = Math.abs(p.z - cz) - ez;
    const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
    return outside + Math.min(Math.max(qx, qy, qz), 0);
  };
}

function ballSolid(cx: number, cy: number, cz: number, ex: number, ey: number, ez: number): Solid {
  const least = Math.min(ex, ey, ez);
  return (p) => (Math.hypot((p.x - cx) / ex, (p.y - cy) / ey, (p.z - cz) / ez) - 1) * least;
}

function spow(v: number, e: number): number {
  return Math.sign(v) * Math.pow(Math.abs(v), e);
}

/** A box with rounded edges and corners, in the fewest triangles: 44 at one step per corner. */
function roundedBoxGeometry(w: number, h: number, d: number, r: number, c: number): BufferGeometry {
  const rr = Math.max(1e-4, Math.min(r, w / 2, h / 2, d / 2));
  const ix = w / 2 - rr;
  const iy = h / 2 - rr;
  const iz = d / 2 - rr;
  const pos: number[] = [];
  const nrm: number[] = [];
  const cols = 4 * (c + 1);
  const rows = 2 * (c + 1);
  const SX = [1, -1, -1, 1];
  const SZ = [1, 1, -1, -1];
  for (let row = 0; row < rows; row++) {
    const hemi = row <= c ? 0 : 1;
    const j = hemi === 0 ? row : row - (c + 1);
    const phi = ((hemi * c + j) / (2 * c)) * Math.PI;
    const sy = hemi === 0 ? 1 : -1;
    for (let col = 0; col < cols; col++) {
      const q = Math.floor(col / (c + 1));
      const i = col - q * (c + 1);
      const theta = ((q * c + i) / (4 * c)) * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      pos.push((SX[q] ?? 1) * ix + nx * rr, sy * iy + ny * rr, (SZ[q] ?? 1) * iz + nz * rr);
      nrm.push(nx, ny, nz);
    }
  }
  const idx: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const e = new Vector3();
  const tri = (i0: number, i1: number, i2: number): void => {
    a.set(
      pos[i1 * 3]! - pos[i0 * 3]!,
      pos[i1 * 3 + 1]! - pos[i0 * 3 + 1]!,
      pos[i1 * 3 + 2]! - pos[i0 * 3 + 2]!,
    );
    b.set(
      pos[i2 * 3]! - pos[i0 * 3]!,
      pos[i2 * 3 + 1]! - pos[i0 * 3 + 1]!,
      pos[i2 * 3 + 2]! - pos[i0 * 3 + 2]!,
    );
    a.cross(b);
    if (a.lengthSq() < 1e-14) return;
    e.set(
      nrm[i0 * 3]! + nrm[i1 * 3]! + nrm[i2 * 3]!,
      nrm[i0 * 3 + 1]! + nrm[i1 * 3 + 1]! + nrm[i2 * 3 + 1]!,
      nrm[i0 * 3 + 2]! + nrm[i1 * 3 + 2]! + nrm[i2 * 3 + 2]!,
    );
    if (a.dot(e) >= 0) idx.push(i0, i1, i2);
    else idx.push(i0, i2, i1);
  };
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols; col++) {
      const p0 = row * cols + col;
      const p1 = row * cols + ((col + 1) % cols);
      const p2 = (row + 1) * cols + ((col + 1) % cols);
      const p3 = (row + 1) * cols + col;
      tri(p0, p1, p2);
      tri(p0, p2, p3);
    }
  }
  // The flat top and bottom: the four corners that the pole rows collapse to.
  for (const row of [0, rows - 1]) {
    const k = (q: number): number => row * cols + q * (c + 1);
    tri(k(0), k(1), k(2));
    tri(k(0), k(2), k(3));
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setIndex(idx);
  return geo;
}

export class GeoBuilder {
  /** Number of sides on round primitives. */
  readonly seg: number;
  /** 0 on Low, 1 on Medium, 2 on High: what detail there are triangles for. */
  readonly lod: 0 | 1 | 2;
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly gloss: number[] = [];
  private readonly bones: number[] = [];
  private readonly parts: number[] = [];
  private readonly indices: number[] = [];
  private readonly occluders: Occluder[] = [];
  private readonly base = new Matrix4();
  private partCount = 0;
  /** Parts on these bones are left out (a bust has no skeleton to hide closed eyelids with). */
  private readonly omitted = new Set<number>();

  private readonly m = new Matrix4();
  private readonly nm = new Matrix3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3();
  private readonly c = new Color();

  constructor(
    readonly quality: Quality,
    /** 'glow' packs colour for the fx material, 'solid' for the toon material. */
    private readonly kind: 'solid' | 'glow' = 'solid',
  ) {
    this.seg = ROUND_SEGMENTS[quality];
    this.lod = LOD[quality];
  }

  get triangles(): number {
    return this.indices.length / 3;
  }

  /** Leaves out everything added on this bone from now on. */
  omit(bone: number): void {
    this.omitted.add(bone);
  }

  /** Everything added from now on is placed relative to `offset` and scaled by `scale`. */
  setFrame(offset: V3, scale: number | V3): void {
    if (typeof scale === 'number') this.base.makeScale(scale, scale, scale);
    else this.base.makeScale(scale[0], scale[1], scale[2]);
    this.base.setPosition(offset[0], offset[1], offset[2]);
  }

  /** Runs `fn` with everything it adds scaled by `k` about `pivot` (given in the current frame). */
  scaled(pivot: V3, k: number, fn: () => void): void {
    const saved = this.base.clone();
    this.base.multiply(
      new Matrix4()
        .makeScale(k, k, k)
        .setPosition(pivot[0] * (1 - k), pivot[1] * (1 - k), pivot[2] * (1 - k)),
    );
    fn();
    this.base.copy(saved);
  }

  /** The tier to take segment counts from: `fine` parts keep Medium's on Low. */
  private tier(o: PartOpts): 0 | 1 | 2 {
    return this.lod === 0 && o.fine ? 1 : this.lod;
  }

  /** A plain box: only for small strips and lenses set into something rounder. */
  box(w: number, h: number, d: number, o: PartOpts): this {
    return this.add(new BoxGeometry(w, h, d), o, boxSolid(0, 0, 0, w / 2, h / 2, d / 2));
  }

  /**
   * A box with rounded edges. `r` is the edge radius; `steps` is how many faces round each edge
   * (2 for the few big parts worth it). Where there are no triangles to spare (Low, or a strip a
   * few centimetres thick on Medium) a small one is a plain box.
   */
  rbox(w: number, h: number, d: number, r: number, o: PartOpts, steps = 1): this {
    const least = Math.min(w, h, d);
    const most = Math.max(w, h, d);
    if (
      (this.lod === 0 && !o.fine && (most < 0.32 || least <= 0.06)) ||
      least <= 0.04 ||
      (this.lod === 1 && least <= 0.05)
    ) {
      return this.box(w, h, d, o);
    }
    const geo = roundedBoxGeometry(w, h, d, r, this.lod === 2 ? steps : 1);
    return this.add(geo, o, boxSolid(0, 0, 0, w / 2, h / 2, d / 2));
  }

  /** `trim` takes that many sides and rings off, for balls that are half hidden or far from the eye. */
  ball(r: number, o: PartOpts, trim = 0): this {
    const t = this.tier(o);
    const geo = new SphereGeometry(
      r,
      ([8, 10, 14][t] as number) - trim,
      ([5, 6, 8][t] as number) - Math.min(trim, 2),
    );
    return this.add(geo, o, ballSolid(0, 0, 0, r, r, r));
  }

  /** A small ball for details (eyes, hands, lamps): far fewer faces than ball(). `trim` 1 for the least seen. */
  bead(r: number, o: PartOpts, trim = 0): this {
    const t = this.tier(o);
    const geo = new SphereGeometry(r, ([6, 8, 10][t] as number) - trim * 2, ([4, 5, 6][t] as number) - trim);
    return this.add(geo, { cast: false, ...o }, ballSolid(0, 0, 0, r, r, r));
  }

  /** A very small ball, 24 faces on every tier: pupils, buttons. */
  pip(r: number, o: PartOpts): this {
    return this.add(new SphereGeometry(r, 6, 3), { cast: false, ...o }, null);
  }

  /** A hoop with no thickness, standing on the Y axis: a lit band round something. */
  band(rTop: number, rBottom: number, h: number, o: PartOpts, sides = this.seg): this {
    return this.add(new CylinderGeometry(rTop, rBottom, h, sides, 1, true), { cast: false, ...o }, null);
  }

  /** The smallest round thing, eight faces: highlights in eyes, bolts, buds. */
  gem(r: number, o: PartOpts): this {
    const geo = new OctahedronGeometry(r, 0);
    const pos = geo.getAttribute('position');
    const nrm = geo.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      this.v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      nrm.setXYZ(i, this.v.x, this.v.y, this.v.z);
    }
    return this.add(geo, { cast: false, ...o }, null);
  }

  /** The top part of a ball, open underneath: lids, visors, caps. `open` is how far down it reaches, in turns (0.25 = half). */
  dome(r: number, o: PartOpts, open = 0.25, around = [8, 10, 12][this.lod] as number): this {
    const geo = new SphereGeometry(r, around, [2, 3, 3][this.lod], 0, Math.PI * 2, 0, open * Math.PI * 2);
    return this.add(geo, { cast: false, ...o }, ballSolid(0, 0, 0, r, r, r));
  }

  /** A cylinder standing on the Y axis. `sides` overrides the tier's roundness. */
  cyl(rTop: number, rBottom: number, h: number, o: PartOpts, sides = this.seg, capped = true): this {
    const r = Math.max(rTop, rBottom);
    return this.add(
      new CylinderGeometry(rTop, rBottom, h, sides, 1, !capped),
      o,
      boxSolid(0, 0, 0, r, h / 2, r),
    );
  }

  /** A cone with its base at -h/2 and its tip at +h/2 on the Y axis. */
  cone(r: number, h: number, o: PartOpts, sides = this.seg, capped = true): this {
    return this.add(new ConeGeometry(r, h, sides, 1, !capped), o, boxSolid(0, 0, 0, r * 0.6, h / 2, r * 0.6));
  }

  /** A sausage standing on the Y axis: `len` is the straight part between the round ends. */
  capsule(r: number, len: number, o: PartOpts, sides = Math.max(6, this.seg - 4)): this {
    const geo = new CapsuleGeometry(r, len, this.lod === 0 ? 2 : 3, sides);
    return this.add(geo, o, ballSolid(0, 0, 0, r, len / 2 + r, r));
  }

  torus(
    radius: number,
    tube: number,
    o: PartOpts,
    arc = Math.PI * 2,
    sides = [8, 10, 12][this.lod] as number,
    radial = [3, 4, 4][this.lod] as number,
  ): this {
    const around = Math.max(4, Math.round((sides * arc) / (Math.PI * 2)));
    const geo = new TorusGeometry(radius, tube, radial, around, arc);
    return this.add(geo, { cast: false, ...o }, null);
  }

  /** A faceted lump: 20 flat faces. */
  rock(r: number, o: PartOpts): this {
    return this.add(new IcosahedronGeometry(r, 0), o, ballSolid(0, 0, 0, r, r, r));
  }

  /** A faceted lump with 12 five-sided faces: chunkier than rock(). */
  chunk(r: number, o: PartOpts): this {
    return this.add(new DodecahedronGeometry(r, 0), o, ballSolid(0, 0, 0, r, r, r));
  }

  /**
   * A shape turned on the Y axis. `profile` is [radius, y] from the bottom up; start and end at
   * radius 0 to close it. Corners sharper than the crease angle stay crisp.
   */
  lathe(profile: readonly (readonly [number, number])[], o: PartOpts, sides = this.seg): this {
    let r = 0;
    let y0 = Infinity;
    let y1 = -Infinity;
    const pts = profile.map(([pr, py]) => {
      r = Math.max(r, pr);
      y0 = Math.min(y0, py);
      y1 = Math.max(y1, py);
      return new Vector2(Math.max(pr, 0), py);
    });
    const geo = new LatheGeometry(pts.reverse(), sides);
    return this.add(
      geo,
      { crease: 42, ...o },
      boxSolid(0, (y0 + y1) / 2, 0, r * 0.8, (y1 - y0) / 2, r * 0.8),
    );
  }

  /**
   * A hull lofted through cross-sections along Z (give them in order of increasing z). The
   * sections are joined with a smooth curve; both ends are closed.
   */
  loft(sections: readonly Section[], o: LoftOpts): this {
    const sub = this.lod === 0 ? 1 : 2;
    const rings: Required<Section>[] = [];
    const get = (i: number): Required<Section> => {
      const sec = sections[Math.max(0, Math.min(sections.length - 1, i))] as Section;
      return { z: sec.z, w: sec.w, y0: sec.y0, y1: sec.y1, n: sec.n ?? 2.6, x: sec.x ?? 0 };
    };
    const cr = (p0: number, p1: number, p2: number, p3: number, t: number): number =>
      0.5 *
      (2 * p1 +
        (p2 - p0) * t +
        (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
        (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
    for (let i = 0; i < sections.length - 1; i++) {
      const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
      for (let k = 0; k < sub; k++) {
        const t = k / sub;
        rings.push({
          z: b.z + (c.z - b.z) * t,
          w: Math.max(0, cr(a.w, b.w, c.w, d.w, t)),
          y0: cr(a.y0, b.y0, c.y0, d.y0, t),
          y1: cr(a.y1, b.y1, c.y1, d.y1, t),
          n: b.n + (c.n - b.n) * t,
          x: cr(a.x, b.x, c.x, d.x, t),
        });
      }
    }
    rings.push(get(sections.length - 1));

    const lift = o.lift ?? 0;
    // A stripe lying on another loft is a decal: no end caps, no baked shadow.
    const decal = o.arc !== undefined;
    const arc = o.arc ?? (o.open !== undefined ? ([-o.open, o.open] as const) : undefined);
    const full = o.around ?? (this.lod === 0 ? 8 : this.lod === 1 ? 12 : 16);
    const steps = arc ? Math.max(2, Math.round(full * (arc[1] - arc[0]))) : full;
    const perRing = arc ? steps + 1 : steps;
    const pos: number[] = [];
    for (const ring of rings) {
      const hh = Math.max(0, (ring.y1 - ring.y0) / 2) + lift;
      const yc = (ring.y0 + ring.y1) / 2;
      const w = ring.w + lift;
      for (let k = 0; k < perRing; k++) {
        const turn = arc ? arc[0] + ((arc[1] - arc[0]) * k) / steps : k / steps;
        // Angle 0 is the top centre; going round towards +X first.
        const a = Math.PI / 2 - turn * Math.PI * 2;
        pos.push(ring.x + w * spow(Math.cos(a), 2 / ring.n), yc + hh * spow(Math.sin(a), 2 / ring.n), ring.z);
      }
    }
    const idx: number[] = [];
    const last = rings.length - 1;
    for (let i = 0; i < last; i++) {
      for (let k = 0; k < steps; k++) {
        const k1 = arc ? k + 1 : (k + 1) % steps;
        const p0 = i * perRing + k;
        const p1 = i * perRing + k1;
        const p2 = (i + 1) * perRing + k1;
        const p3 = (i + 1) * perRing + k;
        idx.push(p0, p2, p1, p0, p3, p2);
      }
    }
    if (!decal) {
      for (const end of [0, last]) {
        const ring = rings[end] as Required<Section>;
        const centre = pos.length / 3;
        pos.push(ring.x, (ring.y0 + ring.y1) / 2, ring.z);
        for (let k = 0; k < steps; k++) {
          const p0 = end * perRing + k;
          const p1 = end * perRing + (arc ? k + 1 : (k + 1) % steps);
          if (end === 0) idx.push(centre, p0, p1);
          else idx.push(centre, p1, p0);
        }
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const solid: Solid = (p) => {
      let i = 0;
      while (i < rings.length - 2 && p.z > (rings[i + 1] as Required<Section>).z) i++;
      const a = rings[i] as Required<Section>;
      const b = rings[i + 1] as Required<Section>;
      const t = Math.max(0, Math.min(1, (p.z - a.z) / Math.max(1e-6, b.z - a.z)));
      const w = Math.max(1e-3, a.w + (b.w - a.w) * t);
      const y0 = a.y0 + (b.y0 - a.y0) * t;
      const y1 = a.y1 + (b.y1 - a.y1) * t;
      const hh = Math.max(1e-3, (y1 - y0) / 2);
      const n = a.n + (b.n - a.n) * t;
      const x = a.x + (b.x - a.x) * t;
      const d =
        Math.pow(
          Math.pow(Math.abs((p.x - x) / w), n) + Math.pow(Math.abs((p.y - (y0 + y1) / 2) / hh), n),
          1 / n,
        ) - 1;
      const along = Math.max(a.z - p.z, p.z - (rings[last] as Required<Section>).z, 0);
      return Math.max(d * Math.min(w, hh), along);
    };
    return this.add(
      geo,
      { crease: 50, cast: !decal, shade: !decal && o.shade !== false, ...o },
      decal ? null : solid,
    );
  }

  /**
   * A bent, tapered tube through `points` with round ends: arms, tails, horns, hoses, roll bars.
   * `radius` is one number or one per point.
   */
  tube(
    points: readonly V3[],
    radius: number | readonly number[],
    o: PartOpts,
    sides = this.lod === 2 ? 6 : 5,
  ): this {
    const curve = new CatmullRomCurve3(
      points.map((p) => new Vector3(p[0], p[1], p[2])),
      false,
      'centripetal',
    );
    const spans = points.length - 1;
    const perSpan = points.length === 2 ? 1 : this.lod + 1;
    const count = spans * perSpan;
    const radiusAt = (t: number): number => {
      if (typeof radius === 'number') return radius;
      const f = t * (radius.length - 1);
      const i = Math.min(radius.length - 2, Math.floor(f));
      const a = radius[i] ?? 0;
      const b = radius[i + 1] ?? a;
      return a + (b - a) * (f - i);
    };
    const pos: number[] = [];
    const nrm: number[] = [];
    const p = new Vector3();
    const tan = new Vector3();
    const n = new Vector3();
    const bi = new Vector3();
    const prev = new Vector3();
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      curve.getPoint(t, p);
      curve.getTangent(t, tan);
      if (i === 0) {
        n.set(1, 0, 0);
        if (Math.abs(tan.x) > 0.9) n.set(0, 1, 0);
        n.addScaledVector(tan, -n.dot(tan)).normalize();
      } else {
        // Carry the frame along the curve so the tube never twists.
        n.addScaledVector(tan, -n.dot(tan));
        if (n.lengthSq() < 1e-8) n.copy(prev);
        n.normalize();
      }
      prev.copy(n);
      bi.crossVectors(tan, n);
      const r = radiusAt(t);
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const cx = Math.cos(a);
        const sx = Math.sin(a);
        const nx = n.x * cx + bi.x * sx;
        const ny = n.y * cx + bi.y * sx;
        const nz = n.z * cx + bi.z * sx;
        pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
        nrm.push(nx, ny, nz);
      }
      if (i === 0 || i === count) {
        const out = i === 0 ? -1 : 1;
        pos.push(p.x + tan.x * r * 0.6 * out, p.y + tan.y * r * 0.6 * out, p.z + tan.z * r * 0.6 * out);
        nrm.push(tan.x * out, tan.y * out, tan.z * out);
      }
    }
    const idx: number[] = [];
    // Ring i starts at: i*sides, plus one for the front cap point once past ring 0.
    const start = (i: number): number => i * sides + (i > 0 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        const p0 = start(i) + k;
        const p1 = start(i) + k1;
        const p2 = start(i + 1) + k1;
        const p3 = start(i + 1) + k;
        idx.push(p0, p1, p2, p0, p2, p3);
      }
    }
    const capA = sides;
    const capB = start(count) + sides;
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      idx.push(capA, k1, k);
      idx.push(capB, start(count) + k, start(count) + k1);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
    geo.setIndex(idx);
    return this.add(geo, { cast: false, ...o }, null);
  }

  /**
   * A flat outline (x, y pairs, anticlockwise) given thickness along Z with bevelled edges: fins,
   * ears, end plates, stars. It is centred on Z.
   */
  plate(
    outline: readonly (readonly [number, number])[],
    depth: number,
    o: PartOpts,
    bevelSize = depth * 0.3,
  ): this {
    // No triangles for bevels on Low: the outline is what reads at that size.
    const bevel = this.lod === 0 ? 0 : bevelSize;
    const shape = new Shape();
    outline.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
    shape.closePath();
    const core = Math.max(1e-3, depth - bevel * 2);
    const geo = new ExtrudeGeometry(shape, {
      depth: core,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
      curveSegments: 1,
    });
    geo.translate(0, 0, -core / 2);
    return this.add(geo, { crease: 35, cast: false, ...o }, null);
  }

  /**
   * Glow geometry only: a soft ball of light, brightest in the middle and gone at its outline, so
   * flames and lamps still glow on Low, the one tier without a glow pass. Skipped on Medium and
   * High: there the screen effects make the halo, and a second one on top bleaches the kart.
   */
  halo(r: number, o: PartOpts): this {
    if (this.kind !== 'glow' || this.lod !== 0) return this;
    // Kept small and dim: several overlap on a small screen and bleach what they sit on.
    const k = 0.72;
    // Eight faces are enough: the shader fades it to nothing at the outline.
    const geo = new OctahedronGeometry(r * k, 0);
    const pos = geo.getAttribute('position');
    const nrm = geo.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      this.v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      nrm.setXYZ(i, this.v.x, this.v.y, this.v.z);
    }
    return this.add(geo, { ...o, glow: (o.glow ?? 1) * 0.8 }, null, 4);
  }

  /** Adds any geometry (and disposes it: the builder keeps its own copy of the numbers). */
  add(geo: BufferGeometry, o: PartOpts, solid: Solid | null = null, flag = 0): this {
    if (this.omitted.has(o.bone ?? 0)) {
      geo.dispose();
      return this;
    }
    let g = geo;
    this.dropSlivers(g);
    if (o.deform) {
      const pos = g.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        this.v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        o.deform(this.v);
        pos.setXYZ(i, this.v.x, this.v.y, this.v.z);
      }
    }
    const crease = o.crease ?? (o.deform ? 40 : undefined);
    if (crease !== undefined) {
      if (g.hasAttribute('uv')) g.deleteAttribute('uv');
      const creased = toCreasedNormals(g, (crease * Math.PI) / 180);
      const merged = mergeVertices(creased, 1e-4);
      if (creased !== g) creased.dispose();
      g.dispose();
      g = merged;
    }
    this.append(g, o, false, o.deform ? null : solid, flag);
    if (o.mirror) this.append(g, o, true, o.deform ? null : solid, flag);
    g.dispose();
    return this;
  }

  /** Removes triangles with no area (a lathe's poles, a loft that closes to a point): they shade as black specks. */
  private dropSlivers(geo: BufferGeometry): void {
    const pos = geo.getAttribute('position');
    const index = geo.getIndex();
    const count = index ? index.count : pos.count;
    const kept: number[] = [];
    const a = this.v;
    const b = this.s;
    const c = new Vector3();
    for (let i = 0; i < count; i += 3) {
      const i0 = index ? index.getX(i) : i;
      const i1 = index ? index.getX(i + 1) : i + 1;
      const i2 = index ? index.getX(i + 2) : i + 2;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1).sub(a);
      c.fromBufferAttribute(pos, i2).sub(a);
      if (b.cross(c).lengthSq() > 1e-16) kept.push(i0, i1, i2);
    }
    if (kept.length !== count) geo.setIndex(kept);
  }

  private append(
    geo: BufferGeometry,
    o: PartOpts,
    mirrored: boolean,
    solid: Solid | null,
    flag: number,
  ): void {
    const { m, nm, v, c } = this;
    const sc = o.scale ?? 1;
    if (typeof sc === 'number') this.s.set(sc, sc, sc);
    else this.s.set(sc[0], sc[1], sc[2]);
    const rot = o.rot;
    this.q.setFromEuler(rot ? this.e.set(rot[0], rot[1], rot[2]) : this.e.set(0, 0, 0));
    const at = o.at;
    m.compose(at ? v.set(at[0], at[1], at[2]) : v.set(0, 0, 0), this.q, this.s);
    if (mirrored) m.premultiply(MIRROR_X);
    m.premultiply(this.base);
    nm.getNormalMatrix(m);

    const pos = geo.getAttribute('position');
    const nrm = geo.getAttribute('normal');
    geo.computeBoundingBox();
    const minY = geo.boundingBox ? geo.boundingBox.min.y : 0;
    const spanY = geo.boundingBox ? Math.max(1e-6, geo.boundingBox.max.y - minY) : 1;

    c.set(o.color);
    const glow = o.glow ?? (this.kind === 'glow' ? 1 : 0);
    const extra =
      this.kind === 'glow' ? (o.alpha ?? 0) + (o.fresnel ? 2 : 0) + (o.soft ? 6 : 0) + flag : glow;
    const gain = this.kind === 'glow' ? glow : 1;
    const bone = o.bone ?? 0;
    // Parts that take no baked shadow are numbered -1.
    const lit = this.kind === 'solid' && o.shade !== false && glow < 0.5;
    const part = this.partCount++;
    const gloss = o.gloss ?? 0.25;

    const first = this.positions.length / 3;
    const lo = new Vector3(Infinity, Infinity, Infinity);
    const hi = new Vector3(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      v.set(pos.getX(i), y, pos.getZ(i)).applyMatrix4(m);
      lo.min(v);
      hi.max(v);
      this.positions.push(v.x, v.y, v.z);
      v.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).applyMatrix3(nm).normalize();
      this.normals.push(v.x, v.y, v.z);
      const k = o.fade === undefined ? gain : gain * (1 + (o.fade - 1) * ((y - minY) / spanY));
      this.colors.push(c.r * k, c.g * k, c.b * k, extra);
      this.gloss.push(gloss);
      this.bones.push(bone);
      this.parts.push(lit ? part : -1);
    }
    // Only parts that are themselves shaded cast: a decal lying on a surface must not darken it.
    if (this.kind === 'solid' && solid && o.cast !== false && o.shade !== false && glow < 0.5) {
      const pad = 0.1;
      this.occluders.push({
        part,
        bone,
        inv: m.clone().invert(),
        scale: Math.cbrt(Math.abs(m.determinant())),
        min: lo.subScalar(pad),
        max: hi.addScalar(pad),
        sd: solid,
      });
    }

    // A mirrored copy is inside out unless its triangles are wound the other way.
    const index = geo.getIndex();
    const count = index ? index.count : pos.count;
    for (let i = 0; i < count; i += 3) {
      const a = first + (index ? index.getX(i) : i);
      const b = first + (index ? index.getX(i + 1) : i + 1);
      const d = first + (index ? index.getX(i + 2) : i + 2);
      if (mirrored) this.indices.push(a, d, b);
      else this.indices.push(a, b, d);
    }
  }

  /**
   * Bakes light into the colours: lighter towards the top of the model, darker on faces that
   * look down, and a soft shadow on every vertex that is close to (or inside) another part.
   */
  private bake(): void {
    const { positions, normals, colors, parts, v } = this;
    const count = positions.length / 3;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      if ((parts[i] ?? -1) < 0) continue;
      const y = positions[i * 3 + 1] ?? 0;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const span = Math.max(1e-3, maxY - minY);
    const REACH = 0.075;
    for (let i = 0; i < count; i++) {
      const part = parts[i] ?? -1;
      if (part < 0) continue;
      const x = positions[i * 3] ?? 0;
      const y = positions[i * 3 + 1] ?? 0;
      const z = positions[i * 3 + 2] ?? 0;
      const ny = normals[i * 3 + 1] ?? 0;
      let open = 1;
      for (const occ of this.occluders) {
        if (occ.part === part) continue;
        if (
          x < occ.min.x ||
          x > occ.max.x ||
          y < occ.min.y ||
          y > occ.max.y ||
          z < occ.min.z ||
          z > occ.max.z
        )
          continue;
        const d = occ.sd(v.set(x, y, z).applyMatrix4(occ.inv)) * occ.scale;
        if (d >= REACH) continue;
        // Fully shadowed 4 cm inside the other part, clear 7.5 cm outside it.
        const t = Math.max(0, Math.min(1, (d + 0.04) / (REACH + 0.04)));
        open = Math.min(open, t * t * (3 - 2 * t));
      }
      const height = (y - minY) / span;
      // Tops catch the sky, undersides sit in their own shadow, and the whole model darkens towards the ground.
      const facing = ny < 0 ? 0.66 + 0.34 * (ny + 1) : 1 + 0.07 * ny;
      const shade = (0.66 + 0.42 * height) * facing * (0.55 + 0.45 * open);
      // Shadows lean a little towards blue-violet, as they do under a night sky full of neon.
      const cool = 1 - Math.min(1, shade);
      colors[i * 4] = (colors[i * 4] ?? 0) * shade * (1 - 0.18 * cool);
      colors[i * 4 + 1] = (colors[i * 4 + 1] ?? 0) * shade * (1 - 0.12 * cool);
      colors[i * 4 + 2] = (colors[i * 4 + 2] ?? 0) * shade * (1 + 0.1 * cool);
    }
  }

  /** The merged geometry. With `skinned`, it carries the attributes a SkinnedMesh needs. */
  build(skinned: boolean): BufferGeometry {
    if (this.kind === 'solid') this.bake();
    const geo = new BufferGeometry();
    const count = this.positions.length / 3;
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    geo.setAttribute('aColor', new BufferAttribute(new Float32Array(this.colors), 4));
    geo.setAttribute('aGloss', new BufferAttribute(new Float32Array(this.gloss), 1));
    if (skinned) {
      // Every vertex follows exactly one bone: the parts are rigid, only their joints move.
      const skinIndex = new Uint16Array(count * 4);
      const skinWeight = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        skinIndex[i * 4] = this.bones[i] ?? 0;
        skinWeight[i * 4] = 1;
      }
      geo.setAttribute('skinIndex', new BufferAttribute(skinIndex, 4));
      geo.setAttribute('skinWeight', new BufferAttribute(skinWeight, 4));
    }
    geo.setIndex(
      new BufferAttribute(count > 65535 ? new Uint32Array(this.indices) : new Uint16Array(this.indices), 1),
    );
    return geo;
  }
}
