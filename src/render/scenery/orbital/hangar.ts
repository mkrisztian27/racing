/** The hangar bay at the start line, the start gantry, the airlock bulkhead and the parked shuttles. */
import { at, cross, moved, mul, shade, type Basis, type RGB, type V } from './geo';
import { C, N, basisOf, clearance, deckBasis, glyphs, halo, screen, standAt, windows, withFx, DECK_DROP, type Kit, type Place } from './kit';
import { beacon, hatch, pipeRun, robot, stripes as warningStripes } from './parts';
import type { Deck } from './deck';
import type { GateRuntime } from '@/core/track';

/** Every corner of a box must keep this far from the roads, or the box is left out. */
function boxIfClear(kit: Kit, b: Basis, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB, margin: number, top?: RGB): boolean {
  for (const x of [x0, (x0 + x1) / 2, x1]) for (const z of [z0, (z0 + z1) / 2, z1]) if (clearance(kit, at(b, x, Math.max(y0, 0.5), z), 30, 6) < margin) return false;
  kit.lit.box(b, x0, x1, y0, y1, z0, z1, color, top);
  return true;
}

/** A small parked shuttle standing on its legs on the deck; the basis' z axis is its nose. About 10 m long. */
export function shuttle(kit: Kit, b: Basis, stripe: RGB): void {
  const { lit, neon } = kit;
  const low = kit.quality === 'low';
  const s = low ? 8 : 12;
  lit.capsule(at(b, 0, 2.1, -3.4), at(b, 0, 2.1, 3.2), 1.6, s, C.white, b.y);
  // a painted hoop, the canopy, the tail fin
  lit.torus({ o: at(b, 0, 2.1, 0.4), x: b.x, y: b.z, z: b.y }, 1.62, 0.16, s, 4, stripe);
  neon.ball(standAt(b, 0, 2.75, 2.9), 1.05, s, shade(N.cyan, 0.7), 0.8, 0.6);
  lit.quad(at(b, 0, 3.5, -1.6), at(b, 0, 5.6, -4.2), at(b, 0, 5.6, -5.0), at(b, 0, 3.3, -4.4), stripe);
  for (const side of [-1, 1]) {
    // a swept wing with a lit tip, and an engine pod under its root
    lit.quad(at(b, side * 1.4, 1.9, 0.6), at(b, side * 5.4, 1.6, -2.6), at(b, side * 5.4, 1.6, -4.4), at(b, side * 1.4, 1.9, -4.2), C.steel);
    lit.quad(at(b, side * 1.4, 1.7, 0.6), at(b, side * 1.4, 1.7, -4.2), at(b, side * 5.4, 1.5, -4.4), at(b, side * 5.4, 1.5, -2.6), C.mid);
    withFx(neon, [2, 0.5, side * 0.25, 0.3], () => neon.ball(standAt(b, side * 5.45, 1.58, -3.5), 0.16, 4, side < 0 ? N.red : N.green));
    const pod: Basis = { o: at(b, side * 2.5, 1.5, -5.4), x: b.x, y: b.z, z: b.y };
    lit.lathe(pod, [[0.55, 0], [0.8, 0.6], [0.8, 2.6], [0.45, 3.4]], low ? 6 : 8, C.dark, { foot: 1 });
    neon.disc(at(b, side * 2.5, 1.5, -5.42), mul(b.z, -1), 0.5, 6, N.orange);
  }
  for (const [x, z] of [[-1.3, 2.2], [1.3, 2.2], [0, -3.2]] as const) {
    lit.cyl(at(b, x, 0, z), at(b, x * 0.8, 1.0, z), 0.12, 0.16, 4, C.dark, false);
    lit.rbox(standAt(b, x, 0, z), -0.32, 0.32, 0, 0.14, -0.32, 0.32, 0.06, C.steel);
  }
  // pad markings on the deck under the ship
  const y = 0.07;
  for (const [x0, x1, z0, z1] of [[-6, 6, -6.6, -6.2], [-6, 6, 6.2, 6.6], [-6, -5.6, -6.6, 6.6], [5.6, 6, -6.6, 6.6]] as const) {
    neon.quad(at(b, x0, y, z0), at(b, x1, y, z0), at(b, x1, y, z1), at(b, x0, y, z1), N.dim);
  }
}

export interface HangarParams {
  length: number;
  width: number;
  height: number;
  /** Distance ahead of the place at which the airlock bulkhead closes the bay (default: the far end). */
  endAt?: number;
}

/**
 * The hangar: ribs carrying a roof that is open along the middle, walls with a window band, a big
 * door open to space on the left and shuttles parked along both walls. Anything that would come
 * near a road (the lap enters the bay through its back corner) is simply left out.
 */
export function hangarBay(kit: Kit, place: Place, params: HangarParams, deck: Deck): void {
  const { lit, mov, neon, chase, field, rng: base } = kit;
  const rng = base.fork();
  const b = deckBasis(kit, place);
  const W = params.width / 2;
  const low = kit.quality === 'low';
  const H = params.height + DECK_DROP;
  const z0 = -params.length / 2;
  const z1 = Math.min(params.length / 2, params.endAt ?? params.length / 2);
  deck.addRect(b, -W, W, z0, z1);
  kit.reserved.push({ c: at(b, 0, 0, (z0 + z1) / 2), r: Math.hypot(W, (z1 - z0) / 2) + 4 });

  const bays = Math.max(3, Math.round((z1 - z0) / 15));
  const bay = (z1 - z0) / bays;
  const door0 = Math.floor(bays * 0.3);
  const door1 = door0 + Math.max(2, Math.round(bays * 0.34));
  for (let i = 0; i <= bays; i++) {
    const z = z0 + i * bay;
    // rib: two columns, angled braces and the roof beam
    for (const side of [-1, 1]) {
      const x = side * W;
      if (boxIfClear(kit, b, x - 0.9, x + 0.9, 0, H, z - 0.8, z + 0.8, C.steel, 3)) {
        lit.beam(at(b, x - side * 0.6, H - 5.5, z), at(b, x - side * 6, H - 0.4, z), 0.8, C.mid, b.z);
        neon.quad(at(b, x - side * 0.93, 1.2, z - 0.25), at(b, x - side * 0.93, 1.2, z + 0.25), at(b, x - side * 0.93, H - 6, z + 0.25), at(b, x - side * 0.93, H - 6, z - 0.25), side < 0 ? N.cyan : N.orange);
      }
    }
    lit.box(b, -W, W, H - 0.2, H + 1.0, z - 0.6, z + 0.6, C.white);
    neon.quad(at(b, -W + 6, H - 0.24, z - 0.18), at(b, W - 6, H - 0.24, z - 0.18), at(b, W - 6, H - 0.24, z + 0.18), at(b, -W + 6, H - 0.24, z + 0.18), N.white);
    if (i === bays) break;

    const za = z + 0.8;
    const zb = z + bay - 0.8;
    const isDoor = i >= door0 && i < door1;
    for (const side of [-1, 1]) {
      const x = side * W;
      if (side < 0 && isDoor) continue;
      // wall: a solid lower band, a window strip open to space, and a white upper band
      const lowOk = boxIfClear(kit, b, x - 0.35, x + 0.35, 0, 6.2, za, zb, i % 2 === 0 ? C.mid : C.dark, 4, C.steel);
      if (lowOk) {
        boxIfClear(kit, b, x - 0.35, x + 0.35, 10.4, H, za, zb, C.white, 4);
        lit.box(b, x - 0.2, x + 0.2, 6.2, 10.4, (za + zb) / 2 - 0.25, (za + zb) / 2 + 0.25, C.steel);
        const xi = x - side * 0.38;
        neon.quad(at(b, xi, 5.2, za + 0.6), at(b, xi, 5.2, zb - 0.6), at(b, xi, 5.55, zb - 0.6), at(b, xi, 5.55, za + 0.6), side < 0 ? N.cyan : N.orange);
        // bay number in made-up glyphs
        if (i % 2 === 1) glyphs(neon, { o: at(b, xi, 12.6, (za + zb) / 2), x: side < 0 ? b.z : [-b.z[0], -b.z[1], -b.z[2]], y: b.y, z: b.x }, 3, 1.8, N.dim, rng);
      }
      // roof: plated along the sides, open in the middle so the stars and the ring show
      const r0 = side * 9.5;
      lit.box(b, Math.min(x, r0), Math.max(x, r0), H - 0.1, H + 0.3, z + 0.6, z + bay - 0.6, C.dark, C.steel);
      const lamps = 5;
      for (let k = 0; k < lamps; k++) {
        const zl = z + 0.8 + (k / lamps) * (bay - 1.6);
        const u = (zl - z0) / 42;
        chase.quad(at(b, r0 + side * 0.25, H - 0.14, zl), at(b, r0 + side * 1.05, H - 0.14, zl), at(b, r0 + side * 1.05, H - 0.14, zl + 1.1), at(b, r0 + side * 0.25, H - 0.14, zl + 1.1), N.white, [-u, 0, -u, 1]);
      }
    }
  }

  // the big door: a heavy frame with warning stripes and a shimmering field across the opening
  const dz0 = z0 + door0 * bay;
  const dz1 = z0 + door1 * bay;
  lit.box(b, -W - 0.8, -W + 0.8, H - 3.2, H, dz0, dz1, C.white);
  const stripes = Math.round((dz1 - dz0) / 3);
  for (let k = 0; k < stripes; k += 2) {
    const zs = dz0 + (k / stripes) * (dz1 - dz0);
    neon.quad(at(b, -W + 0.84, H - 3.1, zs), at(b, -W + 0.84, H - 3.1, zs + (dz1 - dz0) / stripes), at(b, -W + 0.84, H - 2.2, zs + (dz1 - dz0) / stripes), at(b, -W + 0.84, H - 2.2, zs), N.orange);
  }
  withFx(field, [1, 1.5, 0.25, 0], () => field.quad(at(b, -W, 0.1, dz0 + 0.9), at(b, -W, 0.1, dz1 - 0.9), at(b, -W, H - 3.2, dz1 - 0.9), at(b, -W, H - 3.2, dz0 + 0.9), shade(N.cyan, 0.5)), true);
  neon.quad(at(b, -W, 0.08, dz0 + 0.9), at(b, -W, 0.08, dz1 - 0.9), at(b, -W + 0.6, 0.08, dz1 - 0.9), at(b, -W + 0.6, 0.08, dz0 + 0.9), N.cyan);

  // back wall, wherever the road does not come in
  for (let x = -W; x < W - 0.1; x += W / 2) {
    if (boxIfClear(kit, b, x + 0.2, x + W / 2 - 0.2, 0, 6.2, z0 - 0.35, z0 + 0.35, C.dark, 5, C.steel)) lit.box(b, x + 0.2, x + W / 2 - 0.2, 10.4, H, z0 - 0.35, z0 + 0.35, C.white);
  }

  // shuttles along both walls, nose to the road
  const stripesPaint = [C.orange, C.teal, C.mid];
  let crews = 0;
  for (let i = 0; i < bays; i++) {
    const z = z0 + (i + 0.5) * bay;
    for (const side of [-1, 1]) {
      if (!rng.chance(side < 0 && i >= door0 && i < door1 ? 0.35 : 0.5 + 0.3 * kit.density)) continue;
      const x = side * (W - 7.5);
      if (clearance(kit, at(b, x - side * 6.5, 1, z), 8, 4) < 2.2 || clearance(kit, at(b, x, 1, z - 6), 8, 4) < 2.2 || clearance(kit, at(b, x, 1, z + 6), 8, 4) < 2.2) continue;
      const turn = rng.range(-0.25, 0.25);
      const nose: V = [-side * Math.cos(turn), 0, Math.sin(turn)];
      const zAxis: V = [b.x[0] * nose[0] + b.z[0] * nose[2], b.x[1] * nose[0] + b.z[1] * nose[2], b.x[2] * nose[0] + b.z[2] * nose[2]];
      const xAxis: V = [zAxis[1] * b.y[2] - zAxis[2] * b.y[1], zAxis[2] * b.y[0] - zAxis[0] * b.y[2], zAxis[0] * b.y[1] - zAxis[1] * b.y[0]];
      const ship: Basis = { o: at(b, x, 0, z), x: xAxis, y: b.y, z: zAxis };
      shuttle(kit, ship, rng.pick(stripesPaint));
      // the ground crew: little robots at work round the ship, one of them welding; crates and a hose
      crews++;
      if (low && crews % 2 === 0) continue;
      robot(kit, { o: at(ship, 2.6, 0, 4.6), x: mul(ship.x, -1), y: ship.y, z: mul(ship.z, -1) }, C.orange, crews * 0.23, crews % 3 === 0);
      if (!low) {
        robot(kit, { o: at(ship, -3.2, 0, -0.4), x: ship.z, y: ship.y, z: ship.x }, C.teal, crews * 0.41 + 0.2);
        lit.rbox(standAt(ship, -3.6, 0, 3.6), -0.6, 0.6, 0, 0.9, -0.6, 0.6, 0.14, C.orange);
        lit.rbox(standAt(ship, -4.5, 0, 2.5), -0.5, 0.5, 0, 0.7, -0.5, 0.5, 0.12, C.teal);
        lit.tube([at(ship, side * 0 + 4.4, 0.12, -1.5), at(ship, 3, 0.12, -0.6), at(ship, 2.2, 0.5, -1), at(ship, 1.6, 1.5, -1.2)], 0.09, 4, C.shadow);
      }
    }
  }

  // an overhead crane: a bridge that travels the length of the bay under the roof, a load on its hook
  const reach = Math.min(20, (z1 - z0) * 0.18);
  const zc = z0 + (z1 - z0) * 0.62;
  mov.motion = { kind: 3, pivot: at(b, 0, 0, zc), axis: b.z, rate: 0.02, phase: 0.1, amp: reach };
  mov.rbox(standAt(b, 0, H - 2.4, zc), -W + 1.2, W - 1.2, 0, 1.1, -0.7, 0.7, 0.25, C.orange, C.steel);
  for (const side of [-1, 1]) mov.rbox(standAt(b, side * (W - 1.6), H - 1.3, zc), -0.7, 0.7, 0, 1.0, -1.3, 1.3, 0.2, C.dark);
  const hookX = -W + 9;
  mov.rbox(standAt(b, hookX, H - 3.2, zc), -1.1, 1.1, 0, 0.8, -1, 1, 0.2, C.dark, C.mid);
  mov.cyl(at(b, hookX, H - 3.2, zc), at(b, hookX, H - 6.4, zc), 0.07, 0.07, 4, C.steel, false);
  mov.rbox(standAt(b, hookX, H - 8.4, zc), -1.2, 1.2, 0, 2, -1.6, 1.6, 0.25, C.teal, C.mid);
  mov.motion = null;
  field.motion = { kind: 3, pivot: at(b, 0, 0, zc), axis: b.z, rate: 0.02, phase: 0.1, amp: reach };
  withFx(field, [0, 0.5, 0, 0], () => {
    for (const side of [-1, 1]) field.quad(at(b, side * (W - 2.8), H - 2.45, zc - 0.6), at(b, side * (W - 1.6), H - 2.45, zc - 0.6), at(b, side * (W - 1.6), H - 2.45, zc + 0.6), at(b, side * (W - 2.8), H - 2.45, zc + 0.6), shade(N.orange, 2));
  });
  field.motion = null;

  // the control booth: a cabin on legs against the right-hand wall, its window looking down on the
  // grid, a wall of screens under it
  const zb = Math.max(z0 + 12, Math.min(z1 - 12, -34));
  const booth = standAt(b, W - 3.4, 0, zb);
  if (clearance(kit, at(booth, -3.5, 2, 0), 30, 6) > 3) {
    for (const z of [-3.6, 3.6]) lit.rbox(standAt(booth, 0.6, 0, z), -0.5, 0.5, 0, 5.6, -0.5, 0.5, 0.15, C.mid);
    lit.rbox(standAt(booth, 0, 5.6, 0), -2.6, 2.4, 0, 4.2, -5, 5, 0.7, C.white, C.orange);
    windows(kit, at(booth, -2.64, 7.1, -4.2), at(booth, -2.64, 7.1, 4.2), at(booth, -2.64, 9.0, 4.2), at(booth, -2.64, 9.0, -4.2), shade(N.cyan, 0.8), 2.1, 1.9, 3.3);
    const feed = shade(N.cyan, 0.75);
    screen(kit, at(booth, -2.66, 5.75, -4.4), at(booth, -2.66, 5.75, -0.3), at(booth, -2.66, 6.85, -0.3), at(booth, -2.66, 6.85, -4.4), feed, 26, 5, 1);
    screen(kit, at(booth, -2.66, 5.75, 0.3), at(booth, -2.66, 5.75, 4.4), at(booth, -2.66, 6.85, 4.4), at(booth, -2.66, 6.85, 0.3), shade(N.orange, 0.75), 22, 4, 2);
    beacon(kit, standAt(booth, -1, 9.8, -3.8), N.orange, 0.2, 4.5);
    lit.cyl(at(booth, 1, 9.8, 3.6), at(booth, 1, 13, 3.6), 0.07, 0.04, 4, C.steel, false);
    withFx(neon, [2, 0.5, 0.4, 0.3], () => neon.ball(standAt(booth, 1, 13.1, 3.6), 0.14, 4, N.red));
  }
  // screens along the pit wall, scrolling data; pipes along the foot of the other wall; floor arrows
  for (let i = 0; i < bays; i++) {
    const za = z0 + i * bay + 2.4;
    const zbay = z0 + (i + 1) * bay - 2.4;
    const xr = W - 0.42;
    if (i % 2 === 0 && clearance(kit, at(b, xr - 3, 2, (za + zbay) / 2), 30, 6) > 4 && Math.abs((za + zbay) / 2 - zb) > bay * 0.7) {
      lit.rbox(standAt(b, xr - 0.1, 2.0, (za + zbay) / 2), -0.2, 0.2, 0, 3.4, -(zbay - za) / 2 - 0.3, (zbay - za) / 2 + 0.3, 0.12, C.shadow);
      screen(kit, at(b, xr - 0.32, 2.3, zbay), at(b, xr - 0.32, 2.3, za), at(b, xr - 0.32, 5.1, za), at(b, xr - 0.32, 5.1, zbay), i % 4 === 0 ? shade(N.cyan, 0.7) : shade(N.green, 0.55), 30, 9, i + 4);
    }
    const isDoor = i >= door0 && i < door1;
    const xl = -W + 0.9;
    if (!isDoor && clearance(kit, at(b, xl + 2, 1, (za + zbay) / 2), 30, 6) > 4) {
      pipeRun(kit, [at(b, xl, 1.1, za - 1.2), at(b, xl, 1.1, (za + zbay) / 2), at(b, xl, 1.1, zbay + 1.2)], 0.22, i % 2 === 0 ? C.orange : C.white, b.y, 1.1);
      if (!low) pipeRun(kit, [at(b, xl + 0.1, 1.75, za - 1.2), at(b, xl + 0.1, 1.75, zbay + 1.2)], 0.14, C.teal, b.y, 0);
      if (!low && i % 3 === 1) hatch(kit, { o: at(b, xl - 0.5, 3.4, (za + zbay) / 2), x: b.z, y: b.x, z: cross(b.z, b.x) }, 0.9);
    }
    // arrows of light hovering over the pit lanes, running the way the race runs
    for (const side of [-1, 1]) {
      const x = side * (W - 15.5);
      if (low && i % 2 === 1) continue;
      if (clearance(kit, at(b, x, 1, (za + zbay) / 2), 30, 6) < 2.5) continue;
      withFx(field, [2, 1, 6, 0], () => field.quad(at(b, x - 1.1, 0.14, za), at(b, x + 1.1, 0.14, za), at(b, x + 1.1, 0.14, zbay), at(b, x - 1.1, 0.14, zbay), shade(side < 0 ? N.cyan : N.orange, 0.5)));
    }
  }
  warningStripes(kit, at(b, -W + 0.9, 0.05, dz0 + 0.9), at(b, -W + 0.9, 0.05, dz1 - 0.9), at(b, -W + 2.1, 0.05, dz1 - 0.9), at(b, -W + 2.1, 0.05, dz0 + 0.9), Math.round((dz1 - dz0) / 1.6));
  halo(kit, at(b, -W, H * 0.45, (dz0 + dz1) / 2), 16, shade(N.cyan, 0.5));
}

/** The gantry over the start line: two legs, a beam with a row of lamps and a sign in made-up glyphs. */
export function startGantry(kit: Kit, place: Place, halfWidth: number): void {
  const { lit, neon, chase, rng: base } = kit;
  const rng = base.fork();
  const b = deckBasis(kit, place);
  const x = halfWidth + 2.4;
  const top = 9.2 + DECK_DROP;
  for (const side of [-1, 1]) {
    lit.box(b, side * x - 0.7, side * x + 0.7, 0, top + 1.4, -0.7, 0.7, C.white);
    lit.box(b, side * x - 1.1, side * x + 1.1, 0, 1.6, -1.1, 1.1, C.orange);
    neon.quad(at(b, side * (x - 0.73), 2, -0.2), at(b, side * (x - 0.73), 2, 0.2), at(b, side * (x - 0.73), top, 0.2), at(b, side * (x - 0.73), top, -0.2), side < 0 ? N.cyan : N.orange);
  }
  lit.box(b, -x, x, top, top + 1.4, -0.8, 0.8, C.steel);
  lit.box(b, -6.5, 6.5, top + 1.4, top + 4.4, -0.3, 0.3, C.shadow);
  for (const face of [-1, 1]) {
    const sign: Basis = { o: at(b, 0, top + 2.9, face * 0.34), x: face < 0 ? b.x : [-b.x[0], -b.x[1], -b.x[2]], y: b.y, z: b.z };
    glyphs(neon, sign, 6, 2.1, face < 0 ? N.cyan : N.orange, rng);
    neon.quad(at(b, -6.5, top + 1.45, face * 0.32), at(b, 6.5, top + 1.45, face * 0.32), at(b, 6.5, top + 1.7, face * 0.32), at(b, -6.5, top + 1.7, face * 0.32), N.white);
  }
  const lamps = 10;
  for (let k = 0; k < lamps; k++) {
    const xl = -x + 1.5 + (k / (lamps - 1)) * (2 * x - 3) - 0.5;
    const u = Math.abs(k - (lamps - 1) / 2) / lamps;
    chase.quad(at(b, xl, top - 0.05, -0.5), at(b, xl + 1, top - 0.05, -0.5), at(b, xl + 1, top - 0.05, 0.5), at(b, xl, top - 0.05, 0.5), N.warm, [u, 0, u, 1]);
  }
}

/**
 * The airlock: a bulkhead across the bay with a heavy casing round the road tunnel. The track mesh
 * draws the tunnel's two portals (pylons, lintel and neon outline, 0.7 m beside the road edge and
 * 1.2 m deep at each mouth) and the gate's own posts and doors, so this stays off their faces: the
 * casing stops short of the portals, and rounded buttresses with gauges, pipes, warning stripes and
 * turning beacons stand beside them. `span` is how far the bulkhead reaches either side.
 */
export function airlockFrame(kit: Kit, place: Place, halfWidth: number, span: number, height: number, gate: GateRuntime | undefined): void {
  const { lit, neon, field } = kit;
  const b = basisOf(place);
  const low = kit.quality === 'low';
  const inner = halfWidth + 1.5;
  const outer = halfWidth + 4.4;
  const HALF = 8.5;
  const base = -DECK_DROP;
  for (const side of [-1, 1]) {
    const sx = (x: number): number => side * x;
    const box = (x0: number, x1: number): [number, number] => (side < 0 ? [-x1, -x0] : [x0, x1]);
    const [c0, c1] = box(inner, outer);
    lit.rbox(b, c0, c1, base, 8.8, -HALF, HALF, 0.7, C.white, C.steel);
    if (span > outer + 1) lit.box(b, side < 0 ? -span : outer, side < 0 ? -outer : span, base, height, -1.2, 1.2, C.mid);
    for (const end of [-1, 1]) {
      // a buttress beside each portal: rounded, heavy, a foot wider than the casing
      const z0 = end < 0 ? -HALF - 2.6 : HALF + 0.2;
      const z1 = end < 0 ? -HALF - 0.2 : HALF + 2.6;
      const [b0, b1] = box(inner + 0.1, outer + 0.7);
      lit.rbox(b, b0, b1, base, 9.5, z0, z1, 0.9, C.mid, C.white);
      const zf = end < 0 ? z0 - 0.03 : z1 + 0.03;
      const out: V = mul(b.z, end);
      warningStripes(kit, at(b, sx(inner + 0.5), 0.2, zf), at(b, sx(inner + 0.5), 5.4, zf), at(b, sx(inner + 1.4), 5.4, zf), at(b, sx(inner + 1.4), 0.2, zf), 7);
      // pressure gauges: a white dial in a dark rim with a lit needle and a ring that pulses
      for (const [gx, gy, gr] of [[inner + 2.7, 3.3, 0.62], [inner + 2.7, 5.0, 0.42]] as const) {
        const dial: Basis = { o: at(b, sx(gx), gy, zf), x: b.x, y: out, z: cross(b.x, out) };
        lit.lathe(dial, [[gr * 1.25, 0], [gr * 1.25, 0.12], [gr, 0.16], [0.02, 0.14]], low ? 8 : 12, C.white, { foot: 1, tones: [C.dark, C.dark, C.white, C.white] });
        withFx(neon, [6, 1, 0.25, 0.5], () => neon.torus(standAt(dial, 0, 0.12, 0), gr * 1.12, 0.05, low ? 8 : 12, 3, gy > 4 ? N.green : N.orange));
        neon.quad(at(dial, -0.04, 0.19, 0), at(dial, 0.04, 0.19, 0), at(dial, gr * 0.5, 0.19, gr * 0.62), at(dial, gr * 0.42, 0.19, gr * 0.68), N.red);
      }
      if (!low) {
        pipeRun(kit, [at(b, sx(outer + 1.0), base + 0.3, (z0 + z1) / 2), at(b, sx(outer + 1.0), 8.6, (z0 + z1) / 2), at(b, sx(outer + 0.2), 9.9, (z0 + z1) / 2), at(b, sx(inner + 1.2), 9.9, (z0 + z1) / 2)], 0.2, C.orange, b.y, 0);
        hatch(kit, { o: at(b, sx(outer + 0.72), 2.6, (z0 + z1) / 2), x: b.z, y: mul(b.x, side), z: cross(b.z, mul(b.x, side)) }, 0.7);
      }
      beacon(kit, standAt(b, sx(inner + 1.6), 9.5, (z0 + z1) / 2), end < 0 ? N.orange : N.red, side * 0.25 + end * 0.1, 4.5);
    }
  }
  lit.rbox(b, -outer, outer, 7.1, 8.8, -HALF, HALF, 0.5, C.white, C.steel);
  lit.box(b, -outer - 0.6, outer + 0.6, 8.8, 9.5, -HALF - 0.5, HALF + 0.5, C.steel);
  if (height > 10) lit.box(b, -outer, outer, 9.5, height, -1.2, 1.2, C.mid);
  // the pressure curtain across the outer mouth: hexagon cells, a ripple running over them, a flash now and then
  const zq = HALF + 1.9;
  withFx(field, [1, 1.1, 0.5, 0.3], () => field.quad(at(b, -halfWidth - 0.4, 0.05, zq), at(b, halfWidth + 0.4, 0.05, zq), at(b, halfWidth + 0.4, 6.4, zq), at(b, -halfWidth - 0.4, 6.4, zq), shade(N.cyan, 0.32)), true);
  if (gate) {
    for (const side of [-1, 1] as const) {
      // the lamp over the left lane is "open" while the gate blocks the right half, and vice versa
      kit.signals.push({ gates: [gate], blockedSide: side < 0 ? 1 : -1, basis: moved(b, side * halfWidth * 0.5, 8.6, -HALF - 2.7), size: [halfWidth * 0.62, 0.8, 0.3] });
    }
  }
}
