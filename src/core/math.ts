/**
 * Tiny vector maths for the simulation. Plain objects, no dependencies, safe to run in Node.
 *
 * Functions that take an `out` parameter write the result into it and return it; `out` may alias
 * an input. Prefer the `out` forms in per-tick code to avoid garbage on phones.
 *
 * Conventions used everywhere in the game: metres, seconds, radians. World space is right-handed
 * with +Y up, but GAMEPLAY NEVER ASSUMES WORLD UP — it uses the track's local frame (see
 * core/track.ts).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Vec3Tuple = readonly [number, number, number];

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function fromTuple(t: Vec3Tuple, out: Vec3 = vec3()): Vec3 {
  out.x = t[0];
  out.y = t[1];
  out.z = t[2];
  return out;
}

export function set(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function copy(out: Vec3, a: Vec3): Vec3 {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function clone(a: Vec3): Vec3 {
  return { x: a.x, y: a.y, z: a.z };
}

export function add(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function sub(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scale(out: Vec3, a: Vec3, s: number): Vec3 {
  out.x = a.x * s;
  out.y = a.y * s;
  out.z = a.z * s;
  return out;
}

/** out = a + b * s */
export function addScaled(out: Vec3, a: Vec3, b: Vec3, s: number): Vec3 {
  out.x = a.x + b.x * s;
  out.y = a.y + b.y * s;
  out.z = a.z + b.z * s;
  return out;
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const x = a.y * b.z - a.z * b.y;
  const y = a.z * b.x - a.x * b.z;
  const z = a.x * b.y - a.y * b.x;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function lengthSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function length(a: Vec3): number {
  return Math.sqrt(lengthSq(a));
}

export function distanceSq(a: Vec3, b: Vec3): number {
  const x = a.x - b.x;
  const y = a.y - b.y;
  const z = a.z - b.z;
  return x * x + y * y + z * z;
}

export function distance(a: Vec3, b: Vec3): number {
  return Math.sqrt(distanceSq(a, b));
}

/** Normalises `a` into `out`. A zero vector stays zero. */
export function normalize(out: Vec3, a: Vec3): Vec3 {
  const l = length(a);
  if (l > 1e-12) {
    const k = 1 / l;
    out.x = a.x * k;
    out.y = a.y * k;
    out.z = a.z * k;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}

export function lerp(out: Vec3, a: Vec3, b: Vec3, t: number): Vec3 {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.z = a.z + (b.z - a.z) * t;
  return out;
}

/** Removes from `v` its component along the unit normal `n`. */
export function projectOnPlane(out: Vec3, v: Vec3, n: Vec3): Vec3 {
  const k = dot(v, n);
  out.x = v.x - n.x * k;
  out.y = v.y - n.y * k;
  out.z = v.z - n.z * k;
  return out;
}

/** Rotates `v` by `angle` radians about the unit `axis` (right-hand rule). */
export function rotateAround(out: Vec3, v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = dot(axis, v) * (1 - c);
  const cx = axis.y * v.z - axis.z * v.y;
  const cy = axis.z * v.x - axis.x * v.z;
  const cz = axis.x * v.y - axis.y * v.x;
  const x = v.x * c + cx * s + axis.x * k;
  const y = v.y * c + cy * s + axis.y * k;
  const z = v.z * c + cz * s + axis.z * k;
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function isFiniteVec(a: Vec3): boolean {
  return Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);
}

// ---- scalars ----------------------------------------------------------------------------------

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of mix, unclamped. */
export function invMix(a: number, b: number, x: number): number {
  return a === b ? 0 : (x - a) / (b - a);
}

export function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * Frame-rate independent exponential approach: moves `current` toward `target` at `lambda` per
 * second (higher = snappier). damp(a, b, 8, dt) closes ~63% of the gap every 1/8 s.
 */
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return target + (current - target) * Math.exp(-lambda * dt);
}

/** Moves `current` toward `target` by at most `maxDelta`. */
export function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  return Math.max(current - maxDelta, target);
}

/** Wraps `x` into [0, period). */
export function wrap(x: number, period: number): number {
  const r = x % period;
  return r < 0 ? r + period : r;
}

/** Wraps a difference into [-period/2, period/2): the short way round a loop. */
export function wrapDelta(d: number, period: number): number {
  let r = d % period;
  if (r >= period / 2) r -= period;
  else if (r < -period / 2) r += period;
  return r;
}

export function sign(x: number): -1 | 0 | 1 {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}
