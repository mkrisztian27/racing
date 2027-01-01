/**
 * A small accumulator for static, unlit, vertex-coloured geometry. Everything a material draws
 * goes into one Batch and leaves as one BufferGeometry: one draw call however many boxes.
 *
 * Shapes are given in a Basis (an origin plus right / up / forward axes), normally the road
 * frame, so the same code builds beside a flat street or a banked ramp.
 */
import { BufferAttribute, BufferGeometry } from 'three';

export type V3 = readonly [number, number, number];

export interface Basis {
  o: V3;
  r: V3;
  u: V3;
  f: V3;
}

export function at(b: Basis, d: number, h: number, a: number): [number, number, number] {
  return [
    b.o[0] + b.r[0] * d + b.u[0] * h + b.f[0] * a,
    b.o[1] + b.r[1] * d + b.u[1] * h + b.f[1] * a,
    b.o[2] + b.r[2] * d + b.u[2] * h + b.f[2] * a,
  ];
}

/** The same axes at another origin, given in this basis. */
export function moved(b: Basis, d: number, h: number, a: number): Basis {
  return { o: at(b, d, h, a), r: b.r, u: b.u, f: b.f };
}

/** Turned about its own up axis; positive angles turn forward toward right. */
export function turned(b: Basis, radians: number): Basis {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return {
    o: b.o,
    u: b.u,
    f: [b.f[0] * c + b.r[0] * s, b.f[1] * c + b.r[1] * s, b.f[2] * c + b.r[2] * s],
    r: [b.r[0] * c - b.f[0] * s, b.r[1] * c - b.f[1] * s, b.r[2] * c - b.f[2] * s],
  };
}

export function scaled(c: V3, k: number): [number, number, number] {
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function mix(a: V3, b: V3, k: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** Baked cartoon shading: tops bright, each pair of sides its own flat tone, undersides dark. */
function tone(nx: number, ny: number, nz: number): number {
  return 0.68 + 0.32 * ny + 0.1 * nx - 0.06 * nz;
}

export interface BoxOptions {
  /** Unlit glow: the colour is used as given on every face. */
  neon?: boolean;
  skipTop?: boolean;
  skipBottom?: boolean;
}

export class Batch {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];

  constructor(private readonly textured = false) {}

  get triangles(): number {
    return this.idx.length / 3;
  }

  private vertex(p: V3, c: V3, k: number, u: number, v: number): void {
    this.pos.push(p[0], p[1], p[2]);
    this.col.push(c[0] * k, c[1] * k, c[2] * k);
    if (this.textured) this.uv.push(u, v);
  }

  /**
   * A quad a-b-c-d (around its edge). With `outward` the winding is flipped if needed so the
   * front faces that way. `uv` = [u0, v0, u1, v1] with a at (u0, v0) and c at (u1, v1).
   */
  quad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    color: V3,
    neon = false,
    outward?: V3,
    uv?: readonly [number, number, number, number],
  ): void {
    const e1x = b[0] - a[0];
    const e1y = b[1] - a[1];
    const e1z = b[2] - a[2];
    const e2x = d[0] - a[0];
    const e2y = d[1] - a[1];
    const e2z = d[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const flip = outward !== undefined && nx * outward[0] + ny * outward[1] + nz * outward[2] < 0;
    const k = neon ? 1 : flip ? tone(-nx, -ny, -nz) : tone(nx, ny, nz);
    const first = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv ?? [0, 0, 1, 1];
    this.vertex(a, color, k, u0, v0);
    this.vertex(b, color, k, u1, v0);
    this.vertex(c, color, k, u1, v1);
    this.vertex(d, color, k, u0, v1);
    if (flip) this.idx.push(first, first + 2, first + 1, first, first + 3, first + 2);
    else this.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A quad whose bottom edge (a, b) and top edge (c, d) have different colours. */
  gradientQuad(
    a: V3,
    b: V3,
    c: V3,
    d: V3,
    bottom: V3,
    top: V3,
    uv?: readonly [number, number, number, number],
  ): void {
    const first = this.pos.length / 3;
    const [u0, v0, u1, v1] = uv ?? [0, 0, 1, 1];
    this.vertex(a, bottom, 1, u0, v0);
    this.vertex(b, bottom, 1, u1, v0);
    this.vertex(c, top, 1, u1, v1);
    this.vertex(d, top, 1, u0, v1);
    this.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  /** A box spanning d0..d1 (right), h0..h1 (up), a0..a1 (forward) in the basis. */
  box(
    b: Basis,
    d0: number,
    d1: number,
    h0: number,
    h1: number,
    a0: number,
    a1: number,
    color: V3,
    options: BoxOptions = {},
  ): void {
    const neon = options.neon === true;
    if (d0 > d1) [d0, d1] = [d1, d0];
    if (h0 > h1) [h0, h1] = [h1, h0];
    if (a0 > a1) [a0, a1] = [a1, a0];
    const p = (d: number, h: number, a: number): V3 => at(b, d, h, a);
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    this.quad(p(d0, h0, a0), p(d0, h0, a1), p(d0, h1, a1), p(d0, h1, a0), color, neon, neg(b.r));
    this.quad(p(d1, h0, a0), p(d1, h0, a1), p(d1, h1, a1), p(d1, h1, a0), color, neon, b.r);
    this.quad(p(d0, h0, a0), p(d1, h0, a0), p(d1, h1, a0), p(d0, h1, a0), color, neon, neg(b.f));
    this.quad(p(d0, h0, a1), p(d1, h0, a1), p(d1, h1, a1), p(d0, h1, a1), color, neon, b.f);
    if (!options.skipTop)
      this.quad(p(d0, h1, a0), p(d1, h1, a0), p(d1, h1, a1), p(d0, h1, a1), color, neon, b.u);
    if (!options.skipBottom)
      this.quad(p(d0, h0, a0), p(d1, h0, a0), p(d1, h0, a1), p(d0, h0, a1), color, neon, neg(b.u));
  }

  /** An upright prism (or cone frustum) around the basis origin; `cap` closes the top. */
  prism(
    b: Basis,
    r0: number,
    r1: number,
    h0: number,
    h1: number,
    sides: number,
    color: V3,
    neon = false,
    cap = true,
  ): void {
    const ring = (radius: number, h: number, k: number): V3 => {
      const a = (k / sides) * Math.PI * 2;
      return at(b, Math.cos(a) * radius, h, Math.sin(a) * radius);
    };
    for (let k = 0; k < sides; k++) {
      const mid = ((k + 0.5) / sides) * Math.PI * 2;
      const out: V3 = [
        b.r[0] * Math.cos(mid) + b.f[0] * Math.sin(mid),
        b.r[1] * Math.cos(mid) + b.f[1] * Math.sin(mid),
        b.r[2] * Math.cos(mid) + b.f[2] * Math.sin(mid),
      ];
      this.quad(ring(r0, h0, k), ring(r0, h0, k + 1), ring(r1, h1, k + 1), ring(r1, h1, k), color, neon, out);
    }
    if (cap) {
      const centre = at(b, 0, h1, 0);
      for (let k = 0; k < sides; k += 2)
        this.quad(centre, ring(r1, h1, k), ring(r1, h1, k + 1), ring(r1, h1, k + 2), color, neon, b.u);
    }
  }

  /** A flat ring lying in the basis's ground plane, seen from both sides. */
  flatRing(b: Basis, inner: number, outer: number, h: number, sides: number, color: V3): void {
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const p = (radius: number, a: number): V3 => at(b, Math.cos(a) * radius, h, Math.sin(a) * radius);
      this.quad(p(inner, a0), p(outer, a0), p(outer, a1), p(inner, a1), color, true, b.u);
      this.quad(p(inner, a0), p(outer, a0), p(outer, a1), p(inner, a1), color, true, [
        -b.u[0],
        -b.u[1],
        -b.u[2],
      ]);
    }
  }

  build(): BufferGeometry | null {
    return this.split(() => 0, 1)[0] ?? null;
  }

  /**
   * One geometry per bucket, by where each quad's first corner lies in plan: the renderer can
   * then cull the parts of the city that are behind the camera. Empty buckets are left out.
   */
  split(bucketOf: (x: number, z: number) => number, buckets: number): BufferGeometry[] {
    // every shape above is made of quads: four vertices and six indices each, in step
    const quads = this.pos.length / 12;
    const members: number[][] = [];
    for (let k = 0; k < buckets; k++) members.push([]);
    for (let q = 0; q < quads; q++) {
      const k = Math.min(
        buckets - 1,
        Math.max(0, Math.floor(bucketOf(this.pos[q * 12]!, this.pos[q * 12 + 2]!))),
      );
      members[k]!.push(q);
    }
    const out: BufferGeometry[] = [];
    for (const list of members) {
      if (list.length === 0) continue;
      const position = new Float32Array(list.length * 12);
      const color = new Float32Array(list.length * 12);
      const uv = new Float32Array(this.textured ? list.length * 8 : 0);
      const vertices = list.length * 4;
      const index = vertices > 65535 ? new Uint32Array(list.length * 6) : new Uint16Array(list.length * 6);
      list.forEach((q, n) => {
        for (let i = 0; i < 12; i++) {
          position[n * 12 + i] = this.pos[q * 12 + i]!;
          color[n * 12 + i] = this.col[q * 12 + i]!;
        }
        if (this.textured) for (let i = 0; i < 8; i++) uv[n * 8 + i] = this.uv[q * 8 + i]!;
        for (let i = 0; i < 6; i++) index[n * 6 + i] = this.idx[q * 6 + i]! - q * 4 + n * 4;
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setAttribute('color', new BufferAttribute(color, 3));
      if (this.textured) g.setAttribute('uv', new BufferAttribute(uv, 2));
      g.setIndex(new BufferAttribute(index, 1));
      g.computeBoundingSphere();
      out.push(g);
    }
    return out;
  }
}
