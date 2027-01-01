/**
 * The station's kit of parts: chunky, rounded fittings that the set pieces and the roadside
 * dressing are assembled from. Every part stands in the basis it is given (y is its own "up",
 * taken from the road or the deck, never from the world) and ends in a foot, a cradle or a bracket.
 */
import type { Rng } from '@/core/rng';
import { add, at, cross, len, mad, mul, norm, shade, sub, type Basis, type RGB, type V } from './geo';
import { C, N, halo, standAt, windows, withFx, type Kit } from './kit';

const TAU = Math.PI * 2;
const round = (kit: Kit, high: number, low: number): number => (kit.quality === 'low' ? low : kit.quality === 'medium' ? Math.round(low + (high - low) * 0.35) : Math.round(high * 1.25));
/** A rate the wrapped clock closes on: a multiple of 0.001 cycles a second. */
const rate = (v: number): number => Math.round(v * 1000) / 1000;

/** Alternating warning stripes across a quad (a → b is the long way). */
export function stripes(kit: Kit, a: V, b: V, c: V, d: V, count: number, first: RGB = C.orange, second: RGB = C.shadow): void {
  for (let k = 0; k < count; k++) {
    const t0 = k / count;
    const t1 = (k + 1) / count;
    const p = (u: V, v: V, t: number): V => mad(u, sub(v, u), t);
    kit.lit.quad(p(a, b, t0), p(a, b, t1), p(d, c, t1), p(d, c, t0), k % 2 === 0 ? first : second);
  }
}

/**
 * A little crew robot, about 1.7 m: tracked foot, bell body, a domed head that looks about, one
 * arm that works. `weld` gives it a torch: an arc that flickers, sparks and a halo.
 */
export function robot(kit: Kit, b: Basis, paint: RGB, phase: number, weld = false): void {
  const { lit, mov, field, neon } = kit;
  const s = round(kit, 9, 6);
  lit.rbox(b, -0.5, 0.5, 0, 0.3, -0.55, 0.55, 0.12, C.dark, C.shadow);
  lit.lathe(standAt(b, 0, 0.3, 0), [[0.36, 0], [0.56, 0.22], [0.52, 0.72], [0.34, 0.98], [0.2, 1.02]], s, paint, { foot: 0.7 });
  lit.torus(standAt(b, 0, 0.62, 0), 0.56, 0.06, s, 4, C.white);
  // head: looks left and right
  const neck = at(b, 0, 1.32, 0);
  mov.motion = { kind: 2, pivot: neck, axis: b.y, rate: rate(0.11 + (phase % 0.07)), phase, amp: 0.8 };
  mov.ball(standAt(b, 0, 1.5, 0), 0.36, s, C.white, 0.3, 0.8);
  mov.cyl(at(b, 0.16, 1.74, -0.05), at(b, 0.22, 2.12, -0.1), 0.025, 0.02, 4, C.steel, false);
  mov.motion = null;
  field.motion = { kind: 2, pivot: neck, axis: b.y, rate: rate(0.11 + (phase % 0.07)), phase, amp: 0.8 };
  withFx(field, [0, 0, 0, 0], () => field.quad(at(b, -0.3, 1.36, 0.37), at(b, 0.3, 1.36, 0.37), at(b, 0.3, 1.68, 0.37), at(b, -0.3, 1.68, 0.37), shade(N.cyan, 1.6)));
  field.motion = null;
  // arms: one rests, one works up and down from the shoulder
  lit.capsule(at(b, -0.58, 1.05, 0), at(b, -0.66, 0.5, 0.12), 0.1, 5, C.steel);
  const shoulder = at(b, 0.58, 1.05, 0);
  const hand = at(b, 0.62, 0.95, 0.75);
  mov.motion = { kind: 2, pivot: shoulder, axis: b.x, rate: rate(weld ? 0.25 : 0.4), phase, amp: weld ? 0.12 : 0.5 };
  mov.capsule(shoulder, hand, 0.1, 5, C.steel);
  mov.ball({ o: hand, x: b.x, y: b.y, z: b.z }, 0.14, 5, C.orange, 0.14, 1);
  mov.motion = null;
  withFx(neon, [2, 0.5, phase, 0.3], () => neon.ball(standAt(b, 0.22, 2.16, -0.1), 0.06, 4, N.red));
  if (!weld) return;
  const arc = at(b, 0.62, 0.8, 1.0);
  withFx(neon, [8, 0.6, phase, 0], () => neon.ball({ o: arc, x: b.x, y: b.y, z: b.z }, 0.12, 5, shade(N.white, 2.2)));
  halo(kit, arc, 3.2, [1.6, 2.2, 3.2], { always: true, phase, flicker: 0.6 });
  sparks(kit, arc, b.y, 9, phase);
}

/** Sparks that shoot out of a point and fade: small cards that travel and start again. */
export function sparks(kit: Kit, p: V, up: V, count: number, phase: number): void {
  const { field } = kit;
  const n = kit.quality === 'low' ? Math.ceil(count / 2) : count;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + phase * 7;
    const side = norm(cross(up, [Math.cos(a), 0.3, Math.sin(a)]));
    const dir = norm(mad(mul(side, 0.8), up, 0.25 + 0.5 * ((i * 7) % 5) / 5));
    field.motion = { kind: 4, pivot: p, axis: dir, rate: rate(0.9 + ((i * 13) % 7) * 0.13), phase: phase + i * 0.37, amp: 1.2 + ((i * 5) % 4) * 0.5 };
    const w = mul(norm(cross(dir, up)), 0.07);
    withFx(field, [7, 0, 0, 0], () => field.quad(sub(p, w), add(p, w), add(mad(p, dir, 0.3), w), sub(mad(p, dir, 0.3), w), [3, 2.2, 1]));
  }
  field.motion = null;
}

/** A rotating beacon: a stubby post, a lamp dome and two soft cones of light that sweep round. */
export function beacon(kit: Kit, b: Basis, color: RGB, phase: number, reach = 6): void {
  const { lit, neon, field } = kit;
  lit.lathe(b, [[0.34, 0], [0.38, 0.12], [0.22, 0.3], [0.22, 0.46]], 6, C.dark, { foot: 0.8 });
  const lamp = at(b, 0, 0.62, 0);
  neon.ball({ o: lamp, x: b.x, y: b.y, z: b.z }, 0.26, 6, color, 0.22, 1);
  halo(kit, lamp, 2.2, color);
  field.motion = { kind: 1, pivot: lamp, axis: b.y, rate: 0.4, phase, amp: 0 };
  withFx(field, [3, 0, 0, 0], () => {
    for (const dir of [-1, 1]) {
      const end = mad(lamp, b.x, dir * reach);
      for (const w of [b.y, b.z]) field.quad(mad(lamp, w, -0.15), mad(end, w, -reach * 0.22), mad(end, w, reach * 0.22), mad(lamp, w, 0.15), shade(color, 0.6), [0, 0, 1, 1]);
    }
  });
  field.motion = null;
}

/** A jet of vapour that puffs out now and then and freezes into glitter: two crossed cards. */
export function steamJet(kit: Kit, p: V, dir: V, length: number, width: number, phase: number, every = 0.16): void {
  const { field } = kit;
  const end = mad(p, dir, length);
  const h: V = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const w1 = norm(cross(dir, h));
  const w2 = cross(dir, w1);
  withFx(field, [5, rate(every), phase, 0], () => {
    for (const w of kit.quality === 'low' ? [w1] : [w1, w2]) field.quad(mad(p, w, -width * 0.12), mad(end, w, -width * 0.5), mad(end, w, width * 0.5), mad(p, w, width * 0.12), [0.75, 0.9, 1.1], [0, 0, 1, 1]);
  });
}

/** A fuel ball in its cradle: a ring on four splayed legs, a filler pipe, a painted band and a gauge light. */
export function fuelSphere(kit: Kit, b: Basis, r: number, paint: RGB): void {
  const { lit, neon } = kit;
  const s = round(kit, 14, 8);
  const c = standAt(b, 0, r * 1.25, 0);
  lit.ball(c, r, s, C.white, r, 0.55);
  lit.torus(c, r * 1.02, r * 0.09, s, 4, paint);
  lit.torus(standAt(b, 0, r * 0.75, 0), r * 0.86, r * 0.1, s, 4, C.dark);
  for (let k = 0; k < 4; k++) {
    const a = (k + 0.5) * (TAU / 4);
    lit.cyl(at(b, Math.cos(a) * r * 1.15, 0, Math.sin(a) * r * 1.15), at(b, Math.cos(a) * r * 0.86, r * 0.75, Math.sin(a) * r * 0.86), r * 0.12, r * 0.08, 5, C.steel, false);
    lit.rbox(standAt(b, Math.cos(a) * r * 1.15, 0, Math.sin(a) * r * 1.15), -r * 0.2, r * 0.2, 0, r * 0.12, -r * 0.2, r * 0.2, 0.05, C.dark);
  }
  // the filler pipe: up over the top and down to a valve at the foot
  lit.tube([at(b, 0, r * 2.2, 0), at(b, 0, r * 2.5, 0), at(b, r * 0.7, r * 2.6, 0), at(b, r * 1.35, r * 2.1, 0), at(b, r * 1.45, 0.3, 0)], r * 0.09, 5, paint);
  valveWheel(kit, { o: at(b, r * 1.45, 0.9, 0), x: b.z, y: b.x, z: b.y }, r * 0.22);
  withFx(neon, [2, 0.5, r, 0.5], () => neon.ball(standAt(b, 0, r * 2.28, 0), r * 0.1, 5, N.green));
}

/** A hand wheel on a short stem: rim, hub and three spokes. `b.y` is the stem's direction. */
export function valveWheel(kit: Kit, b: Basis, r: number): void {
  const { lit } = kit;
  lit.cyl(b.o, at(b, 0, r * 0.7, 0), r * 0.16, r * 0.16, 5, C.steel, false);
  lit.torus(standAt(b, 0, r * 0.7, 0), r, r * 0.14, 10, 4, C.orange);
  if (kit.quality === 'low') return;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    lit.beam(at(b, 0, r * 0.7, 0), at(b, Math.cos(a) * r, r * 0.7, Math.sin(a) * r), r * 0.16, C.orange, b.y);
  }
}

/** A round hatch set in a surface: a raised rim, a domed lid, a wheel handle and a ring of light. */
export function hatch(kit: Kit, b: Basis, r: number): void {
  const { lit, neon } = kit;
  const s = round(kit, 12, 8);
  lit.lathe(b, [[r * 1.25, 0], [r * 1.2, 0.18], [r, 0.22], [r * 0.96, 0.3], [r * 0.5, 0.42], [0.02, 0.45]], s, C.steel, { foot: 0.75, tones: [C.dark, C.mid, C.white, C.white, C.white, C.white] });
  valveWheel(kit, standAt(b, 0, 0.42, 0), r * 0.4);
  neon.torus(standAt(b, 0, 0.08, 0), r * 1.32, 0.05, s, 3, N.dim);
}

/** A run of pipe along a path, on brackets, with a flange at every joint. */
export function pipeRun(kit: Kit, path: readonly V[], r: number, paint: RGB, up: V, drop: number): void {
  const { lit } = kit;
  lit.tube(path, r, round(kit, 7, 5), paint);
  for (let i = 0; i < path.length; i++) {
    const p = path[i]!;
    if (drop > 0.05) lit.beam(mad(p, up, -r * 0.6), mad(p, up, -drop), r * 0.9, C.dark);
    if (kit.quality !== 'low' && i > 0 && i < path.length - 1) {
      const t = norm(sub(path[i + 1]!, path[i - 1]!));
      const side = norm(cross(t, up));
      lit.torus({ o: p, x: side, y: t, z: cross(side, t) }, r * 1.25, r * 0.28, 7, 4, C.steel);
    }
  }
}

/** A handrail: posts with two rails, following the path (which lies on the surface). */
export function handrail(kit: Kit, path: readonly V[], up: V, height = 1.1): void {
  const { lit } = kit;
  const top = path.map((p) => mad(p, up, height));
  lit.tube(top, 0.055, 4, C.orange);
  if (kit.quality !== 'low') lit.tube(path.map((p) => mad(p, up, height * 0.55)), 0.04, 4, C.steel);
  for (const p of path) lit.cyl(p, mad(p, up, height), 0.05, 0.05, 4, C.steel, false);
}

/** A greenhouse: a low drum with a lit lip, plants inside and a glass dome that catches the light. */
export function greenhouse(kit: Kit, b: Basis, r: number, rng: Rng): void {
  const { lit, neon, field } = kit;
  const s = round(kit, 16, 10);
  lit.lathe(b, [[r * 1.08, 0], [r * 1.1, 0.5], [r * 1.02, 0.8], [r * 0.96, 0.8], [r * 0.94, 0.45]], s, C.white, { foot: 0.7 });
  lit.disc(at(b, 0, 0.45, 0), b.y, r * 0.95, s, [0.05, 0.12, 0.05]);
  withFx(neon, [6, 3.5, 0.15, 0.55], () => neon.torus(standAt(b, 0, 0.84, 0), r * 0.99, 0.07, s, 3, shade(N.green, 0.8)));
  // plants: round crowns on short trunks, and a few cones
  const plants = round(kit, 7, 4);
  const leaf: RGB[] = [[0.06, 0.42, 0.12], [0.14, 0.55, 0.1], [0.03, 0.3, 0.16], [0.35, 0.6, 0.08]];
  for (let k = 0; k < plants; k++) {
    const a = rng.range(0, TAU);
    const d = rng.range(0, r * 0.62);
    const h = rng.range(0.8, r * 0.62);
    const p = standAt(b, Math.cos(a) * d, 0.45, Math.sin(a) * d);
    lit.cyl(p.o, at(p, 0, h, 0), 0.09, 0.06, 4, [0.25, 0.15, 0.08], false);
    if (k % 3 === 2) lit.lathe(standAt(p, 0, h * 0.4, 0), [[h * 0.45, 0], [h * 0.22, h * 0.5], [0.02, h * 1.1]], 6, rng.pick(leaf), { foot: 0.6 });
    else lit.ball(standAt(p, 0, h, 0), h * 0.5, 6, rng.pick(leaf), h * 0.42, 0.55);
  }
  // the glass: see-through, brighter towards its edge, with a streak that slides over it
  const rings = 5;
  const profile: Array<[number, number]> = [];
  for (let j = 0; j <= rings; j++) profile.push([Math.cos((j / rings) * Math.PI * 0.5) * r * 0.97, 0.8 + Math.sin((j / rings) * Math.PI * 0.5) * r * 0.8]);
  withFx(field, [6, 0, 0, 0], () => field.lathe(b, profile, s, [0.35, 0.75, 0.9], { foot: 1 }));
  if (kit.quality !== 'low') {
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI;
      const arc: V[] = [];
      for (let j = 0; j <= 8; j++) {
        const t = (j / 8) * Math.PI;
        arc.push(at(b, Math.cos(a) * Math.cos(t) * r * 0.98, 0.8 + Math.sin(t) * r * 0.81, Math.sin(a) * Math.cos(t) * r * 0.98));
      }
      lit.tube(arc, 0.06, 4, C.white);
    }
  }
  halo(kit, at(b, 0, r * 0.5, 0), r * 1.6, [0.3, 1.2, 0.5]);
}

/** A radar: a pedestal, and a yoke with a dish and a feed horn that turns round and round. */
export function radar(kit: Kit, b: Basis, size: number, phase: number): void {
  const { lit, mov, neon } = kit;
  const s = round(kit, 12, 8);
  lit.lathe(b, [[size * 0.5, 0], [size * 0.42, size * 0.15], [size * 0.2, size * 0.35], [size * 0.18, size * 0.8]], s, C.steel, { foot: 0.7 });
  const pivot = at(b, 0, size * 0.8, 0);
  mov.motion = { kind: 1, pivot, axis: b.y, rate: 0.12, phase, amp: 0 };
  mov.rbox(standAt(b, 0, size * 0.8, 0), -size * 0.3, size * 0.3, 0, size * 0.28, -size * 0.22, size * 0.22, size * 0.06, C.mid, C.white);
  const aim = norm(mad(b.z, b.y, 0.45));
  const side = b.x;
  const dish: Basis = { o: at(b, 0, size * 1.12, size * 0.1), x: side, y: aim, z: cross(side, aim) };
  mov.lathe(dish, [[size * 0.1, 0], [size * 0.5, size * 0.1], [size * 0.85, size * 0.28], [size, size * 0.46]], s, C.white, { foot: 0.72 });
  mov.cyl(dish.o, at(dish, 0, size * 0.75, 0), size * 0.03, size * 0.03, 4, C.steel, false);
  mov.ball(standAt(dish, 0, size * 0.78, 0), size * 0.09, 5, C.orange);
  mov.motion = null;
  withFx(neon, [2, 0.5, phase, 0.4], () => neon.torus(standAt(b, 0, size * 0.36, 0), size * 0.23, size * 0.04, s, 3, N.orange));
}

/** A cluster of antennas on a rounded plinth: whips with blinking tips and a small dish. */
export function antennaFarm(kit: Kit, b: Basis, rng: Rng): void {
  const { lit, neon } = kit;
  lit.rbox(b, -1.3, 1.3, 0, 0.7, -1.1, 1.1, 0.22, C.mid, C.white);
  const n = round(kit, 5, 3);
  for (let k = 0; k < n; k++) {
    const x = -1 + (k / (n - 1)) * 2;
    const z = rng.range(-0.7, 0.7);
    const h = rng.range(3.5, 8);
    lit.cyl(at(b, x, 0.7, z), at(b, x, 0.7 + h, z), 0.07, 0.03, 4, C.steel, false);
    lit.ball(standAt(b, x, 0.7 + h * 0.45, z), 0.13, 4, C.orange);
    const tip = at(b, x, 0.75 + h, z);
    withFx(neon, [2, rate(0.4 + k * 0.1), k * 0.23, 0.25], () => neon.ball({ o: tip, x: b.x, y: b.y, z: b.z }, 0.12, 4, k % 2 === 0 ? N.red : N.white));
    if (k === 0) halo(kit, tip, 1.6, N.red, { rate: 0.4, phase: 0 });
  }
  const aim = norm(mad(b.y, b.x, 0.7));
  lit.lathe({ o: at(b, 0.2, 1.5, 0.9), x: b.z, y: aim, z: cross(b.z, aim) }, [[0.1, 0], [0.55, 0.12], [0.9, 0.4]], 8, C.white, { foot: 0.75 });
  lit.cyl(at(b, 0.2, 0.7, 0.9), at(b, 0.2, 1.5, 0.9), 0.09, 0.09, 4, C.steel, false);
}

/** A thruster quad: a rounded block with four nozzles, each puffing vapour in its turn. */
export function thrusterQuad(kit: Kit, b: Basis, phase: number): void {
  const { lit, neon } = kit;
  lit.rbox(b, -0.8, 0.8, 0, 1.1, -0.8, 0.8, 0.25, C.white, C.steel);
  lit.rbox(b, -0.55, 0.55, 1.1, 1.5, -0.55, 0.55, 0.15, C.orange);
  const dirs: V[] = [b.x, mul(b.x, -1), b.z, mul(b.z, -1)];
  dirs.forEach((dir, k) => {
    const p = mad(at(b, 0, 0.75, 0), dir, 0.8);
    const side = norm(cross(dir, b.y));
    lit.lathe({ o: p, x: side, y: dir, z: cross(side, dir) }, [[0.14, 0], [0.2, 0.15], [0.34, 0.5]], 6, C.dark, { foot: 1 });
    neon.disc(mad(p, dir, 0.12), dir, 0.12, 5, shade(N.cyan, 0.8));
    if (kit.quality !== 'low' || k % 2 === 0) steamJet(kit, mad(p, dir, 0.45), norm(mad(dir, b.y, 0.25)), 5.5, 2.4, phase + k * 0.25);
  });
}

/** A robot arm on a turret: it swings to and fro over its work, a claw with a work light at the end. */
export function robotArm(kit: Kit, b: Basis, reach: number, phase: number): void {
  const { lit, mov, field } = kit;
  const s = round(kit, 10, 6);
  lit.lathe(b, [[reach * 0.22, 0], [reach * 0.24, reach * 0.06], [reach * 0.14, reach * 0.14], [reach * 0.14, reach * 0.22]], s, C.orange, { foot: 0.7 });
  const shoulder = at(b, 0, reach * 0.28, 0);
  const motion = { kind: 2 as const, pivot: shoulder, axis: b.y, rate: 0.06, phase, amp: 0.9 };
  mov.motion = motion;
  mov.ball({ o: shoulder, x: b.x, y: b.y, z: b.z }, reach * 0.12, s, C.white, reach * 0.12, 0.8);
  const elbow = at(b, 0, reach * 0.8, reach * 0.35);
  const wrist = at(b, 0, reach * 0.55, reach * 0.95);
  mov.capsule(shoulder, elbow, reach * 0.07, 6, C.white);
  mov.ball({ o: elbow, x: b.x, y: b.y, z: b.z }, reach * 0.095, 6, C.orange);
  mov.capsule(elbow, wrist, reach * 0.055, 6, C.steel);
  for (const side of [-1, 1]) mov.beam(wrist, at(b, side * reach * 0.08, reach * 0.4, reach * 1.04), reach * 0.035, C.dark, b.y);
  mov.motion = null;
  field.motion = motion;
  withFx(field, [0, 0, 0, 0], () => {
    const p = at(b, 0, reach * 0.5, reach * 0.98);
    field.quad(mad(p, b.x, -0.45), mad(p, b.x, 0.45), mad(mad(p, b.x, 0.45), b.z, 0.9), mad(mad(p, b.x, -0.45), b.z, 0.9), shade(N.warm, 1.5));
  });
  field.motion = null;
}

/** A rounded tank standing on a skirt, with a painted band, a ladder of rungs and a cap light. */
export function tank(kit: Kit, b: Basis, r: number, h: number, paint: RGB): void {
  const { lit, neon } = kit;
  const s = round(kit, 12, 8);
  lit.lathe(b, [[r * 0.85, 0], [r * 0.85, 0.3], [r, 0.5], [r, h * 0.8], [r * 0.82, h * 0.93], [r * 0.4, h], [0.02, h * 1.02]], s, C.white, { foot: 0.66, tones: [C.dark, C.dark, C.white, C.white, C.white, C.steel, C.steel] });
  lit.torus(standAt(b, 0, h * 0.55, 0), r * 1.01, r * 0.1, s, 4, paint);
  withFx(neon, [2, 0.25, r * 3, 0.5], () => neon.ball(standAt(b, 0, h * 1.03, 0), 0.14, 4, N.orange));
}

/** A habitat drum: a fat rounded can with bands of lit windows, a hatch on top and a skirt of light. */
export function habitatDrum(kit: Kit, b: Basis, r: number, h: number, seed: number): void {
  const { lit, neon } = kit;
  const s = round(kit, 16, 10);
  lit.lathe(b, [[r * 0.9, 0], [r, h * 0.08], [r, h * 0.9], [r * 0.86, h * 0.98], [r * 0.5, h * 1.04], [0.02, h * 1.06]], s, C.white, { foot: 0.68, tones: [C.mid, C.white, C.white, C.steel, C.steel, C.mid] });
  // window bands: one pane per facet, just proud of the wall
  const bands = h > 8 ? 2 : 1;
  for (let k = 0; k < s; k++) {
    const a0 = (k / s) * TAU;
    const a1 = ((k + 1) / s) * TAU;
    const rr = r * 1.012;
    for (let j = 0; j < bands; j++) {
      const y0 = h * (0.28 + j * 0.36);
      const y1 = y0 + Math.min(2.2, h * 0.2);
      windows(kit, at(b, Math.cos(a0) * rr, y0, Math.sin(a0) * rr), at(b, Math.cos(a1) * rr, y0, Math.sin(a1) * rr), at(b, Math.cos(a1) * rr, y1, Math.sin(a1) * rr), at(b, Math.cos(a0) * rr, y1, Math.sin(a0) * rr), N.warm, 1.5, y1 - y0, seed + j);
    }
  }
  lit.torus(standAt(b, 0, h * 0.2, 0), r * 1.01, 0.16, s, 4, C.orange);
  neon.torus(standAt(b, 0, h * 0.91, 0), r * 1.01, 0.07, s, 3, N.cyan);
}

/** A conveyor: a belt on rollers between two hoods, crates riding along it and starting again. */
export function conveyor(kit: Kit, a: V, b: V, up: V, rng: Rng): void {
  const { lit, mov, neon } = kit;
  const l = len(sub(b, a));
  const z = norm(sub(b, a));
  const x = norm(cross(up, z));
  const f: Basis = { o: a, x, y: up, z };
  lit.rbox(f, -0.9, 0.9, 0.5, 0.8, 0, l, 0.12, C.dark, C.shadow);
  for (let k = 0; k <= Math.round(l / 3.5); k++) {
    const zz = (k / Math.round(l / 3.5)) * l;
    for (const side of [-1, 1]) lit.cyl(at(f, side * 0.75, 0, zz), at(f, side * 0.75, 0.5, zz), 0.1, 0.1, 4, C.steel, false);
  }
  for (const zz of [-0.2, l - 1.8]) lit.rbox(f, -1.25, 1.25, 0, 2.2, zz, zz + 2, 0.3, C.white, C.orange);
  // the belt's running lights, and the crates
  withFx(neon, [6, 2.5, 0.4, 0.2], () => {
    for (const side of [-1, 1]) neon.quad(at(f, side * 0.92, 0.6, 1.8), at(f, side * 0.92, 0.6, l - 1.8), at(f, side * 0.92, 0.72, l - 1.8), at(f, side * 0.92, 0.72, 1.8), N.green, [0, 0, l - 3.6, 1]);
  });
  const crates = Math.max(2, Math.round((l - 4) / (kit.quality === 'low' ? 5 : 3)));
  const paints = [C.orange, C.teal, C.white, C.mid];
  for (let k = 0; k < crates; k++) {
    mov.motion = { kind: 4, pivot: a, axis: z, rate: 0.1, phase: k / crates, amp: l - 3.2 };
    const w = rng.range(0.4, 0.6);
    mov.rbox(standAt(f, 0, 0.8, 1.0), -w, w, 0, rng.range(0.6, 1), -0.55, 0.55, 0.1, rng.pick(paints));
  }
  mov.motion = null;
}
