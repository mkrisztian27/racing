/**
 * Merges many small primitives into one geometry with per-vertex colour, so a whole kart and its
 * pilot draw in a single call with a shared material.
 *
 * Every vertex carries `aColor` (rgb + one extra number) and the index of the bone that moves it.
 * What the extra number means depends on the material the geometry is drawn with:
 *   - solid (toon) material: how much the surface glows by itself, 0..1;
 *   - glow (fx) material: how much it hides what is behind it, 0..1, plus 2 when the part should
 *     only show at grazing angles (glass, bubbles). See materials.ts.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Euler,
  IcosahedronGeometry,
  Matrix3,
  Matrix4,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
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
  /** Glow parts only: how much the part hides what is behind it, 0 = pure added light. */
  alpha?: number;
  /** Glow parts only: show mostly at grazing angles, like glass. */
  fresnel?: boolean;
  /** Brightness at the primitive's top (+Y before rotation) relative to its bottom; makes flames taper out. */
  fade?: number;
  bone?: number;
  /** Also add a copy mirrored across the kart's centre line (x → -x). */
  mirror?: boolean;
}

/** Segment counts per quality tier: round things get rounder when there are triangles to spare. */
const ROUND_SEGMENTS: Record<Quality, number> = { low: 8, medium: 10, high: 14 };

const MIRROR_X = new Matrix4().makeScale(-1, 1, 1);

export class GeoBuilder {
  /** Number of sides on round primitives. */
  readonly seg: number;
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly bones: number[] = [];
  private readonly indices: number[] = [];
  private readonly base = new Matrix4();

  private readonly m = new Matrix4();
  private readonly nm = new Matrix3();
  private readonly v = new Vector3();
  private readonly q = new Quaternion();
  private readonly e = new Euler();
  private readonly s = new Vector3();
  private readonly c = new Color();

  constructor(
    quality: Quality,
    /** 'glow' packs colour for the fx material, 'solid' for the toon material. */
    private readonly kind: 'solid' | 'glow' = 'solid',
  ) {
    this.seg = ROUND_SEGMENTS[quality];
  }

  get triangles(): number {
    return this.indices.length / 3;
  }

  /** Everything added from now on is placed relative to `offset` and scaled by `scale`. */
  setFrame(offset: V3, scale: number): void {
    this.base.makeScale(scale, scale, scale).setPosition(offset[0], offset[1], offset[2]);
  }

  box(w: number, h: number, d: number, o: PartOpts): this {
    return this.add(new BoxGeometry(w, h, d), o);
  }

  ball(r: number, o: PartOpts): this {
    return this.add(new SphereGeometry(r, this.seg, Math.max(5, this.seg - 2)), o);
  }

  /** A small ball for details (eyes, hands, lamps): far fewer faces than ball(). */
  bead(r: number, o: PartOpts): this {
    const around = this.seg > 10 ? 8 : 6;
    return this.add(new SphereGeometry(r, around, around - 2), o);
  }

  /** A cylinder standing on the Y axis. `sides` overrides the tier's roundness (4 = a square bar). */
  cyl(rTop: number, rBottom: number, h: number, o: PartOpts, sides = this.seg, capped = true): this {
    return this.add(new CylinderGeometry(rTop, rBottom, h, sides, 1, !capped), o);
  }

  /** A cone with its base at -h/2 and its tip at +h/2 on the Y axis. */
  cone(r: number, h: number, o: PartOpts, sides = this.seg, capped = true): this {
    return this.add(new ConeGeometry(r, h, sides, 1, !capped), o);
  }

  torus(radius: number, tube: number, o: PartOpts, arc = Math.PI * 2): this {
    const around = Math.max(5, Math.round((this.seg * 1.25 * arc) / (Math.PI * 2)));
    return this.add(new TorusGeometry(radius, tube, 4, around, arc), o);
  }

  /** A faceted lump: 20 flat faces. */
  rock(r: number, o: PartOpts): this {
    return this.add(new IcosahedronGeometry(r, 0), o);
  }

  /** A faceted lump with 12 five-sided faces: chunkier than rock(). */
  chunk(r: number, o: PartOpts): this {
    return this.add(new DodecahedronGeometry(r, 0), o);
  }

  /** Adds any geometry (and disposes it: the builder keeps its own copy of the numbers). */
  add(geo: BufferGeometry, o: PartOpts): this {
    this.append(geo, o, false);
    if (o.mirror) this.append(geo, o, true);
    geo.dispose();
    return this;
  }

  private append(geo: BufferGeometry, o: PartOpts, mirrored: boolean): void {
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
    const extra = this.kind === 'glow' ? (o.alpha ?? 0) + (o.fresnel ? 2 : 0) : glow;
    const gain = this.kind === 'glow' ? glow : 1;
    const bone = o.bone ?? 0;

    const first = this.positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      v.set(pos.getX(i), y, pos.getZ(i)).applyMatrix4(m);
      this.positions.push(v.x, v.y, v.z);
      v.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).applyMatrix3(nm).normalize();
      this.normals.push(v.x, v.y, v.z);
      const k = o.fade === undefined ? gain : gain * (1 + (o.fade - 1) * ((y - minY) / spanY));
      this.colors.push(c.r * k, c.g * k, c.b * k, extra);
      this.bones.push(bone);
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

  /** The merged geometry. With `skinned`, it carries the attributes a SkinnedMesh needs. */
  build(skinned: boolean): BufferGeometry {
    const geo = new BufferGeometry();
    const count = this.positions.length / 3;
    geo.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3));
    geo.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    geo.setAttribute('aColor', new BufferAttribute(new Float32Array(this.colors), 4));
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
