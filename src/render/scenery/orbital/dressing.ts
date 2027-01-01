/** The general dressing: roadside fittings on the decks, the station core in the middle of the lap, and the big outlying structures. */
import { Rng } from '@/core/rng';
import { makeFrame } from '@/core/track';
import { scatterAlongRoad } from '../common/placement';
import { add, at, cross, dot, mad, moved, mul, norm, shade, sub, vec, type Basis, type V } from './geo';
import { C, N, clearance, deckBasis, deckHeight, glyphs, halo, isReserved, onDeck, placeAt, ribbonPoint, standAt, tagS, windows, withFx, DECK_DROP, type Kit } from './kit';
import { antennaFarm, beacon, fuelSphere, greenhouse, handrail, hatch, pipeRun, radar, robot, robotArm, tank, thrusterQuad, valveWheel } from './parts';
import { containerStack, stackFits } from './cargo';
import type { Deck } from './deck';
import { shuttle } from './hangar';
import { radiatorBank, solarPanel } from './hull';

/** How far each roadside fitting reaches from the spot it stands on, metres. */
const FOOTPRINT: Record<string, number> = { vent: 1.9, crates: 2.4, pipes: 2.2, tanks: 4.6, dish: 2.6, fins: 3, mast: 1.8, stack: 4.5, dome: 4.4, arm: 3.8, hatch: 2.4, sphere: 3.4, quad: 1.6 };

/** Small fittings on the deck beside the road. Inside a bend, and close to the road, only low ones. */
export function roadsideScatter(kit: Kit, deck: Deck, cargo: [number, number] | null): void {
  const { lit, neon, track, rng: base } = kit;
  const rng = base.fork();
  const spots = scatterAlongRoad(track, rng, { spacing: 15 / (0.45 + 0.55 * kit.density), minOffset: 3.4, maxOffset: 19, margin: 3.2 });
  for (const spot of spots) {
    const road = vec(spot.pos);
    const o = onDeck(kit, road);
    if (deckHeight(kit, road) > 3 || !deck.has(o) || isReserved(kit, o)) continue;
    const rb = track.ribbons[spot.ribbon]!;
    const curve = rb.curvature[Math.min(rb.n - 1, Math.round(spot.s / rb.step) % rb.n)]!;
    const low = curve * spot.side > 0.005 || spot.offset < 5.5;
    const up = kit.deckN;
    const f = vec(spot.fwd);
    const z = norm(mad(f, up, -dot(f, up)));
    const b: Basis = { o, x: norm(cross(z, up)), y: up, z };
    const inCargo = cargo !== null && spot.ribbon === 0 && spot.s > cargo[0] && spot.s < cargo[1];
    let kind = low ? rng.pick(['vent', 'crates', 'pipes', 'hatch', 'quad', 'crates']) : inCargo || spot.ribbon !== 0 ? rng.pick(['stack', 'stack', 'tanks', 'mast', 'arm', 'sphere']) : rng.pick(['tanks', 'dish', 'fins', 'mast', 'dome', 'pipes', 'sphere', 'arm', 'dome', 'dish']);
    // each fitting needs its own footprint clear of every road, not just the spot it stands on
    const room = clearance(kit, mad(o, up, DECK_DROP + 1), 12, 4);
    if (room < FOOTPRINT[kind]! + 1) kind = room > FOOTPRINT.quad! + 1.2 ? 'quad' : 'vent';
    if (room < FOOTPRINT.vent! + 1) continue;
    const phase = rng.next();
    if (kind === 'vent') {
      // a heat vent: a rounded housing, a glowing grille and a wisp of vapour
      lit.rbox(b, -1.3, 1.3, 0, 1.0, -1.3, 1.3, 0.3, C.steel, C.dark);
      withFx(neon, [7, 0, phase, 0], () => neon.quad(at(b, -0.8, 1.02, -0.8), at(b, 0.8, 1.02, -0.8), at(b, 0.8, 1.02, 0.8), at(b, -0.8, 1.02, 0.8), N.orange));
    } else if (kind === 'quad') {
      thrusterQuad(kit, b, phase);
    } else if (kind === 'hatch') {
      hatch(kit, b, 1.1);
      if (kit.quality !== 'low') {
        const ring: V[] = [];
        for (let k = 0; k <= 6; k++) ring.push(at(b, Math.cos((k / 6) * Math.PI) * 1.9, 0, Math.sin((k / 6) * Math.PI) * 1.9 * -spot.side));
        handrail(kit, ring, up);
      }
    } else if (kind === 'crates') {
      const n = 2 + rng.int(3);
      for (let k = 0; k < n; k++) {
        const x = rng.range(-1.6, 1.6);
        const zc = rng.range(-1.6, 1.6);
        const h = rng.range(0.7, 1.3);
        lit.rbox(b, x - 0.6, x + 0.6, 0, h, zc - 0.6, zc + 0.6, 0.14, rng.pick([C.orange, C.teal, C.white, C.mid]));
      }
      if (kit.quality !== 'low' && room > 3.4) robot(kit, { o: at(b, 0, 0, -2.3 * 0 + 2.2), x: mul(b.x, -1), y: up, z: mul(b.z, -1) }, rng.pick([C.orange, C.teal, C.white]), phase);
    } else if (kind === 'pipes') {
      const l = Math.min(rng.range(4, 7), room * 1.4);
      pipeRun(kit, [at(b, -0.5, 0.8, -l), at(b, -0.5, 0.8, -l * 0.3), at(b, -0.5, 0.8, l * 0.3), at(b, -0.5, 0.8, l)], 0.32, C.white, up, 0.8);
      pipeRun(kit, [at(b, 0.45, 0.6, -l), at(b, 0.45, 0.6, 0), at(b, 0.45, 1.5, 0.8), at(b, 0.45, 1.5, l * 0.6), at(b, 0.45, 0.6, l)], 0.22, C.orange, up, 0.6);
      valveWheel(kit, standAt(b, 0.45, 1.7, l * 0.3), 0.36);
    } else if (kind === 'tanks') {
      const n = 2 + rng.int(2);
      for (let k = 0; k < n; k++) tank(kit, standAt(b, (k - (n - 1) / 2) * 3.1, 0, 0), 1.35, rng.range(3, 5.2), k % 2 === 0 ? C.orange : C.teal);
      pipeRun(kit, [at(b, -(n - 1) * 1.55, 0.5, 1.7), at(b, (n - 1) * 1.55, 0.5, 1.7)], 0.16, C.teal, up, 0.5);
    } else if (kind === 'sphere') {
      fuelSphere(kit, b, rng.range(1.7, 2.3), rng.pick([C.orange, C.teal]));
    } else if (kind === 'dish') {
      radar(kit, b, rng.range(1.5, 2.1), phase);
    } else if (kind === 'dome') {
      greenhouse(kit, b, Math.min(3.6, room - 1.4), rng);
    } else if (kind === 'arm') {
      robotArm(kit, b, 3.1, phase);
    } else if (kind === 'fins') {
      // a radiator: blades that glow dull red from the root, and a hot edge
      for (let k = 0; k < 3; k++) {
        const zc = (k - 1) * 1.6;
        lit.box(b, -1.8, 1.8, 0.4, 4.6, zc - 0.1, zc + 0.1, C.white);
        withFx(neon, [7, 0, phase + k * 0.2, 0], () => {
          neon.quad(at(b, -1.8, 4.62, zc - 0.12), at(b, 1.8, 4.62, zc - 0.12), at(b, 1.8, 4.62, zc + 0.12), at(b, -1.8, 4.62, zc + 0.12), N.orange);
          for (const e of [-0.12, 0.12]) neon.quad(at(b, -1.6, 0.6, zc + e), at(b, 1.6, 0.6, zc + e), at(b, 1.6, 2.6, zc + e), at(b, -1.6, 2.6, zc + e), [0.5, 0.07, 0.03], undefined, [1, 1, 0.12, 0.12]);
        });
      }
      lit.rbox(b, -2, 2, 0, 0.4, -2.2, 2.2, 0.15, C.dark);
    } else if (kind === 'mast') {
      if (rng.chance(0.5)) antennaFarm(kit, b, rng);
      else {
        lit.lathe(b, [[0.6, 0], [0.62, 0.3], [0.2, 0.7], [0.14, 8.4]], 6, C.steel, { foot: 0.7 });
        beacon(kit, standAt(b, 0, 8.4, 0), spot.side < 0 ? N.cyan : N.orange, phase, 5);
      }
    } else if (stackFits(kit, b, 2, 1, 3)) {
      containerStack(kit, b, rng, 2, 1, low ? 1 : 3);
    }
  }
}

/** The point on the deck plane that lies furthest from every road: the middle of the station. */
function stationCentre(kit: Kit): { c: V; room: number } {
  const { track } = kit;
  const start = placeAt(track, 0, track.startS);
  const x = vec(start.right);
  const z = vec(start.fwd);
  const pts: V[] = [];
  for (const rb of track.ribbons) for (let i = 0; i < rb.n; i += 3) pts.push([rb.pos[i * 3]!, rb.pos[i * 3 + 1]!, rb.pos[i * 3 + 2]!]);
  let lo = [Infinity, Infinity];
  let hi = [-Infinity, -Infinity];
  for (const p of pts) {
    const d = sub(p, kit.deckO);
    lo = [Math.min(lo[0]!, dot(d, x)), Math.min(lo[1]!, dot(d, z))];
    hi = [Math.max(hi[0]!, dot(d, x)), Math.max(hi[1]!, dot(d, z))];
  }
  let best: V = kit.deckO;
  let room = 0;
  for (let u = lo[0]!; u <= hi[0]!; u += 8) {
    for (let w = lo[1]!; w <= hi[1]!; w += 8) {
      const c = mad(mad(kit.deckO, x, u), z, w);
      let near = Infinity;
      for (const p of pts) near = Math.min(near, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
      if (near > room) {
        room = near;
        best = c;
      }
    }
  }
  return { c: best, room };
}

/**
 * The station core: stacked drums with window bands and a lattice spire, standing in the middle
 * of the lap far from every road, with arms carrying radiators and transit tubes reaching towards
 * the decks.
 */
export function stationCore(kit: Kit): void {
  const { lit, neon, chase, track, quality } = kit;
  const { c, room } = stationCentre(kit);
  if (room < 55) return;
  const start = placeAt(track, 0, track.startS);
  const b: Basis = { o: c, x: vec(start.right), y: kit.deckN, z: vec(start.fwd) };
  const r1 = Math.min(30, room * 0.36);
  const sides = quality === 'low' ? 10 : 16;
  const tier = (y0: number, y1: number, r: number, tone: V, band: V | null, bandAt = 0.6): void => {
    lit.cyl(at(b, 0, y0, 0), at(b, 0, y1, 0), r, r, sides, tone, true, b.x);
    if (band) neon.cyl(at(b, 0, y0 + (y1 - y0) * bandAt, 0), at(b, 0, y0 + (y1 - y0) * bandAt + 1.4, 0), r + 0.06, r + 0.06, sides, band, false, b.x);
  };
  tier(-10, 9, r1, C.mid, N.dim, 0.75);
  tier(9, 11, r1 + 2.5, C.white, null);
  tier(11, 27, r1 * 0.66, C.white, N.cyan, 0.45);
  tier(27, 29, r1 * 0.66 + 2, C.steel, null);
  tier(29, 46, r1 * 0.36, C.steel, N.orange, 0.5);
  lit.truss(at(b, 0, 46, 0), at(b, 0, 86, 0), 3, 10, C.white, b.x, quality === 'low' ? 2 : 4);
  neon.box(moved(b, 0, 86, 0), -0.9, 0.9, 0, 1.8, -0.9, 0.9, N.red);
  const dishAt = at(b, 2.4, 62, 0);
  lit.cyl(dishAt, mad(dishAt, norm(add(b.x, mul(b.y, 0.6))), 3), 0.6, 6.5, 12, C.white, false);
  for (let k = 0; k < 12; k++) {
    const y = 48 + k * 3;
    const u = -k / 6;
    chase.quad(at(b, -1.7, y, -1.56), at(b, 1.7, y, -1.56), at(b, 1.7, y + 0.8, -1.56), at(b, -1.7, y + 0.8, -1.56), N.white, [u, 0, u, 1]);
    chase.quad(at(b, -1.7, y, 1.56), at(b, 1.7, y, 1.56), at(b, 1.7, y + 0.8, 1.56), at(b, -1.7, y + 0.8, 1.56), N.white, [u, 0, u, 1]);
  }
  // bands of lit windows round the drums: whole decks of rooms, a few of them switching on and off.
  // The cylinder's corners lie on these angles in the basis its own builder derives from the axis.
  const band = (r: number, y0: number, y1: number, seed: number): void => {
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const rr = r + 0.12;
      const p = (a: number, y: number): V => add(at(b, 0, y, 0), mad(mul(b.z, -Math.cos(a) * rr), b.x, Math.sin(a) * rr));
      windows(kit, p(a0, y0), p(a1, y0), p(a1, y1), p(a0, y1), shade(N.warm, 0.8), 2.4, y1 - y0 > 3 ? (y1 - y0) / 2 : y1 - y0, seed);
    }
  };
  band(r1, 0.5, 6.5, 1);
  band(r1 * 0.66, 13, 16.4, 2);
  if (quality !== 'low') {
    band(r1 * 0.66, 21.5, 24.5, 3);
    band(r1 * 0.36, 32, 35, 4);
    // the command deck: a saucer on the spire with a ring of windows, and the station's radar turning on top
    lit.lathe(standAt(b, 0, 64, 0), [[1.6, 0], [7, 1.6], [8, 3.2], [7, 4.6], [3, 5.6]], sides, C.white, { foot: 0.72, tones: [C.mid, C.white, C.white, C.steel, C.orange] });
    withFx(neon, [6, 6, 0.2, 0.5], () => neon.torus(standAt(b, 0, 67.2, 0), 8.05, 0.28, sides * 2, 3, N.cyan));
  }
  radar(kit, standAt(b, 0, quality === 'low' ? 86 : 69.6, 0), quality === 'low' ? 5 : 6.5, 0.2);
  halo(kit, at(b, 0, 88, 0), 14, N.red, { always: true, rate: 0.5, phase: 0 });
  // arms: radiators on alternate ones, and transit tubes out towards the decks
  const arms = quality === 'low' ? 4 : 6;
  for (let k = 0; k < arms; k++) {
    const a = ((k + 0.5) / arms) * Math.PI * 2;
    const dir: V = mad(mul(b.x, Math.cos(a)), b.z, Math.sin(a));
    const root = mad(at(b, 0, 19, 0), dir, r1 * 0.66 - 0.5);
    if (k % 2 === 0) {
      radiatorBank(kit, { o: root, x: cross(dir, b.y), y: b.y, z: dir }, quality === 'low' ? 4 : 6, Math.min(34, room * 0.42), 9);
    } else {
      const from = mad(at(b, 0, 3, 0), dir, r1 - 1);
      let reach = 0;
      while (reach < 160 && clearance(kit, mad(from, dir, reach + 14), 40, 40) > 12) reach += 4;
      if (reach < 12) continue;
      const to = mad(from, dir, reach);
      lit.cyl(from, to, 2.1, 2.1, 8, C.white, true, b.y);
      for (let m = 6; m < reach - 2; m += 12) {
        lit.cyl(mad(from, dir, m), mad(from, dir, m + 1.2), 2.5, 2.5, 8, C.mid, false, b.y);
        neon.cyl(mad(from, dir, m + 4), mad(from, dir, m + 6.5), 2.14, 2.14, 8, shade(N.warm, 0.6), false, b.y);
      }
      lit.truss(mad(to, b.y, -2), mad(to, b.y, -16), 2, 5, C.steel, dir, 2);
    }
  }
  kit.reserved.push({ c, r: r1 + 6 });
}

/**
 * Big structures outside the lap that give the station its outline against black space: a
 * docking arm outside the hangar door, a dish tower beyond turn 1, a second solar wing off the
 * hull and a tank farm past the hairpin. Each hangs off a tagged place; missing tags are skipped.
 */
export function outliers(kit: Kit, docked: Array<{ pos: V; dir: V; up: V; scale: number }>): void {
  const { lit, neon, chase, track, quality } = kit;
  const f = makeFrame();
  const frameAt = (name: string, m = 0): Basis | null => {
    const s = tagS(track, name);
    if (s === null) return null;
    track.frameAt(0, s + m, f);
    const up = kit.deckN;
    const z = norm(mad(vec(f.t), up, -dot(vec(f.t), up)));
    return { o: onDeck(kit, vec(f.p)), x: norm(cross(z, up)), y: up, z };
  };
  const clear = (p: V, margin: number): boolean => clearance(kit, p, 60, 60) > margin;

  // docking arm and a freighter at rest outside the hangar's big door (the hangar's left side)
  const hangar = track.props.find((p) => p.kind === 'hangar-bay');
  if (hangar) {
    const b = deckBasis(kit, hangar);
    const W = Number(hangar.params.width ?? 44) / 2;
    const a0 = at(b, -W - 1, 7, -8);
    const a1 = at(b, -W - 62, 7, -8);
    if (clear(a1, 20)) {
      lit.truss(a0, a1, 2.6, 14, C.white, b.y, quality === 'low' ? 2 : 4);
      for (let k = 0; k < 14; k++) {
        const u = -k / 7;
        const p = at(b, -W - 4 - k * 4.2, 8.4, -8);
        chase.quad(mad(p, b.x, -0.6), mad(p, b.x, 0.6), mad(mad(p, b.x, 0.6), b.z, 0.8), mad(mad(p, b.x, -0.6), b.z, 0.8), N.warm, [u, 0, u, 1]);
      }
      docked.push({ pos: at(b, -W - 62, 7, 18), dir: b.z, up: b.y, scale: 1.25 });
      lit.cyl(at(b, -W - 62, 7, -8), at(b, -W - 62, 7, 6), 2.4, 2.4, 8, C.steel, true, b.y);
      neon.cyl(at(b, -W - 62, 7, -1), at(b, -W - 62, 7, 1), 2.5, 2.5, 8, N.orange, false, b.y);
      // docking rings: one holds the moored hauler, the other is the berth the courier comes in to
      for (const [z, tone] of [[6.4, N.orange], [-36, N.green]] as const) {
        const ring: Basis = { o: at(b, -W - 62, z < 0 ? 16 : 7, z), x: b.x, y: b.z, z: b.y };
        lit.torus(ring, 5.2, 0.7, quality === 'low' ? 12 : 20, 6, C.white);
        withFx(neon, [6, 5, 0.3, 0.4], () => neon.torus(ring, 4.4, 0.16, quality === 'low' ? 12 : 20, 3, tone));
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2 + 0.78;
          lit.capsule(at(ring, Math.cos(a) * 5.2, 0, Math.sin(a) * 5.2), at(ring, Math.cos(a) * 6.6, -1.2, Math.sin(a) * 6.6), 0.5, 6, C.orange);
        }
        halo(kit, ring.o, 9, tone);
      }
      lit.truss(at(b, -W - 62, 7, -8), at(b, -W - 62, 16, -36), 2, 8, C.steel, b.y, 2);
    }
  }

  // The relay tower beyond the outside of turn 1, in front of the planet: the thing a driver
  // steers at all the way along the bridge. A banded tank with a ring of gauge windows, a collar
  // that turns, a hatch and a hose, braced on three struts, and on top a dish that faces the road.
  const t1 = frameAt('turn1', 18);
  if (t1) {
    const foot = at(t1, -46, -22, 26);
    if (clear(at(t1, -46, 6, 26), 24)) {
      const low = quality === 'low';
      const sides = low ? 10 : quality === 'medium' ? 14 : 22;
      const body: Basis = { o: mad(foot, t1.y, 24), x: t1.x, y: t1.y, z: t1.z };
      lit.truss(foot, body.o, 3.2, 6, C.steel, t1.x, low ? 2 : 4);
      lit.lathe({ o: foot, x: t1.x, y: t1.y, z: t1.z }, [[3.4, 0], [3.6, 0.8], [2.4, 1.8]], low ? 6 : 8, C.dark, { foot: 0.8 });
      if (!low) lit.torus(standAt(body, 0, -11, 0), 2.5, 0.5, 10, 4, C.orange);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.5;
        lit.cyl(at(body, Math.cos(a) * 2.2, -11, Math.sin(a) * 2.2), at(body, Math.cos(a) * 3.7, 1.6, Math.sin(a) * 3.7), 0.75, 0.5, low ? 5 : 7, C.white, false);
      }
      lit.lathe(body, [[0.02, 0], [2.6, 0.3], [4.4, 1.6], [4.6, 3], [4.6, 7.4], [4.2, 9], [2.4, 10.2], [1.3, 10.6]], sides, C.white, { foot: 0.62, tones: [C.mid, C.mid, C.steel, C.white, C.white, C.orange, C.steel, C.steel] });
      if (!low) lit.torus(standAt(body, 0, 3, 0), 4.68, 0.3, sides, 4, C.orange);
      for (let k = 0; k < sides; k++) {
        const a0 = (k / sides) * Math.PI * 2;
        const a1 = ((k + 1) / sides) * Math.PI * 2;
        const q = (a: number, y: number): V => at(body, Math.cos(a) * 4.68, y, Math.sin(a) * 4.68);
        windows(kit, q(a1, 4.3), q(a0, 4.3), q(a0, 5.9), q(a1, 5.9), shade(N.cyan, 0.72), 1.1, 1.6, 0.31 + k * 0.01);
      }
      // the collar turns slowly: lugs on a ring
      const { mov } = kit;
      mov.motion = { kind: 1, pivot: at(body, 0, 7.8, 0), axis: t1.y, rate: 0.04, phase: 0, amp: 0 };
      mov.torus(standAt(body, 0, 7.8, 0), 4.72, 0.34, sides, 4, C.dark);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2;
        mov.rbox(standAt(body, Math.cos(a) * 5.0, 7.3, Math.sin(a) * 5.0), -0.55, 0.55, 0, 1, -0.55, 0.55, 0.18, k % 2 === 0 ? C.orange : C.white);
      }
      mov.motion = null;
      // towards the road: a hatch, and a hose that runs down to the tie strut
      const out = norm(add(mul(t1.x, 0.5), mul(t1.z, -0.86)));
      if (!low) hatch(kit, { o: mad(at(body, 0, 2.1, 0), out, 4.45), x: norm(cross(t1.y, out)), y: out, z: t1.y }, 0.9);
      const tie0 = mad(foot, t1.y, 14);
      const tie1 = at(t1, -12, -6, 2);
      lit.truss(tie0, tie1, 2, 8, C.steel, t1.y, 2);
      const grip = mad(tie0, sub(tie1, tie0), 0.34);
      lit.tube([at(body, 3.9, 1.2, -2.3), at(body, 7.2, 1.8, -5), at(body, 10.6, -3, -7.4), grip], 0.36, low ? 4 : 6, C.orange);
      lit.ball({ o: grip, x: t1.x, y: t1.y, z: t1.z }, 0.8, low ? 5 : 8, C.dark, 0.8, 1);
      // the dish
      const head = at(body, 0, 13.2, 0);
      lit.cyl(at(body, 0, 10.4, 0), head, 0.9, 0.7, low ? 5 : 8, C.steel, false);
      const aim = norm(add(mul(t1.x, 0.42), add(mul(t1.y, 0.5), mul(t1.z, -0.76))));
      const bowlX = norm(cross(aim, t1.y));
      const bowl: Basis = { o: head, x: bowlX, y: aim, z: norm(cross(bowlX, aim)) };
      lit.lathe(bowl, [[1, 0], [3.8, 0.6], [6.8, 1.8], [9, 3.5], [9.8, 4.3], [9.5, 4.4], [6.6, 2.3], [3.6, 1.2], [0.02, 0.9]], sides, C.white, { foot: 0.8, tones: [C.mid, C.steel, C.white, C.orange, C.white, C.white, C.deckC, C.deckB, C.deckA] });
      withFx(neon, [6, 6, 0.3, 0.45], () => {
        neon.torus(standAt(bowl, 0, 2.5, 0), 6.5, 0.1, sides, 3, shade(N.cyan, 0.75));
        if (!low) neon.torus(standAt(bowl, 0, 1.45, 0), 3.8, 0.08, sides, 3, shade(N.cyan, 0.75));
      });
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        lit.beam(at(bowl, Math.cos(a) * 6.6, 2.4, Math.sin(a) * 6.6), at(bowl, 0, 8.4, 0), 0.22, C.mid);
      }
      withFx(neon, [2, 0.5, 0.2, 0.55], () => neon.ball(standAt(bowl, 0, 8.6, 0), 0.62, low ? 5 : 8, N.orange));
      halo(kit, at(bowl, 0, 8.6, 0), 5, N.orange, { rate: 0.5, phase: 0.2 });
    }
  }

  // a wide solar wing off the hull, past the author's own array
  const hull = frameAt('hull', 6);
  if (hull) {
    const root = at(hull, -78, -14, 10);
    if (clear(root, 40)) {
      lit.truss(at(hull, -30, -14, 10), at(hull, -150, -14, 10), 3, 20, C.white, hull.y, quality === 'low' ? 2 : 4);
      const n = quality === 'low' ? 3 : 5;
      for (let i = 0; i < n; i++) {
        const x = -52 - i * (96 / n);
        for (const dir of [-1, 1]) solarPanel(kit, { o: at(hull, x, -14, 10 + dir * 3), x: mul(hull.x, -1), y: mul(hull.z, dir), z: hull.y }, 96 / n - 3, 34);
      }
    }
  }

  // tanks past the outside of the hairpin
  const hair = frameAt('hairpin');
  if (hair) {
    for (const [dx, dz, r] of [[-30, -16, 8], [-36, 6, 10], [-28, 26, 7]] as const) {
      if (!clear(at(hair, dx, r + 5, dz), r + 8)) continue;
      // a habitat pod: a rounded drum with decks of lit windows, a glowing waist and a docking
      // collar, on a lattice leg down to the hull
      const ball: Basis = { o: at(hair, dx, 5, dz), x: hair.x, y: hair.y, z: hair.z };
      const sides = quality === 'low' ? 10 : quality === 'medium' ? 14 : 18;
      lit.lathe(ball, [[0.02, 0], [r * 0.5, r * 0.06], [r * 0.86, r * 0.3], [r, r * 0.6], [r, r * 1.4], [r * 0.86, r * 1.7], [r * 0.5, r * 1.94], [0.02, r * 2]], sides, C.white, { foot: 0.6, tones: [C.mid, C.mid, C.steel, C.white, C.white, C.white, C.steel, C.orange] });
      for (let k = 0; k < sides; k++) {
        const a0 = (k / sides) * Math.PI * 2;
        const a1 = ((k + 1) / sides) * Math.PI * 2;
        const q = (a: number, y: number): V => at(ball, Math.cos(a) * (r + 0.1), y, Math.sin(a) * (r + 0.1));
        for (const [y0, y1] of [[r * 0.68, r * 0.92], [r * 1.1, r * 1.34]] as const) windows(kit, q(a1, y0), q(a0, y0), q(a0, y1), q(a1, y1), shade(N.warm, 0.8), 1.6, y1 - y0, dx + k * 0.01);
      }
      withFx(neon, [6, 8, 0.2, 0.5], () => neon.torus(standAt(ball, 0, r, 0), r + 0.12, 0.2, sides, 3, dz > 0 ? N.cyan : N.orange));
      lit.torus(standAt(ball, 0, r * 1.96, 0), r * 0.34, 0.5, sides, 5, C.orange);
      lit.truss(at(ball, 0, 0.5, 0), at(ball, 0, -18, 0), 2.4, 5, C.steel, hair.x, 2);
      neon.ball(standAt(ball, 0, r * 2 + 0.9, 0), 0.5, 5, N.red);
      halo(kit, at(ball, 0, r * 2 + 0.9, 0), 8, N.red, { always: true, rate: 0.5, phase: dz * 0.01 + 0.5 });
    }
  }
}

/**
 * The bridge between the airlock and the glass tube: signal gantries over the road, each on two
 * posts braced to the lattice under the road, and a shuttle parked on an arm beside it. Nothing
 * reaches into the road's width below the crossbars, which sit well above a kart's highest hop.
 */
export function bridgeFittings(kit: Kit, s0: number, s1: number): void {
  const { lit, neon, chase, track, quality } = kit;
  const f = makeFrame();
  const rng = new Rng(track.def.scenery.seed + 9091);
  const low = quality === 'low';
  const count = s1 - s0 > 70 && !low ? 2 : 1;
  for (let i = 0; i < count; i++) {
    const s = s0 + ((i + 0.55) / (count + 0.35)) * (s1 - s0);
    track.frameAt(0, s, f);
    const b: Basis = { o: vec(f.p), x: vec(f.r), y: vec(f.n), z: vec(f.t) };
    const xl = -(f.halfWidth + f.shoulderL + 1.7);
    const xr = f.halfWidth + f.shoulderR + 1.7;
    if (clearance(kit, at(b, xl, 3, 0), 12, 6) < 1 || clearance(kit, at(b, xr, 3, 0), 12, 6) < 1) continue;
    const TOP = 9.1;
    for (const x of [xl, xr]) {
      const side = Math.sign(x);
      if (quality === 'low') lit.box(b, x - 0.45, x + 0.45, -1.2, TOP, -0.45, 0.45, C.white);
      else lit.rbox(b, x - 0.5, x + 0.5, -1.2, TOP, -0.5, 0.5, 0.2, C.white, C.steel);
      if (low) lit.box(b, x - 0.8, x + 0.8, -1.5, 0.9, -0.8, 0.8, C.orange, C.dark);
      else lit.rbox(b, x - 0.8, x + 0.8, -1.5, 0.9, -0.8, 0.8, 0.3, C.orange, C.dark);
      // braced down to the spine under the road
      lit.beam(at(b, x, -1.2, 0), at(b, side * 1.3, -3.6, 0), 0.5, C.mid, b.z);
      lit.beam(at(b, x - side * 0.5, TOP - 2.6, 0), at(b, x - side * 2.6, TOP - 0.5, 0), 0.32, C.steel, b.z);
      neon.quad(at(b, x - side * 0.52, 1.4, -0.16), at(b, x - side * 0.52, 1.4, 0.16), at(b, x - side * 0.52, 6.2, 0.16), at(b, x - side * 0.52, 6.2, -0.16), side < 0 ? N.cyan : N.orange);
      withFx(neon, [2, 0.5, i * 0.25 + (side < 0 ? 0 : 0.5), 0.5], () => neon.ball(standAt(b, x, TOP + 0.5, 0), 0.34, 5, N.red));
      halo(kit, at(b, x, TOP + 0.5, 0), 2.6, N.red, { rate: 0.5, phase: i * 0.25 + (side < 0 ? 0 : 0.5) });
    }
    if (low) lit.box(b, xl - 0.5, xr + 0.5, TOP - 0.9, TOP, -0.6, 0.6, C.steel, C.white);
    else lit.rbox(b, xl - 0.5, xr + 0.5, TOP - 0.9, TOP, -0.6, 0.6, 0.25, C.steel, C.white);
    // lamps under the bar that run across the road the way the next bend goes
    const lamps = quality === 'low' ? 5 : 9;
    for (let k = 0; k < lamps; k++) {
      const x = xl + 1.6 + ((xr - xl - 3.2) * k) / (lamps - 1);
      const u = -k / lamps;
      if (quality === 'high') lit.rbox(b, x - 0.34, x + 0.34, TOP - 1.42, TOP - 0.9, -0.34, 0.34, 0.1, C.dark);
      chase.quad(at(b, x - 0.26, TOP - 1.36, -0.36), at(b, x + 0.26, TOP - 1.36, -0.36), at(b, x + 0.26, TOP - 0.96, -0.36), at(b, x - 0.26, TOP - 0.96, -0.36), i % 2 === 0 ? N.green : N.warm, [u, 0, u, 1]);
    }
    // a board in the made-up alphabet on a dark plate, facing the drivers
    if (low) lit.box(b, -4.6, 4.6, TOP + 0.1, TOP + 2.2, -0.3, 0.3, C.shadow, C.dark);
    else lit.rbox(b, -4.6, 4.6, TOP + 0.1, TOP + 2.2, -0.3, 0.3, 0.2, C.shadow, C.dark);
    for (const x of [-3.4, 3.4]) lit.beam(at(b, x, TOP - 0.1, 0), at(b, x, TOP + 0.3, 0), 0.4, C.mid, b.z);
    glyphs(neon, { o: at(b, 0, TOP + 1.15, -0.34), x: b.x, y: b.y, z: b.z }, 5, 1.4, i % 2 === 0 ? N.cyan : N.orange, rng);
  }
  // a shuttle parked on an arm off the right-hand side, its pad level with the road
  if (quality === 'high') {
    const s = s0 + 0.5 * (s1 - s0);
    track.frameAt(0, s, f);
    const b: Basis = { o: vec(f.p), x: vec(f.r), y: vec(f.n), z: vec(f.t) };
    const x = f.halfWidth + f.shoulderR + 10;
    if (clearance(kit, at(b, x, 2, 0), 14, 8) > 7.5) {
      lit.truss(at(b, 1.3, -3.6, 0), at(b, x, -2.2, 0), 1.8, 5, C.steel, b.y, 2);
      lit.lathe(standAt(b, x, -2.6, 0), [[1.2, 0], [5.6, 0.5], [6, 1.1], [5.6, 1.5], [0.02, 1.5]], 14, C.deckC, { foot: 0.7, tones: [C.dark, C.mid, C.orange, C.deckC, C.deckB] });
      neon.torus(standAt(b, x, -1.06, 0), 4.6, 0.07, 14, 3, N.green);
      shuttle(kit, { o: at(b, x, -1.1, 0), x: mul(b.x, -1), y: b.y, z: mul(b.z, -1) }, C.teal);
    }
  }
}

/**
 * Something to look at from the glass tube: arms reaching out under the road. On the outside of
 * each bend they carry radiator fins; on the inside only a light below road level.
 */
export function tubeExterior(kit: Kit, s0: number, s1: number): void {
  const { lit, neon, field, track } = kit;
  const f = makeFrame();
  const rb = track.main;
  // A skin of light just outside the track's own glass: it brightens where the glass is seen
  // edge-on and a streak of reflected sun slides along it. One more see-through layer, so the
  // cheap tier goes without. Under the road, a rib every few metres cradles the tube.
  const k0 = Math.ceil(s0 / rb.step) + 1;
  const k1 = Math.floor(s1 / rb.step) - 1;
  const arch = (row: number, t: number, grow: number): V => {
    const hw = rb.halfWidth[row % rb.n]! + 0.9 + grow;
    return ribbonPoint(rb, row, -Math.cos(t * Math.PI) * hw, Math.sin(t * Math.PI) * (6.2 + grow) + 0.45);
  };
  if (kit.quality !== 'low') {
    withFx(field, [6, 1, 0, 0], () => {
      for (let row = k0; row < k1; row += 2) {
        for (let facet = 1; facet < 7; facet++) {
          field.quad(arch(row, facet / 8, 0.12), arch(row + 2, facet / 8, 0.12), arch(row + 2, (facet + 1) / 8, 0.12), arch(row, (facet + 1) / 8, 0.12), [0.1, 0.24, 0.36], [(row * rb.step) / 30, facet / 8, ((row + 2) * rb.step) / 30, (facet + 1) / 8]);
        }
      }
    });
  }
  const ribEvery = kit.quality === 'high' ? 3 : 5;
  for (let row = k0; row < k1; row += ribEvery) {
    const hw = rb.halfWidth[row % rb.n]! + 1.1;
    const path: V[] = [];
    for (let j = 0; j <= 6; j++) path.push(ribbonPoint(rb, row, -Math.cos((j / 6) * Math.PI) * hw, -0.35 - Math.sin((j / 6) * Math.PI) * 2.3));
    lit.tube(path, 0.2, kit.quality === 'low' ? 4 : 5, row % (ribEvery * 2) === 0 ? C.white : C.steel);
  }
  const n = Math.max(2, Math.round((s1 - s0) / 40));
  for (let i = 0; i < n; i++) {
    const s = s0 + ((i + 0.5) / n) * (s1 - s0);
    track.frameAt(0, s, f);
    // lean on the deck normal rather than a banked road's up, so the arms hang level
    const up = kit.deckN;
    const z = norm(mad(vec(f.t), up, -dot(vec(f.t), up)));
    const right = norm(cross(z, up));
    const under = mad(vec(f.p), vec(f.n), -4.2);
    for (const side of [-1, 1]) {
      const out = mul(right, side);
      const outside = f.curvature * side < -0.004;
      const a = mad(under, out, 1.4);
      const reach = outside ? 46 : 20;
      const end = mad(a, out, reach);
      if (clearance(kit, mad(end, up, 4), 40, 40) < 9) continue;
      if (outside) {
        radiatorBank(kit, { o: mad(a, out, f.halfWidth + 9), x: z, y: up, z: out }, kit.quality === 'low' ? 3 : 5, reach - f.halfWidth - 9, 8);
        lit.truss(a, mad(a, out, f.halfWidth + 9), 1.8, 4, C.steel, up, 2);
      } else {
        lit.truss(a, end, 1.6, 5, C.steel, up, 2);
        neon.box({ o: mad(end, up, -1.6), x: right, y: up, z }, -0.8, 0.8, 0, 1.2, -0.8, 0.8, side < 0 ? N.cyan : N.orange);
      }
    }
  }
}

/**
 * Holographic boards before the bends and the set pieces: arrows made of light, with scan lines,
 * running towards the way the road turns. Each stands on two posts outside the bend.
 */
export function holoSigns(kit: Kit): void {
  const { lit, field, neon, track } = kit;
  const f = makeFrame();
  for (const [name, back] of [['turn1', 10], ['turn2', 4], ['ringApproach', 14], ['jumpRun', 6], ['hull', -22], ['hairpin', 26], ['droneLeg2', 18], ['tubeOut', -6]] as const) {
    const s = tagS(track, name);
    if (s === null) continue;
    track.frameAt(0, s - back, f);
    track.frameAt(0, s - back + 24, f2);
    const turn = f.t.x * f2.t.z - f.t.z * f2.t.x + (f.t.y * f2.t.z - f.t.z * f2.t.y) * 0;
    // which way the road bends over the next stretch, seen in its own frame
    const bend = (f2.t.x - f.t.x) * f.r.x + (f2.t.y - f.t.y) * f.r.y + (f2.t.z - f.t.z) * f.r.z;
    const side = Math.abs(bend) < 0.05 ? (turn > 0 ? -1 : 1) : bend > 0 ? -1 : 1;
    const place = placeAt(track, 0, s - back);
    const b: Basis = { o: vec(place.pos), x: vec(place.right), y: vec(place.up), z: vec(place.fwd) };
    const x0 = side * (f.halfWidth + (side < 0 ? f.shoulderL : f.shoulderR) + 2.4);
    const x1 = x0 + side * 4.6;
    if (clearance(kit, at(b, (x0 + x1) / 2, 2, 0), 12, 6) < 1.8 || clearance(kit, at(b, x1, 2, 0), 12, 6) < 1.8) continue;
    const foot = Math.min(6, Math.max(0.5, deckHeight(kit, at(b, x0, 0, 0))));
    for (const x of [x0, x1]) {
      lit.cyl(at(b, x, -foot, 0), at(b, x, 5.9, 0), 0.14, 0.1, 5, C.steel, false);
      lit.rbox(standAt(b, x, -foot, 0), -0.4, 0.4, 0, 0.3, -0.4, 0.4, 0.1, C.dark);
      neon.ball(standAt(b, x, 6.0, 0), 0.16, 4, N.cyan);
    }
    const tint = Math.abs(bend) < 0.05 ? N.green : side < 0 ? N.orange : N.cyan;
    // arrows run from the outside of the bend towards the inside (straight up where the road runs straight)
    withFx(field, [2, 1, 14, 0], () => {
      if (Math.abs(bend) < 0.05) field.quad(at(b, x0, 3.2, 0), at(b, x1, 3.2, 0), at(b, x1, 5.7, 0), at(b, x0, 5.7, 0), shade(tint, 0.8));
      else field.quad(at(b, x1, 3.2, 0), at(b, x1, 5.7, 0), at(b, x0, 5.7, 0), at(b, x0, 3.2, 0), shade(tint, 0.8));
    });
  }
}
const f2 = makeFrame();
