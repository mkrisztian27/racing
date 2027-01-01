/**
 * A small builder for merged static geometry with vertex colours. Every shape is described in a
 * basis (origin + three axes) taken from a road frame, so nothing here knows about world up.
 */
import { Box3, BufferAttribute, BufferGeometry, Sphere, Vector3, type Matrix4 } from 'three';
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

/** A rigid movement the vertex shader applies to part of a mesh (see MOTION in shaders.ts). */
export interface Motion {
  /**
   * 1 = spin round the axis, 2 = swing to and fro round it, 3 = slide to and fro along it,
   * 4 = travel along it and start again, 5 = a card of `amp` metres at the pivot, facing the camera.
   */
  kind: 1 | 2 | 3 | 4 | 5;
  pivot: V;
  axis: V;
  /** Cycles per second (keep to multiples of 0.001 so the wrapped clock stays seamless). */
  rate: number;
  phase: number;
  /** Radians for a swing, metres for a slide or a travel. */
  amp: number;
}

export type FxParams = readonly [number, number, number, number];
type Shade = readonly [number, number, number, number];
const NO_AUX: FxParams = [0, 0, 0, 0];

/**
 * `mode` decides what the fourth attribute holds. 'panel': where a vertex lies on its plate
 * (metres from a corner, and the plate's size), for the panel lines and edge shading of the lit
 * material. 'fx': the effect number and its three parameters, set with `fx` before adding shapes.
 */
export class Geo {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly aux: number[] = [];
  private readonly mot: number[] = [];
  private readonly idx: number[] = [];
  /** Effect number and parameters given to everything added from now on ('fx' mode). */
  fx: FxParams = NO_AUX;
  /** Movement given to everything added from now on (only kept when `moving`). */
  motion: Motion | null = null;
  /** In 'fx' mode: write each quad's size in metres into its texture coordinates. */
  metres = false;

  constructor(
    readonly mode: 'panel' | 'fx' = 'panel',
    readonly moving = false,
  ) {}

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  private vert(p: V, n: V, c: RGB, u = 0, v = 0, panel: FxParams = NO_AUX): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(u, v);
    const a = this.mode === 'fx' ? this.fx : panel;
    this.aux.push(a[0], a[1], a[2], a[3]);
    if (this.moving) {
      const m = this.motion;
      if (m) this.mot.push(m.pivot[0], m.pivot[1], m.pivot[2], m.axis[0], m.axis[1], m.axis[2], m.kind, m.rate, m.phase, m.amp);
      else this.mot.push(0, 0, 0, 0, 1, 0, 0, 0, 0, 0);
    }
    return this.pos.length / 3 - 1;
  }

  tri(a: V, b: V, c: V, color: RGB): void {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const i = this.vert(a, n, color);
    this.vert(b, n, color);
    this.vert(c, n, color);
    this.idx.push(i, i + 1, i + 2);
  }

  /**
   * Corners in order round the quad. `uv` = [u0, v0, u1, v1] with a at (u0, v0) and c at (u1, v1).
   * `k` brightens or darkens each corner (a baked gradient).
   */
  quad(a: V, b: V, c: V, d: V, color: RGB, uv?: readonly [number, number, number, number], k?: Shade): void {
    // the stored normal follows the winding, which is what double-sided lit materials expect
    const n = norm(cross(sub(b, a), sub(d, a)));
    const w = len(sub(b, a));
    const h = len(sub(d, a));
    const [u0, v0, u1, v1] = uv ?? (this.metres ? [0, 0, w, h] : [0, 0, 1, 1]);
    const ca = k ? shade(color, k[0]) : color;
    const cb = k ? shade(color, k[1]) : color;
    const cc = k ? shade(color, k[2]) : color;
    const cd = k ? shade(color, k[3]) : color;
    const i = this.vert(a, n, ca, u0, v0, [0, 0, w, h]);
    this.vert(b, n, cb, u1, v0, [w, 0, w, h]);
    this.vert(c, n, cc, u1, v1, [w, h, w, h]);
    this.vert(d, n, cd, u0, v1, [0, h, w, h]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** A box between two corners given in the basis' own coordinates, a little darker towards its foot. */
  box(b: Basis, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, top?: RGB): void {
    const p = (x: number, y: number, z: number): V => at(b, x, y, z);
    const g: Shade = [FOOT, FOOT, 1, 1];
    this.quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), color, undefined, g);
    this.quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), color, undefined, g);
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), shade(color, FOOT));
    this.quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), top ?? color);
    this.quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), color, undefined, g);
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), color, undefined, g);
  }

  /**
   * A box with its upright edges cut off and its top edge bevelled: reads as a moulded block
   * rather than a slab. `bevel` is clamped to what the box can take.
   */
  rbox(b: Basis, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, bevel: number, color: RGB, top?: RGB): void {
    const v = Math.min(bevel, (x1 - x0) * 0.45, (z1 - z0) * 0.45, (y1 - y0) * 0.45);
    const ring = (inset: number, y: number): V[] => {
      const a0 = x0 + inset;
      const a1 = x1 - inset;
      const c0 = z0 + inset;
      const c1 = z1 - inset;
      return [
        [a0 + v, c0],
        [a1 - v, c0],
        [a1, c0 + v],
        [a1, c1 - v],
        [a1 - v, c1],
        [a0 + v, c1],
        [a0, c1 - v],
        [a0, c0 + v],
      ].map(([x, z]) => at(b, x!, y, z!));
    };
    const foot = ring(0, y0);
    const shoulder = ring(0, y1 - v);
    const crown = ring(v * 0.8, y1);
    const cap = top ?? color;
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      this.quad(foot[i]!, foot[j]!, shoulder[j]!, shoulder[i]!, color, undefined, [FOOT, FOOT, 1, 1]);
      this.quad(shoulder[i]!, shoulder[j]!, crown[j]!, crown[i]!, shade(color, 1.12));
    }
    this.quad(crown[0]!, crown[1]!, crown[2]!, crown[3]!, cap);
    this.quad(crown[0]!, crown[3]!, crown[4]!, crown[7]!, cap);
    this.quad(crown[4]!, crown[5]!, crown[6]!, crown[7]!, cap);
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
    this.quad(p(-x, -y, 0), p(x, -y, 0), p(x, -y, l), p(-x, -y, l), shade(color, 0.8));
    this.quad(p(-x, y, l), p(x, y, l), p(x, y, 0), p(-x, y, 0), color);
  }

  /**
   * Joins a grid of vertices already added row by row ((rows + 1) x (cols + 1) of them, starting at
   * `first`) into quads, wound so that the faces agree with the stored normals whatever the
   * handedness of the basis they were built in.
   */
  private grid(first: number, rows: number, cols: number): void {
    const P = (i: number): V => [this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!];
    let flip = false;
    search: for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = first + r * (cols + 1) + c;
        const g = cross(sub(P(k + 1), P(k)), sub(P(k + cols + 1), P(k)));
        if (len(g) < 1e-6) continue;
        flip = dot(g, [this.nor[k * 3]!, this.nor[k * 3 + 1]!, this.nor[k * 3 + 2]!]) < 0;
        break search;
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const k = first + r * (cols + 1) + c;
        const l = k + cols + 1;
        if (flip) this.idx.push(k, l, k + 1, k + 1, l, l + 1);
        else this.idx.push(k, k + 1, l, k + 1, l + 1, l);
      }
    }
  }

  /**
   * Turns a profile of [radius, height] points round the basis' y axis: domes, drums, tanks,
   * dishes, bells. The colour darkens towards the foot by `foot` (1 = flat colour); `tones` gives
   * each profile point its own paint instead of one for all.
   */
  lathe(b: Basis, profile: ReadonlyArray<readonly [number, number]>, sides: number, color: RGB, options: { foot?: number; tones?: readonly RGB[]; arc?: number; closed?: boolean } = {}): void {
    const n = profile.length;
    const arc = options.arc ?? Math.PI * 2;
    const foot = options.foot ?? FOOT;
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of profile) {
      lo = Math.min(lo, p[1]);
      hi = Math.max(hi, p[1]);
    }
    const first = this.pos.length / 3;
    for (let j = 0; j < n; j++) {
      const [r, y] = profile[j]!;
      const before = profile[options.closed ? (j - 1 + n) % n : Math.max(0, j - 1)]!;
      const after = profile[options.closed ? (j + 1) % n : Math.min(n - 1, j + 1)]!;
      const dr = after[0] - before[0];
      const dy = after[1] - before[1];
      const l = Math.hypot(dr, dy) || 1;
      const nr = dy / l;
      const ny = -dr / l;
      const k = foot + (1 - foot) * (hi > lo ? (y - lo) / (hi - lo) : 1);
      const c = shade(options.tones?.[j] ?? color, k);
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * arc;
        const cs = Math.cos(t);
        const sn = Math.sin(t);
        const normal: V = [b.x[0] * cs * nr + b.y[0] * ny + b.z[0] * sn * nr, b.x[1] * cs * nr + b.y[1] * ny + b.z[1] * sn * nr, b.x[2] * cs * nr + b.y[2] * ny + b.z[2] * sn * nr];
        this.vert(at(b, cs * r, y, sn * r), normal, c, i / sides, j / (n - 1));
      }
    }
    this.grid(first, n - 1, sides);
  }

  /** A ball (or an egg: `ry` is its half height) round the basis' origin. */
  ball(b: Basis, r: number, sides: number, color: RGB, ry = r, foot = 0.6): void {
    const rings = Math.max(4, Math.round(sides * 0.6));
    const profile: Array<[number, number]> = [];
    for (let j = 0; j <= rings; j++) {
      const t = (j / rings) * Math.PI;
      profile.push([Math.sin(t) * r, -Math.cos(t) * ry]);
    }
    this.lathe(b, profile, sides, color, { foot });
  }

  /** A dome standing on the basis' x-z plane. */
  dome(b: Basis, r: number, h: number, sides: number, color: RGB, foot = 0.7): void {
    const rings = Math.max(3, Math.round(sides * 0.35));
    const profile: Array<[number, number]> = [];
    for (let j = 0; j <= rings; j++) {
      const t = (j / rings) * Math.PI * 0.5;
      profile.push([Math.cos(t) * r, Math.sin(t) * h]);
    }
    this.lathe(b, profile, sides, color, { foot });
  }

  /** A ring round the basis' y axis: `R` to the middle of the tube, `r` the tube's own radius. */
  torus(b: Basis, R: number, r: number, segments: number, sides: number, color: RGB, arc = Math.PI * 2): void {
    const profile: Array<[number, number]> = [];
    for (let j = 0; j <= sides; j++) {
      const t = (j / sides) * Math.PI * 2;
      profile.push([R + Math.cos(t) * r, Math.sin(t) * r]);
    }
    // the profile closes on itself: its first and last points share a normal
    const first = this.pos.length / 3;
    for (let j = 0; j <= sides; j++) {
      const t = (j / sides) * Math.PI * 2;
      const nr = Math.cos(t);
      const ny = Math.sin(t);
      const c = shade(color, 0.78 + 0.22 * (0.5 + 0.5 * ny));
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * arc;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const normal: V = [b.x[0] * cs * nr + b.y[0] * ny + b.z[0] * sn * nr, b.x[1] * cs * nr + b.y[1] * ny + b.z[1] * sn * nr, b.x[2] * cs * nr + b.y[2] * ny + b.z[2] * sn * nr];
        this.vert(at(b, cs * profile[j]![0], profile[j]![1], sn * profile[j]![0]), normal, c, i / segments, j / sides);
      }
    }
    this.grid(first, sides, segments);
  }

  /**
   * A round pipe through the points of a path, with smooth bends: pipe runs, cables, handrails,
   * arms. `r` may taper (one radius per point). `u0` and `uPerMetre` write the distance along the
   * path into the texture coordinate, for lights that run along it.
   */
  tube(path: readonly V[], r: number | readonly number[], sides: number, color: RGB, closed = false, uPerMetre = 0, u0 = 0): void {
    const n = path.length;
    if (n < 2) return;
    const first = this.pos.length / 3;
    let normal: V | null = null;
    let along = 0;
    const count = closed ? n + 1 : n;
    for (let j = 0; j < count; j++) {
      const p = path[j % n]!;
      const before = path[closed ? (j - 1 + n) % n : Math.max(0, j - 1)]!;
      const after = path[closed ? (j + 1) % n : Math.min(n - 1, j + 1)]!;
      const t = norm(sub(after, before));
      if (j > 0) along += len(sub(p, path[(j - 1) % n]!));
      if (!normal) {
        const h: V = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        normal = norm(cross(h, t));
      } else {
        normal = norm(sub(normal, mul(t, dot(normal, t))));
      }
      const bi = cross(t, normal);
      const radius = typeof r === 'number' ? r : r[Math.min(r.length - 1, j % n)]!;
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const out: V = [normal[0] * cs + bi[0] * sn, normal[1] * cs + bi[1] * sn, normal[2] * cs + bi[2] * sn];
        this.vert(mad(p, out, radius), out, color, u0 + along * uPerMetre, i / sides);
      }
    }
    this.grid(first, count - 1, sides);
  }

  /** A pill from a to b: a cylinder with round ends. */
  capsule(a: V, b: V, r: number, sides: number, color: RGB, hint?: V): void {
    const f = basisAlong(a, b, hint);
    const l = len(sub(b, a));
    const profile: Array<[number, number]> = [];
    const rings = 3;
    for (let j = 0; j <= rings; j++) {
      const t = (j / rings) * Math.PI * 0.5;
      profile.push([Math.sin(t) * r, -Math.cos(t) * r]);
    }
    for (let j = rings; j >= 0; j--) {
      const t = (j / rings) * Math.PI * 0.5;
      profile.push([Math.sin(t) * r, l + Math.cos(t) * r]);
    }
    this.lathe({ o: f.o, x: f.x, y: f.z, z: f.y }, profile, sides, color, { foot: 1 });
  }

  /** A round (or tapered) tube from a to b with smooth sides. */
  cyl(a: V, b: V, r0: number, r1: number, sides: number, color: RGB, caps = true, hint?: V, foot = 1): void {
    const f = basisAlong(a, b, hint);
    const l = len(sub(b, a));
    const first = this.pos.length / 3;
    const low = foot === 1 ? color : shade(color, foot);
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const n: V = [f.x[0] * c + f.y[0] * s, f.x[1] * c + f.y[1] * s, f.x[2] * c + f.y[2] * s];
      this.vert(at(f, c * r0, s * r0, 0), n, low, i / sides, 0);
      this.vert(at(f, c * r1, s * r1, l), n, color, i / sides, 1);
    }
    for (let i = 0; i < sides; i++) {
      const k = first + i * 2;
      this.idx.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
    if (!caps) return;
    for (const [z, r, dir] of [[0, r0, -1], [l, r1, 1]] as const) {
      if (r < 0.01) continue;
      const n = mul(f.z, dir);
      const centre = this.vert(at(f, 0, 0, z), n, dir < 0 ? low : color);
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * Math.PI * 2;
        this.vert(at(f, Math.cos(t) * r, Math.sin(t) * r, z), n, dir < 0 ? low : color);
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
      this.vert(at(f, Math.cos(t) * r, Math.sin(t) * r, 0), f.z, color, 0.5 + Math.cos(t) * 0.5, 0.5 + Math.sin(t) * 0.5);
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

  /** Takes over everything another builder of the same mode holds. */
  append(other: Geo): void {
    const first = this.pos.length / 3;
    const count = other.pos.length / 3;
    for (const v of other.pos) this.pos.push(v);
    for (const v of other.nor) this.nor.push(v);
    for (const v of other.col) this.col.push(v);
    for (const v of other.uv) this.uv.push(v);
    for (const v of other.aux) this.aux.push(v);
    if (this.moving) {
      if (other.moving) for (const v of other.mot) this.mot.push(v);
      else for (let i = 0; i < count; i++) this.mot.push(0, 0, 0, 0, 1, 0, 0, 0, 0, 0);
    }
    for (const i of other.idx) this.idx.push(first + i);
  }

  toGeometry(withUv = false): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    if (withUv || this.mode === 'fx') g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aux', new BufferAttribute(new Float32Array(this.aux), 4));
    if (this.moving) {
      const n = this.pos.length / 3;
      const pivot = new Float32Array(n * 3);
      const axis = new Float32Array(n * 4);
      const rate = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const k = i * 10;
        pivot.set([this.mot[k]!, this.mot[k + 1]!, this.mot[k + 2]!], i * 3);
        axis.set([this.mot[k + 3]!, this.mot[k + 4]!, this.mot[k + 5]!, this.mot[k + 6]!], i * 4);
        rate.set([this.mot[k + 7]!, this.mot[k + 8]!, this.mot[k + 9]!], i * 3);
      }
      g.setAttribute('mPivot', new BufferAttribute(pivot, 3));
      g.setAttribute('mAxis', new BufferAttribute(axis, 4));
      g.setAttribute('mRate', new BufferAttribute(rate, 3));
    }
    g.setIndex(new BufferAttribute(new Uint32Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * Cuts a geometry into up to 2^halvings parts by place, so the parts behind the camera can be left
 * out of a frame. The parts share the vertex buffers and differ in their index and bounds only: what
 * is drawn is the same, triangle for triangle. Dispose every part (the buffers go with the first).
 */
export function splitByPlace(g: BufferGeometry, halvings: number): BufferGeometry[] {
  const position = g.getAttribute('position').array;
  const sphere = new Sphere();
  const box = new Box3();
  let parts: Uint32Array[] = [Uint32Array.from(g.getIndex()!.array)];
  const centre = (index: Uint32Array, t: number, axis: number): number => position[index[t]! * 3 + axis]! + position[index[t + 1]! * 3 + axis]! + position[index[t + 2]! * 3 + axis]!;
  const bounds = (index: Uint32Array): Box3 => {
    box.makeEmpty();
    for (const i of index) box.expandByPoint(scratch.set(position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!));
    return box;
  };
  for (let n = 0; n < halvings; n++) {
    parts = parts.flatMap((index) => {
      const size = bounds(index).getSize(scratch);
      const axis = size.x >= size.y && size.x >= size.z ? 0 : size.z >= size.y ? 2 : 1;
      let mean = 0;
      for (let t = 0; t < index.length; t += 3) mean += centre(index, t, axis);
      mean /= index.length / 3;
      const low = new Uint32Array(index.length);
      const high = new Uint32Array(index.length);
      let a = 0;
      let b = 0;
      for (let t = 0; t < index.length; t += 3) {
        const isLow = centre(index, t, axis) < mean;
        for (let k = 0; k < 3; k++) {
          if (isLow) low[a++] = index[t + k]!;
          else high[b++] = index[t + k]!;
        }
      }
      return [low.slice(0, a), high.slice(0, b)].filter((part) => part.length > 0);
    });
  }
  return parts.map((index) => {
    const part = new BufferGeometry();
    for (const [name, attribute] of Object.entries(g.attributes)) part.setAttribute(name, attribute);
    part.setIndex(new BufferAttribute(index, 1));
    bounds(index).getBoundingSphere(sphere);
    part.boundingSphere = sphere.clone();
    return part;
  });
}

/** How dark the foot of a box or a lathed shape is painted, against 1 at its top. */
const FOOT = 0.72;
