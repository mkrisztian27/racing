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

export const REST: V3 = [0, 0, 0];

export interface ShapeOptions {
  neon?: boolean;
  /** Brightness at the bottom and at the top of the shape: a baked gradient (default 0.72 → 1.08). */
  grade?: readonly [number, number];
  capTop?: boolean;
  capBottom?: boolean;
}

const GRADE: readonly [number, number] = [0.72, 1.08];

/** A rectangle with rounded corners in plan, as [right, forward] pairs, counter-clockwise from above. */
export function roundRect(hx: number, hz: number, radius: number, segments: number): Array<[number, number]> {
  const r = Math.min(radius, hx * 0.95, hz * 0.95);
  const out: Array<[number, number]> = [];
  const corners: Array<[number, number, number]> = [
    [hx - r, hz - r, 0],
    [-(hx - r), hz - r, Math.PI / 2],
    [-(hx - r), -(hz - r), Math.PI],
    [hx - r, -(hz - r), Math.PI * 1.5],
  ];
  for (const [cx, cz, a0] of corners)
    for (let k = 0; k <= segments; k++) {
      const a = a0 + (k / segments) * (Math.PI / 2);
      out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  return out;
}

export function polygon(radius: number, sides: number, phase = 0, squash = 1): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let k = 0; k < sides; k++) {
    const a = phase + (k / sides) * Math.PI * 2;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius * squash]);
  }
  return out;
}

export class Batch {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];
  private readonly ax: number[] = [];
  /**
   * Three numbers stored with every vertex added from now on, for the shaders: a random phase,
   * an animation mode and a parameter (see shaders.ts). Set it, add shapes, set it back to REST.
   */
  aux: V3 = REST;

  constructor(private readonly textured = false) {}

  /** Adds shapes with an animation code, then restores the previous one. */
  withAux(aux: V3, build: () => void): void {
    const before = this.aux;
    this.aux = aux;
    build();
    this.aux = before;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }

  private vertex(p: V3, c: V3, k: number, u: number, v: number): void {
    this.pos.push(p[0], p[1], p[2]);
    this.col.push(c[0] * k, c[1] * k, c[2] * k);
    this.ax.push(this.aux[0], this.aux[1], this.aux[2]);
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
    grade?: readonly [number, number, number, number],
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
    this.vertex(a, color, grade ? k * grade[0] : k, u0, v0);
    this.vertex(b, color, grade ? k * grade[1] : k, u1, v0);
    this.vertex(c, color, grade ? k * grade[2] : k, u1, v1);
    this.vertex(d, color, grade ? k * grade[3] : k, u0, v1);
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


  /**
   * A closed outline in plan pushed up from h0 to h1; `taper` scales the top outline about the
   * origin (1 = straight walls), `twist` turns it. Covers chamfered and rounded boxes, bevels,
   * plinths, arrows and tapered housings.
   */
  extrude(
    b: Basis,
    outline: ReadonlyArray<readonly [number, number]>,
    h0: number,
    h1: number,
    color: V3,
    options: ShapeOptions & { taper?: number; twist?: number } = {},
  ): void {
    const neon = options.neon === true;
    const grade = options.grade ?? GRADE;
    const taper = options.taper ?? 1;
    const cs = Math.cos(options.twist ?? 0);
    const sn = Math.sin(options.twist ?? 0);
    const n = outline.length;
    const lo = (k: number): V3 => at(b, outline[k % n]![0], h0, outline[k % n]![1]);
    const hi = (k: number): V3 => {
      const [x, z] = outline[k % n]!;
      return at(b, (x * cs - z * sn) * taper, h1, (x * sn + z * cs) * taper);
    };
    const g: readonly [number, number, number, number] = [grade[0], grade[0], grade[1], grade[1]];
    for (let k = 0; k < n; k++) {
      const [x0, z0] = outline[k]!;
      const [x1, z1] = outline[(k + 1) % n]!;
      const mx = (x0 + x1) / 2;
      const mz = (z0 + z1) / 2;
      const out: V3 = [b.r[0] * mx + b.f[0] * mz, b.r[1] * mx + b.f[1] * mz, b.r[2] * mx + b.f[2] * mz];
      this.quad(lo(k), lo(k + 1), hi(k + 1), hi(k), color, neon, out, undefined, neon ? undefined : g);
    }
    const lid = (at0: (k: number) => V3, _h: number, k: number, up: V3): void => {
      // the fan starts at the middle of the outline itself, which need not be the basis origin
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < n; i++) {
        const q = at0(i);
        cx += q[0] / n;
        cy += q[1] / n;
        cz += q[2] / n;
      }
      const centre: V3 = [cx, cy, cz];
      const g4: readonly [number, number, number, number] = [k, k, k, k];
      for (let i = 0; i < n; i += 2)
        this.quad(centre, at0(i), at0(i + 1), at0(i + 2), color, neon, up, undefined, neon ? undefined : g4);
    };
    if (options.capTop !== false) lid(hi, h1, grade[1], b.u);
    if (options.capBottom === true) lid(lo, h0, grade[0], [-b.u[0], -b.u[1], -b.u[2]]);
  }

  /**
   * A profile of [radius, height] pairs turned about the basis's up axis: domes, tanks, capsules,
   * bollards, nacelles. `squash` flattens it along the forward axis.
   */
  lathe(
    b: Basis,
    profile: ReadonlyArray<readonly [number, number]>,
    sides: number,
    color: V3,
    options: ShapeOptions & { squash?: number } = {},
  ): void {
    const neon = options.neon === true;
    const grade = options.grade ?? GRADE;
    const squash = options.squash ?? 1;
    let hMin = Infinity;
    let hMax = -Infinity;
    for (const [, h] of profile) {
      hMin = Math.min(hMin, h);
      hMax = Math.max(hMax, h);
    }
    const span = hMax - hMin || 1;
    const k = (h: number): number => grade[0] + ((grade[1] - grade[0]) * (h - hMin)) / span;
    const p = (i: number, s: number): V3 => {
      const a = (s / sides) * Math.PI * 2;
      return at(b, Math.cos(a) * profile[i]![0], profile[i]![1], Math.sin(a) * profile[i]![0] * squash);
    };
    for (let i = 0; i + 1 < profile.length; i++) {
      const [r0, h0] = profile[i]!;
      const [r1, h1] = profile[i + 1]!;
      if (r0 < 1e-4 && r1 < 1e-4) continue;
      const slope = h1 === h0 ? (r1 > r0 ? -1 : 1) : (r0 - r1) / Math.abs(h1 - h0);
      const g: readonly [number, number, number, number] = [k(h0), k(h0), k(h1), k(h1)];
      for (let s = 0; s < sides; s++) {
        const mid = ((s + 0.5) / sides) * Math.PI * 2;
        const c = Math.cos(mid);
        const sn = Math.sin(mid);
        const up = h1 === h0 ? slope : slope * 0.7;
        const flat = h1 === h0 ? 0 : 1;
        const out: V3 = [
          (b.r[0] * c + b.f[0] * sn) * flat + b.u[0] * up,
          (b.r[1] * c + b.f[1] * sn) * flat + b.u[1] * up,
          (b.r[2] * c + b.f[2] * sn) * flat + b.u[2] * up,
        ];
        this.quad(p(i, s), p(i, s + 1), p(i + 1, s + 1), p(i + 1, s), color, neon, out, undefined, neon ? undefined : g);
      }
    }
  }

  /** A ring of round section lying in the basis's ground plane at height h (or an arc of one). */
  torus(
    b: Basis,
    radius: number,
    tube: number,
    h: number,
    segments: number,
    sides: number,
    color: V3,
    neon = false,
    arc: readonly [number, number] = [0, Math.PI * 2],
  ): void {
    const p = (i: number, j: number): V3 => {
      const a = arc[0] + ((arc[1] - arc[0]) * i) / segments;
      const t = (j / sides) * Math.PI * 2;
      const r = radius + Math.cos(t) * tube;
      return at(b, Math.cos(a) * r, h + Math.sin(t) * tube, Math.sin(a) * r);
    };
    for (let i = 0; i < segments; i++) {
      const a = arc[0] + ((arc[1] - arc[0]) * (i + 0.5)) / segments;
      for (let j = 0; j < sides; j++) {
        const t = ((j + 0.5) / sides) * Math.PI * 2;
        const c = Math.cos(t);
        const out: V3 = [
          (b.r[0] * Math.cos(a) + b.f[0] * Math.sin(a)) * c + b.u[0] * Math.sin(t),
          (b.r[1] * Math.cos(a) + b.f[1] * Math.sin(a)) * c + b.u[1] * Math.sin(t),
          (b.r[2] * Math.cos(a) + b.f[2] * Math.sin(a)) * c + b.u[2] * Math.sin(t),
        ];
        this.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1), color, neon, out);
      }
    }
  }

  /** A round tube along a polyline in world space: cables, pipes, arches, rails. */
  tube(points: ReadonlyArray<V3>, radius: number, sides: number, color: V3, neon = false): void {
    const n = points.length;
    if (n < 2) return;
    const frames: Array<[V3, V3]> = [];
    for (let i = 0; i < n; i++) {
      const a = points[Math.max(0, i - 1)]!;
      const c = points[Math.min(n - 1, i + 1)]!;
      let tx = c[0] - a[0];
      let ty = c[1] - a[1];
      let tz = c[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      // a side vector square to the run: across world up, or across world x for a vertical run
      let sx = Math.abs(ty) > 0.95 ? 0 : -tz;
      let sy = Math.abs(ty) > 0.95 ? -tz : 0;
      let sz = Math.abs(ty) > 0.95 ? ty : tx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl;
      sy /= sl;
      sz /= sl;
      frames.push([
        [sx, sy, sz],
        [ty * sz - tz * sy, tz * sx - tx * sz, tx * sy - ty * sx],
      ]);
    }
    const p = (i: number, j: number): V3 => {
      const t = (j / sides) * Math.PI * 2;
      const [s, u] = frames[i]!;
      const o = points[i]!;
      const c = Math.cos(t) * radius;
      const w = Math.sin(t) * radius;
      return [o[0] + s[0] * c + u[0] * w, o[1] + s[1] * c + u[1] * w, o[2] + s[2] * c + u[2] * w];
    };
    for (let i = 0; i + 1 < n; i++) {
      for (let j = 0; j < sides; j++) {
        const t = ((j + 0.5) / sides) * Math.PI * 2;
        const [s, u] = frames[i]!;
        const out: V3 = [
          s[0] * Math.cos(t) + u[0] * Math.sin(t),
          s[1] * Math.cos(t) + u[1] * Math.sin(t),
          s[2] * Math.cos(t) + u[2] * Math.sin(t),
        ];
        this.quad(p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1), color, neon, out);
      }
    }
  }

  /** A ball (or a dome with `dome`), optionally squashed along up or forward. */
  ball(
    b: Basis,
    radius: number,
    sides: number,
    rings: number,
    color: V3,
    options: ShapeOptions & { squash?: number; flatten?: number; dome?: boolean } = {},
  ): void {
    const profile: Array<[number, number]> = [];
    const from = options.dome ? 0 : -Math.PI / 2;
    for (let k = 0; k <= rings; k++) {
      const a = from + ((Math.PI / 2 - from) * k) / rings;
      profile.push([Math.cos(a) * radius, Math.sin(a) * radius * (options.flatten ?? 1)]);
    }
    this.lathe(b, profile, sides, color, options);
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
      const aux = new Float32Array(list.length * 12);
      const uv = new Float32Array(this.textured ? list.length * 8 : 0);
      const vertices = list.length * 4;
      const index = vertices > 65535 ? new Uint32Array(list.length * 6) : new Uint16Array(list.length * 6);
      list.forEach((q, n) => {
        for (let i = 0; i < 12; i++) {
          position[n * 12 + i] = this.pos[q * 12 + i]!;
          color[n * 12 + i] = this.col[q * 12 + i]!;
          aux[n * 12 + i] = this.ax[q * 12 + i]!;
        }
        if (this.textured) for (let i = 0; i < 8; i++) uv[n * 8 + i] = this.uv[q * 8 + i]!;
        for (let i = 0; i < 6; i++) index[n * 6 + i] = this.idx[q * 6 + i]! - q * 4 + n * 4;
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setAttribute('color', new BufferAttribute(color, 3));
      g.setAttribute('aux', new BufferAttribute(aux, 3));
      if (this.textured) g.setAttribute('uv', new BufferAttribute(uv, 2));
      g.setIndex(new BufferAttribute(index, 1));
      g.computeBoundingSphere();
      out.push(g);
    }
    return out;
  }
}
