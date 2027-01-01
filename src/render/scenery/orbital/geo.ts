/**
 * A small builder for merged static geometry with vertex colours. Every shape is described in a
 * basis (origin + three axes) taken from a road frame, so nothing here knows about world up.
 */
import { BufferAttribute, BufferGeometry, Vector3, type Matrix4 } from 'three';
import type { Vec3 } from '@/core/math';

export type V = readonly [number, number, number];
export type RGB = readonly [number, number, number];

export const vec = (p: Vec3): V => [p.x, p.y, p.z];
export const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
/** a + b·s */
export const mad = (a: V, b: V, s: number): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V): V => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/** Origin and three unit axes. For a road frame: x = right, y = up, z = forward. */
export interface Basis {
  o: V;
  x: V;
  y: V;
  z: V;
}

export const at = (b: Basis, x: number, y: number, z: number): V => [
  b.o[0] + b.x[0] * x + b.y[0] * y + b.z[0] * z,
  b.o[1] + b.x[1] * x + b.y[1] * y + b.z[1] * z,
  b.o[2] + b.x[2] * x + b.y[2] * y + b.z[2] * z,
];

/** The same basis moved to a point given in its own coordinates. */
export const moved = (b: Basis, x: number, y: number, z: number): Basis => ({ o: at(b, x, y, z), x: b.x, y: b.y, z: b.z });

/** A basis whose z axis runs from a to b; `hint` fixes the roll (x is perpendicular to it). */
export function basisAlong(a: V, b: V, hint?: V): Basis {
  const z = norm(sub(b, a));
  let h = hint ?? ([0, 1, 0] as V);
  if (Math.abs(dot(h, z)) > 0.95) h = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const x = norm(cross(h, z));
  return { o: a, x, y: cross(z, x), z };
}

const scratch = new Vector3();

export class Geo {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  private vert(p: V, n: V, c: RGB, u = 0, v = 0): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  tri(a: V, b: V, c: V, color: RGB): void {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const i = this.vert(a, n, color);
    this.vert(b, n, color);
    this.vert(c, n, color);
    this.idx.push(i, i + 1, i + 2);
  }

  /** Corners in order round the quad. `uv` = [u0, v0, u1, v1] with a at (u0, v0) and c at (u1, v1). */
  quad(a: V, b: V, c: V, d: V, color: RGB, uv?: readonly [number, number, number, number]): void {
    // the stored normal follows the winding, which is what double-sided lit materials expect
    const n = norm(cross(sub(b, a), sub(d, a)));
    const [u0, v0, u1, v1] = uv ?? [0, 0, 1, 1];
    const i = this.vert(a, n, color, u0, v0);
    this.vert(b, n, color, u1, v0);
    this.vert(c, n, color, u1, v1);
    this.vert(d, n, color, u0, v1);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** A box between two corners given in the basis' own coordinates. */
  box(b: Basis, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, top?: RGB): void {
    const p = (x: number, y: number, z: number): V => at(b, x, y, z);
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color);
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color);
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), color);
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), top ?? color);
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color);
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color);
  }

  /** A square-section bar from a to b: four sides, no end caps. */
  beam(a: V, b: V, w: number, color: RGB, hint?: V, h = w): void {
    const f = basisAlong(a, b, hint);
    const l = len(sub(b, a));
    const p = (x: number, y: number, z: number): V => at(f, x, y, z);
    const x = w / 2;
    const y = h / 2;
    this.quad(p(-x, -y, 0), p(-x, -y, l), p(-x, y, l), p(-x, y, 0), color);
    this.quad(p(x, -y, l), p(x, -y, 0), p(x, y, 0), p(x, y, l), color);
    this.quad(p(-x, -y, 0), p(x, -y, 0), p(x, -y, l), p(-x, -y, l), color);
    this.quad(p(-x, y, l), p(x, y, l), p(x, y, 0), p(-x, y, 0), color);
  }

  /** A round (or tapered) tube from a to b with smooth sides. */
  cyl(a: V, b: V, r0: number, r1: number, sides: number, color: RGB, caps = true, hint?: V): void {
    const f = basisAlong(a, b, hint);
    const l = len(sub(b, a));
    const first = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const n: V = [f.x[0] * c + f.y[0] * s, f.x[1] * c + f.y[1] * s, f.x[2] * c + f.y[2] * s];
      this.vert(at(f, c * r0, s * r0, 0), n, color);
      this.vert(at(f, c * r1, s * r1, l), n, color);
    }
    for (let i = 0; i < sides; i++) {
      const k = first + i * 2;
      this.idx.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
    if (!caps) return;
    for (const [z, r, dir] of [[0, r0, -1], [l, r1, 1]] as const) {
      if (r < 0.01) continue;
      const n = mul(f.z, dir);
      const centre = this.vert(at(f, 0, 0, z), n, color);
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * Math.PI * 2;
        this.vert(at(f, Math.cos(t) * r, Math.sin(t) * r, z), n, color);
      }
      for (let i = 0; i < sides; i++) this.idx.push(centre, centre + 1 + i, centre + 2 + i);
    }
  }

  /** A flat disc facing `n`. */
  disc(c: V, n: V, r: number, sides: number, color: RGB): void {
    const f = basisAlong(c, add(c, n));
    const centre = this.vert(c, f.z, color, 0.5, 0.5);
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2;
      this.vert(at(f, Math.cos(t) * r, Math.sin(t) * r, 0), f.z, color);
    }
    for (let i = 0; i < sides; i++) this.idx.push(centre, centre + 1 + i, centre + 2 + i);
  }

  /** A lattice girder from a to b: four long chords and zigzag diagonals on two or four faces. */
  truss(a: V, b: V, size: number, bays: number, color: RGB, hint?: V, faces: 2 | 4 = 4): void {
    const f = basisAlong(a, b, hint);
    const l = len(sub(b, a));
    const h = size / 2;
    const m = Math.max(0.14, size * 0.11);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) this.beam(at(f, sx * h, sy * h, 0), at(f, sx * h, sy * h, l), m, color, f.x);
    for (let i = 0; i < bays; i++) {
      const z0 = (i / bays) * l;
      const z1 = ((i + 1) / bays) * l;
      const flip = i % 2 === 0 ? 1 : -1;
      for (const sx of [-1, 1]) this.beam(at(f, sx * h, -h * flip, z0), at(f, sx * h, h * flip, z1), m * 0.8, color, f.x);
      if (faces === 4) for (const sy of [-1, 1]) this.beam(at(f, -h * flip, sy * h, z0), at(f, h * flip, sy * h, z1), m * 0.8, color, f.y);
    }
  }

  /** Copies a Three.js primitive in, transformed. Uses the primitive's own colours when `color` is omitted. */
  addGeometry(g: BufferGeometry, m: Matrix4, color?: RGB): void {
    const position = g.getAttribute('position');
    const normal = g.getAttribute('normal');
    const own = g.getAttribute('color');
    const first = this.pos.length / 3;
    for (let i = 0; i < position.count; i++) {
      scratch.fromBufferAttribute(position, i).applyMatrix4(m);
      const p: V = [scratch.x, scratch.y, scratch.z];
      scratch.fromBufferAttribute(normal, i).transformDirection(m);
      const c: RGB = color ?? (own ? [own.getX(i), own.getY(i), own.getZ(i)] : [1, 1, 1]);
      this.vert(p, [scratch.x, scratch.y, scratch.z], c);
    }
    const index = g.getIndex();
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(first + index.getX(i));
    else for (let i = 0; i < position.count; i++) this.idx.push(first + i);
  }

  toGeometry(withUv = false): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    if (withUv) g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setIndex(new BufferAttribute(new Uint32Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}
