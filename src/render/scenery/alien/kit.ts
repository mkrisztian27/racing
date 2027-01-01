/**
 * Shared tools for the Glowmoss Canyon scenery: colours, noise, places in the road frame, merged
 * batches with baked vertex colours, swept surfaces and small generated textures.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  LinearFilter,
  Matrix4,
  Mesh,
  RepeatWrapping,
  RGBAFormat,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec3 } from '@/core/math';
import { makeFrame, type TrackRuntime } from '@/core/track';

/** Same gain the track's neon uses, so scenery glow and road glow clip and bloom alike. */
export const GLOW = 1.7;

export const C = {
  rockDark: 0x24284e,
  rock: 0x2e3060,
  rockViolet: 0x44377c,
  rockPale: 0x5f5a9c,
  moss: 0x103c34,
  mossBright: 0x1c6450,
  mossGlow: 0x5dffa0,
  green: 0x8dff4a,
  violet: 0xc77dff,
  pink: 0xff4fd8,
  cyan: 0x4dffe0,
  amber: 0xffd86a,
  stem: 0x2b6c70,
  stemPale: 0x9adfd0,
  water: 0x7dfff0,
  mineral: 0xcfe8d8,
  skin: 0x2c3f6a,
  skinBelly: 0x5a6fa8,
  metal: 0x5d7688,
} as const;

/** A position with the road's frame there: build along these, never along world axes. */
export interface Place {
  pos: Vec3;
  fwd: Vec3;
  up: Vec3;
  right: Vec3;
}

export interface RoadPlace extends Place {
  halfWidth: number;
  shoulderL: number;
  shoulderR: number;
}

const F = makeFrame();

/** The place at (s, d, h) on a ribbon, with the road's frame and width there. */
export function placeOn(track: TrackRuntime, ribbon: number, s: number, d = 0, h = 0): RoadPlace {
  track.frameAt(ribbon, s, F);
  return {
    pos: {
      x: F.p.x + F.r.x * d + F.n.x * h,
      y: F.p.y + F.r.y * d + F.n.y * h,
      z: F.p.z + F.r.z * d + F.n.z * h,
    },
    fwd: { ...F.t },
    up: { ...F.n },
    right: { ...F.r },
    halfWidth: F.halfWidth,
    shoulderL: F.shoulderL,
    shoulderR: F.shoulderR,
  };
}

/** A place moved within its own frame: d to the right, h up, a forward. */
export function offsetPlace<T extends Place>(p: T, d: number, h: number, a = 0): T {
  return {
    ...p,
    pos: {
      x: p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
      y: p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
      z: p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
    },
  };
}

const vx = new Vector3();
const vy = new Vector3();
const vz = new Vector3();

/** Local → world for a place: local +X is right, +Y is up, −Z is forward. */
export function placeMatrix(p: Place, out = new Matrix4()): Matrix4 {
  vx.set(p.right.x, p.right.y, p.right.z);
  vy.set(p.up.x, p.up.y, p.up.z);
  vz.set(-p.fwd.x, -p.fwd.y, -p.fwd.z);
  return out.makeBasis(vx, vy, vz).setPosition(p.pos.x, p.pos.y, p.pos.z);
}

const ma = new Matrix4();
const mb = new Matrix4();

/** placeMatrix · translate(d, h, −a) · rotY(yaw) · tilt · scale, for one-off transforms. */
export function xf(
  p: Place,
  d = 0,
  h = 0,
  a = 0,
  sx = 1,
  sy = sx,
  sz = sx,
  yaw = 0,
  tiltX = 0,
  tiltZ = 0,
): Matrix4 {
  const m = placeMatrix(p, new Matrix4());
  m.multiply(ma.makeTranslation(d, h, -a));
  if (yaw !== 0) m.multiply(mb.makeRotationY(yaw));
  if (tiltX !== 0) m.multiply(mb.makeRotationX(tiltX));
  if (tiltZ !== 0) m.multiply(mb.makeRotationZ(tiltZ));
  return m.multiply(ma.makeScale(sx, sy, sz));
}

const col = new Color();

/** sRGB hex → linear RGB written into `out`, optionally brightened. */
export function lin(
  hex: number,
  gain = 1,
  out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
  col.setHex(hex);
  out[0] = col.r * gain;
  out[1] = col.g * gain;
  out[2] = col.b * gain;
  return out;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth value noise in [0, 1], the same for a given seed on every machine. */
export function makeNoise(seed: number): (x: number, y: number) => number {
  const hash = (ix: number, iy: number): number => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
}

export interface Paint {
  /** Colour at the bottom of the piece (its lowest local Y), sRGB hex. */
  c: number;
  /** Colour at the top; defaults to `c`. */
  c2?: number;
  gain?: number;
  /** 0..1: how much facet shading to bake in (for unlit pieces that should still read as solid). */
  facet?: number;
  /** 0..1: random brightness per triangle, so large rock faces break up into facets. */
  mottle?: number;
  /**
   * Wind: how far a vertex sways, in metres per unit of the piece's scale. A number applies to
   * the whole piece; a function gets the vertex's height in the piece (0 bottom .. 1 top).
   */
  wind?: number | ((t: number) => number);
  /** Pulse code for the glow shader (see shaders.ts): a number, or a function of the height 0..1. */
  fx?: number | ((t: number) => number);
  /** 0..1: darkens the bottom of the piece, as if the ground shaded it. */
  ao?: number;
  /** Keep the geometry's own (smooth) normals: round hides and skins instead of visible facets. */
  smooth?: boolean;
}

const LIGHT = new Vector3(0.35, 0.8, -0.45).normalize();
const n3 = new Vector3();

/**
 * Prepares a piece for merging: un-indexed, flat normals, a baked `color` attribute (a gradient
 * along the piece's own Y before it is transformed), no uvs. Consumes `geo`.
 */
export function painted(geo: BufferGeometry, paint: Paint, m?: Matrix4): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  const span = hi - lo || 1;
  const a = lin(paint.c, paint.gain ?? 1);
  const b = lin(paint.c2 ?? paint.c, paint.gain ?? 1, [0, 0, 0]);
  const t = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) t[i] = (pos.getY(i) - lo) / span;
  if (m) g.applyMatrix4(m);
  if (!paint.smooth || !g.getAttribute('normal')) g.computeVertexNormals();
  else g.normalizeNormals();
  const normal = g.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const fx = new Float32Array(pos.count * 2);
  const { wind, fx: code } = paint;
  const ao = paint.ao ?? 0;
  for (let i = 0; i < pos.count; i++) {
    fx[i * 2] = typeof wind === 'function' ? wind(t[i]!) : (wind ?? 0);
    fx[i * 2 + 1] = typeof code === 'function' ? code(t[i]!) : (code ?? 0);
  }
  g.setAttribute('aFx', new BufferAttribute(fx, 2));
  const facet = paint.facet ?? 0;
  const mottle = paint.mottle ?? 0;
  let patch = 1;
  for (let i = 0; i < pos.count; i++) {
    const k = t[i]!;
    if (mottle > 0 && i % 3 === 0) {
      // keyed on where the triangle is, so the same build always gives the same pattern
      const h = Math.sin(pos.getX(i) * 12.9898 + pos.getY(i) * 78.233 + pos.getZ(i) * 37.719) * 43758.5453;
      patch = 1 - mottle + 2 * mottle * (h - Math.floor(h));
    }
    let shade = patch;
    if (facet > 0) {
      n3.fromBufferAttribute(normal, i);
      shade *= 1 - facet + facet * (0.5 + 0.5 * n3.dot(LIGHT)) * 1.25;
    }
    if (ao > 0) shade *= 1 - ao * (1 - Math.min(1, k * 2.5)) ;
    colors[i * 3] = (a[0] + (b[0] - a[0]) * k) * shade;
    colors[i * 3 + 1] = (a[1] + (b[1] - a[1]) * k) * shade;
    colors[i * 3 + 2] = (a[2] + (b[2] - a[2]) * k) * shade;
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  return g;
}

/** A faceted piece (a tube, a grid) with its vertices welded and smooth normals; pair with `smooth`. Consumes `geo`. */
export function smoothed(geo: BufferGeometry): BufferGeometry {
  geo.deleteAttribute('normal');
  const welded = mergeVertices(geo, 1e-3);
  if (welded !== geo) geo.dispose();
  welded.computeVertexNormals();
  return welded;
}

/** Collects painted pieces and merges them into one mesh: one draw call per material. */
export class Batch {
  private parts: BufferGeometry[] = [];

  add(geo: BufferGeometry, paint: Paint, m?: Matrix4): void {
    this.parts.push(painted(geo, paint, m));
  }

  /** Adds a piece that already went through painted(). */
  push(geo: BufferGeometry): void {
    this.parts.push(geo);
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  /** The merged geometry (the pieces are disposed), or null when nothing was added. */
  geometry(): BufferGeometry | null {
    if (this.parts.length === 0) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return merged;
  }

  mesh(material: Material, name: string): Mesh | null {
    const g = this.geometry();
    if (!g) return null;
    const mesh = new Mesh(g, material);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }
}

/**
 * A surface through a grid of points: rows[r] holds cols × 3 numbers. Un-indexed, so that flat
 * shading and baked facet colours work per triangle.
 */
export function gridGeometry(rows: ArrayLike<number>[], closeCols = false): BufferGeometry {
  const cols = rows[0]!.length / 3;
  const quadsPerRow = closeCols ? cols : cols - 1;
  const out = new Float32Array((rows.length - 1) * quadsPerRow * 18);
  let o = 0;
  const put = (row: ArrayLike<number>, c: number): void => {
    out[o++] = row[c * 3]!;
    out[o++] = row[c * 3 + 1]!;
    out[o++] = row[c * 3 + 2]!;
  };
  for (let r = 0; r < rows.length - 1; r++) {
    const a = rows[r]!;
    const b = rows[r + 1]!;
    for (let c = 0; c < quadsPerRow; c++) {
      const c1 = (c + 1) % cols;
      put(a, c);
      put(b, c);
      put(b, c1);
      put(a, c);
      put(b, c1);
      put(a, c1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}

const ta = new Vector3();
const tb = new Vector3();
const tn = new Vector3();
const tt = new Vector3();

/**
 * A tube through `points` (x, y, z triples) with a radius per point: vines, tentacles, arches,
 * cables, the creature's neck. Ends are left open (they are buried or tapered to nothing).
 */
export function tubeGeometry(
  points: ArrayLike<number>,
  radius: (t: number) => number,
  sides = 5,
): BufferGeometry {
  const n = points.length / 3;
  const rows: Float32Array[] = [];
  tn.set(0.13, 0.97, 0.21);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1) * 3;
    const i1 = Math.min(n - 1, i + 1) * 3;
    tt.set(
      points[i1]! - points[i0]!,
      points[i1 + 1]! - points[i0 + 1]!,
      points[i1 + 2]! - points[i0 + 2]!,
    ).normalize();
    // carry the side vector along the curve so the tube does not twist
    ta.crossVectors(tt, tn);
    if (ta.lengthSq() < 1e-6) ta.set(1, 0, 0);
    ta.normalize();
    tb.crossVectors(ta, tt).normalize();
    tn.copy(tb);
    const r = radius(i / (n - 1));
    const row = new Float32Array(sides * 3);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const cx = Math.cos(a) * r;
      const cy = Math.sin(a) * r;
      row[k * 3] = points[i * 3]! + ta.x * cx + tb.x * cy;
      row[k * 3 + 1] = points[i * 3 + 1]! + ta.y * cx + tb.y * cy;
      row[k * 3 + 2] = points[i * 3 + 2]! + ta.z * cx + tb.z * cy;
    }
    rows.push(row);
  }
  return gridGeometry(rows, true);
}

/** A tiny RGBA texture filled by `fn(u, v)` → [r, g, b, a] in 0..1. No canvas, so it runs in Node. */
export function dataTexture(
  width: number,
  height: number,
  fn: (u: number, v: number) => readonly [number, number, number, number],
  repeat = false,
): DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = fn((x + 0.5) / width, (y + 0.5) / height);
      const i = (y * width + x) * 4;
      data[i] = Math.round(Math.min(1, Math.max(0, p[0])) * 255);
      data[i + 1] = Math.round(Math.min(1, Math.max(0, p[1])) * 255);
      data[i + 2] = Math.round(Math.min(1, Math.max(0, p[2])) * 255);
      data[i + 3] = Math.round(Math.min(1, Math.max(0, p[3])) * 255);
    }
  }
  const tex = new DataTexture(data, width, height, RGBAFormat);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  if (repeat) tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
