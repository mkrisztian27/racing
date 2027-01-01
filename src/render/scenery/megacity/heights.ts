/**
 * Set pieces up among the towers: the tower inside the spiral ramp, the two roofs of the jump and
 * the arch over its lip, and free-standing hologram billboards.
 */
import { SURF_GAP, SURF_TUNNEL, makeTrackPos } from '@/core/track';
import { at, moved, polygon, roundRect, scaled, turned, type Basis, type V3 } from './batch';
import {
  BODY,
  NEON,
  NEON_LIST,
  beam,
  glyphLine,
  halo,
  icon,
  keepout,
  lightPool,
  pictogram,
  wantsHalo,
  roadBasis,
  uprightBasis,
  type City,
} from './city';
import { antenna, landingPad, tank, vent } from './rooftops';
import { band, walls } from './skyline';
import type { Place } from './street';
import { ICON_ARROW_DOWN, ICON_CHEVRON, ICON_CHEVRON_UP, ICON_RING } from './textures';

const TILE_W = 44;
const TILE_H = 58;

/** Window walls round an upright many-sided shaft. */
function roundWalls(
  city: City,
  b: Basis,
  radius: number,
  h0: number,
  h1: number,
  sides: number,
  tint: V3,
): void {
  const width = (2 * Math.PI * radius) / sides;
  for (let k = 0; k < sides; k++) {
    const a0 = (k / sides) * Math.PI * 2;
    const a1 = ((k + 1) / sides) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const out: V3 = [
      b.r[0] * Math.cos(mid) + b.f[0] * Math.sin(mid),
      0,
      b.r[2] * Math.cos(mid) + b.f[2] * Math.sin(mid),
    ];
    const p = (a: number, h: number): V3 => at(b, Math.cos(a) * radius, h, Math.sin(a) * radius);
    city.towers.quad(p(a0, h0), p(a1, h0), p(a1, h1), p(a0, h1), tint, false, out, [
      (k * width) / TILE_W,
      (b.o[1] + h0) / TILE_H,
      ((k + 1) * width) / TILE_W,
      (b.o[1] + h1) / TILE_H,
    ]);
  }
}

const SECTORS = 48;

/**
 * The part of the spiral tower the karts drive past, an arm's length from the inside barrier: a
 * belt of running letters between two fat rounded rails that climbs the shaft with the ramp,
 * ribs with lamps that flick past, and lantern pods bulging out of the shaft over the road.
 * `rampY` is the height of the road in each sector round the shaft (NaN where there is none).
 */
function rampBand(city: City, o: V3, radius: number, rampY: readonly number[], gap: number): void {
  const { flat, sign } = city;
  const low = city.quality === 'low';
  // nothing reaches past the back of the barrier
  const proud = Math.max(0.3, Math.min(1.15, gap - 0.8));
  const has = (k: number): boolean => !Number.isNaN(rampY[((k % SECTORS) + SECTORS) % SECTORS]!);
  const yOf = (k: number): number => rampY[((k % SECTORS) + SECTORS) % SECTORS]!;
  let start = 0;
  while (start < SECTORS && has(start)) start++;
  if (start === SECTORS) return;
  const W = (j: number, r: number, y: number): V3 => {
    const a = (j / SECTORS) * Math.PI * 2;
    return [o[0] + Math.cos(a) * r, y, o[2] + Math.sin(a) * r];
  };
  const row = city.rng.int(4);
  let k = start + 1;
  while (k < start + SECTORS) {
    if (!has(k)) {
      k++;
      continue;
    }
    let end = k;
    while (end + 1 < start + SECTORS && has(end + 1)) end++;
    // heights at the edges between sectors, so the band climbs smoothly
    const edge = (j: number): number =>
      j <= k ? yOf(k) - (yOf(Math.min(k + 1, end)) - yOf(k)) / 2 : j > end ? yOf(end) + (yOf(end) - yOf(Math.max(end - 1, k))) / 2 : (yOf(j - 1) + yOf(j)) / 2;
    const rails: V3[][] = [[], [], [], []];
    // the rails are the roundest thing beside the road: better tiers bend them in shorter steps
    const fine = low ? 1 : city.quality === 'high' ? 3 : 2;
    for (let j = k; j <= end + 1; j++) {
      const y = edge(j);
      for (let t = 0; t < (j <= end ? fine : 1); t++) {
        const jj = j + t / fine;
        const yy = y + (edge(j + 1) - y) * (t / fine);
        rails[0]!.push(W(jj, radius + proud * 0.45, yy + 1.85));
        rails[1]!.push(W(jj, radius + proud * 0.55, yy + 7.05));
        rails[2]!.push(W(jj, radius + proud * 0.5, yy + 2.62));
        rails[3]!.push(W(jj, radius + proud * 0.6, yy + 6.2));
      }
      const out: V3 = [Math.cos((j / SECTORS) * Math.PI * 2), 0, Math.sin((j / SECTORS) * Math.PI * 2)];
      if (j <= end) {
        const y1 = edge(j + 1);
        // a dark board behind the letters, then the letters: they run round the shaft against the climb
        flat.quad(W(j, radius + 0.1, y + 2.2), W(j + 1, radius + 0.1, y1 + 2.2), W(j + 1, radius + 0.1, y1 + 6.6), W(j, radius + 0.1, y + 6.6), BODY.panel, false, out);
        sign.withAux([0.23, 3, 1.5], () =>
          sign.quad(
            W(j, radius + 0.18, y + 3.15),
            W(j + 1, radius + 0.18, y1 + 3.15),
            W(j + 1, radius + 0.18, y1 + 5.65),
            W(j, radius + 0.18, y + 5.65),
            scaled(NEON.amber, 0.62),
            true,
            undefined,
            [j / 8, row / 8 + 0.004, (j + 1) / 8, (row + 1) / 8 - 0.004],
          ),
        );
      }
      if ((j - k) % 4 === 0) {
        // a rib with a lamp down its face
        const rib = uprightBasis([o[0], y, o[2]], out);
        flat.box(rib, -0.55, 0.55, 0.3, 7.7, radius - 0.3, radius + proud * 0.85, BODY.steel);
        flat.box(rib, -0.16, 0.16, 2.9, 5.9, radius + proud * 0.85, radius + proud * 0.85 + 0.07, (j - k) % 8 === 0 ? NEON.cyan : NEON.magenta, {
          neon: true,
        });
        if ((j - k) % 8 === 4) {
          // a lantern pod half sunk into the shaft above the ramp: bowl, a band of warm window, dome, finial
          const pod = uprightBasis([o[0] + out[0] * (radius + 0.9), y + 9.0, o[2] + out[2] * (radius + 0.9)], out);
          const sides = low ? 8 : city.quality === 'high' ? 16 : 12;
          flat.lathe(pod, [[0, 0], [1.2, 0.25], [2.0, 1.0], [2.25, 1.8]], sides, BODY.steel);
          flat.prism(pod, 2.05, 2.05, 1.8, 2.75, sides, [1.0, 0.62, 0.26], true, false);
          flat.lathe(pod, [[2.3, 2.75], [2.0, 3.35], [1.1, 3.85], [0, 4.0]], sides, BODY.roof);
          flat.withAux([(j * 0.13) % 1, 3, 0], () => flat.ball(moved(pod, 0, 4.25, 0), 0.32, 6, 3, NEON.magenta, { neon: true }));
          if (low) halo(city, at(pod, 0, 2.3, 2.3), 6, [1.0, 0.62, 0.26], 0.35);
        }
      }
    }
    const sides = low ? 5 : city.quality === 'high' ? 10 : 7;
    flat.tube(rails[0]!, 0.42 + proud * 0.25, sides, BODY.light);
    flat.tube(rails[1]!, 0.5 + proud * 0.3, sides, BODY.roof);
    flat.tube(rails[2]!, 0.1, 4, NEON.magenta, true);
    flat.tube(rails[3]!, 0.1, 4, NEON.cyan, true);
    k = end + 1;
  }
}

/**
 * The tower a spiral ramp winds round: a round shaft with glowing bands, brackets out to the
 * underside of the ramp, and halo rings high above it. `o` is its foot at the level of the
 * lowest road; `height` is measured from there.
 */
export function spiralTower(city: City, o: V3, radius: number, height: number): void {
  const { flat, track } = city;
  const b = uprightBasis([o[0], city.floorY, o[2]], [0, 0, -1]);
  const foot = o[1] - city.floorY;
  const sides = 16;
  const shoulder = foot + height * 0.74;
  const top = foot + height;
  // the shaft is lived in: more of its windows are lit than in the towers around it
  city.towers.withAux([0.37, 0.6, 0], () => roundWalls(city, b, radius, 0, shoulder, sides, [1.05, 0.95, 1.3]));
  flat.prism(b, radius, radius * 0.72, shoulder, shoulder + 3, sides, BODY.roof, false, false);
  city.towers.withAux([0.81, 0.55, 2], () =>
    roundWalls(city, b, radius * 0.72, shoulder + 3, top, sides, [0.85, 1.0, 1.3]),
  );
  flat.prism(b, radius * 0.72, radius * 0.2, top, top + 7, sides, BODY.steel);
  flat.box(b, -0.6, 0.6, top + 7, top + 26, -0.6, 0.6, BODY.light, { skipBottom: true });
  city.beacons.push({
    p: at(b, 0, top + 27.5, 0),
    color: NEON.red,
    size: 2.6,
    period: 2,
    phase: 0,
    duty: 0.5,
  });
  for (let h = foot + 5, k = 0; h < shoulder - 2; h += 11, k++)
    flat.prism(b, radius + 0.3, radius + 0.3, h, h + 0.9, sides, NEON_LIST[k % 2]!, true, false);
  flat.prism(b, radius * 0.72 + 0.3, radius * 0.72 + 0.3, top - 2, top - 0.8, sides, NEON.amber, true, false);

  // a crown of rings round the cap, each pulsing in turn
  for (let k = 0; k < 3; k++)
    flat.withAux([k / 3, 1, 0.5], () =>
      flat.torus(b, radius * (0.6 - k * 0.14), 0.4, top + 1.5 + k * 2.2, sides, 4, k === 1 ? NEON.magenta : NEON.cyan, true),
    );
  // which way the ramp climbs round the shaft, sector by sector: the hero band follows it
  const nearest = new Array<number>(SECTORS).fill(Infinity);
  const rampY = new Array<number>(SECTORS).fill(NaN);
  let rampGap = Infinity;
  // brackets from the shaft to the inside edge of the ramp, every 24 m or so
  let highest = o[1];
  let roadRadius = radius + 12;
  const rb = track.main;
  const every = Math.max(1, Math.round(24 / rb.step));
  for (let i = 0; i < rb.n; i++) {
    const x = rb.pos[i * 3]! - o[0];
    const y = rb.pos[i * 3 + 1]!;
    const z = rb.pos[i * 3 + 2]! - o[2];
    const distance = Math.hypot(x, z);
    const inner = distance - rb.halfWidth[i]! - rb.shoulderL[i]!;
    if (
      inner < radius + 0.5 ||
      distance > radius + 30 ||
      y < o[1] - 2 ||
      y > o[1] + height ||
      (rb.surface[i]! & SURF_TUNNEL) !== 0
    )
      continue;
    highest = Math.max(highest, y);
    roadRadius = Math.max(roadRadius, distance);
    if (distance < radius + 18) {
      const sector = Math.floor((((Math.atan2(z, x) / (Math.PI * 2)) % 1) + 1) * SECTORS) % SECTORS;
      if (distance < nearest[sector]!) {
        nearest[sector] = distance;
        rampY[sector] = y;
        rampGap = Math.min(rampGap, inner - radius);
      }
    }
    if (i % every !== 0) continue;
    const arm = uprightBasis([o[0], y - 2.4, o[2]], [x, 0, z]);
    flat.box(arm, -0.7, 0.7, 0, 1.5, radius - 0.5, inner + 1.5, BODY.steel);
    flat.box(arm, -0.75, 0.75, 0.5, 0.9, radius, inner + 1.2, NEON.cyan, {
      neon: true,
      skipTop: true,
      skipBottom: true,
    });
  }
  rampBand(city, o, radius, rampY, rampGap);
  // fins round the shaft above the ramp, each with a lit edge
  const finFoot = highest - city.floorY + 9;
  for (let k = 0; k < 8 && finFoot < shoulder - 6; k++) {
    const fin = turned(b, (k / 8) * Math.PI * 2 + 0.2);
    flat.box(fin, -0.5, 0.5, finFoot, shoulder + 4.5, radius - 0.4, radius + 2.6, BODY.steel);
    flat.box(fin, -0.25, 0.25, finFoot + 1, shoulder + 4, radius + 2.6, radius + 2.9, k % 2 === 0 ? NEON.cyan : NEON.magenta, {
      neon: true,
    });
  }
  // halos: two flat rings of light well above the top of the ramp, the wider one right over it
  const clear = highest - city.floorY + 11;
  flat.flatRing(b, radius + 7, radius + 8.6, clear, 32, NEON.magenta);
  flat.flatRing(b, roadRadius + 11, roadRadius + 13, clear + 12, 40, NEON.cyan);
  // and a ring of hologram lettering between them
  const panels = 8;
  for (let k = 0; k < panels; k++) {
    const a = (k / panels) * Math.PI * 2;
    const panel = uprightBasis(at(b, Math.cos(a) * (radius + 2.5), clear + 6, Math.sin(a) * (radius + 2.5)), [
      Math.cos(a),
      0,
      Math.sin(a),
    ]);
    glyphLine(city, panel, 11, 4.2, 3, k % 2 === 0 ? NEON.white : NEON.amber, k);
  }
  keepout(city, o, roadRadius + 4);
}

const locate = makeTrackPos();

/**
 * A skyscraper whose roof the road runs across: the roof sits just under the lowest stretch of
 * road, the road is propped up where it rises above that, and the rest of the roof is furnished.
 * `role` 'takeoff' gets runway lights that chase toward the jump; 'landing' gets green ones and
 * arrows on the wall the karts fly toward.
 */
export function rooftopTower(
  city: City,
  o: V3,
  length: number,
  width: number,
  role: 'takeoff' | 'landing',
): void {
  const { track, flat, rng } = city;
  track.locateGlobal({ x: o[0], y: o[1], z: o[2] }, locate);
  const ribbon = locate.ribbon;
  // the roof reaches the very edge the karts land on, wherever the track now puts it: the gap is
  // found from the road as built, not taken from the prop
  let s0 = locate.s - length / 2;
  const s1 = locate.s + length / 2;
  if (role === 'landing')
    for (let s = s0 + 8; s > s0 - 12; s -= 0.5)
      if ((roadBasis(track, ribbon, s).surface & SURF_GAP) !== 0) {
        s0 = s + 0.75;
        break;
      }
  length = s1 - s0;
  const mid = roadBasis(track, ribbon, (s0 + s1) / 2);
  let roofY = Infinity;
  for (let s = s0; s <= s0 + length; s += 2) roofY = Math.min(roofY, roadBasis(track, ribbon, s).b.o[1]);
  roofY -= 0.75;
  const base = uprightBasis([mid.b.o[0], city.floorY, mid.b.o[2]], mid.b.f);
  const H = roofY - city.floorY;
  const hx = width / 2;
  const hz = length / 2;
  walls(city, base, hx, hz, 0, H, [1.1, 0.95, 1.25]);
  flat.quad(
    at(base, -hx, H, -hz),
    at(base, hx, H, -hz),
    at(base, hx, H, hz),
    at(base, -hx, H, hz),
    BODY.deck,
    false,
    [0, 1, 0],
  );
  band(city, base, hx, hz, H - 2.2, 1.1, role === 'takeoff' ? NEON.amber : NEON.green);
  const top = moved(base, 0, H, 0);
  const road = mid.half + 1.6;
  for (const a of [-hz, hz - 0.4]) {
    flat.box(top, -hx, -road, 0, 0.55, a, a + 0.4, NEON.magenta, { neon: true, skipBottom: true });
    flat.box(top, road, hx, 0, 0.55, a, a + 0.4, NEON.cyan, { neon: true, skipBottom: true });
  }
  // prop the road up where it climbs above the roof, and light its edges
  const lights = role === 'takeoff' ? NEON.amber : NEON.green;
  const steps = Math.round(length / 2);
  for (let k = 0; k < steps; k++) {
    const fa = roadBasis(track, ribbon, s0 + k * 2);
    const fb = roadBasis(track, ribbon, s0 + (k + 1) * 2);
    if ((fa.surface & SURF_GAP) !== 0 && (fb.surface & SURF_GAP) !== 0) continue;
    for (const side of [-1, 1] as const) {
      const da = side * ((side < 0 ? fa.left : fa.right) + 0.45);
      const db = side * ((side < 0 ? fb.left : fb.right) + 0.45);
      const a0 = at(fa.b, da, -0.55, 0);
      const b0 = at(fb.b, db, -0.55, 0);
      const lift = a0[1] - roofY;
      if (lift > 0.1 || b0[1] - roofY > 0.1) {
        const out = scaled(fa.b.r, side);
        flat.quad([a0[0], roofY, a0[2]], [b0[0], roofY, b0[2]], b0, a0, BODY.steel, false, out);
        // a ramp is a big blank wall from the side: mark it with chevrons that point up the road
        if (lift > 1.3 && k % 2 === 0) {
          const face: Basis = {
            o: [a0[0] + out[0] * 0.15, roofY + lift / 2, a0[2] + out[2] * 0.15],
            r: fa.b.f,
            u: [0, 1, 0],
            f: out,
          };
          icon(city, face, Math.min(lift * 0.8, 2.4), ICON_CHEVRON, lights, k);
        }
      }
      if (k % 2 === 0) {
        const q = at(fa.b, side * ((side < 0 ? fa.left : fa.right) + 1.5), 0, 0);
        const stud = uprightBasis([q[0], roofY, q[2]], fa.b.f);
        flat.box(stud, -0.3, 0.3, 0, q[1] - roofY + 0.15, -0.3, 0.3, BODY.steel, { skipBottom: true });
        const order = role === 'takeoff' ? k : steps - k;
        city.beacons.push({
          p: [q[0], q[1] + 0.45, q[2]],
          color: lights,
          size: 0.6,
          period: 1.2,
          phase: (order / steps) * 1.5,
          duty: 0.35,
        });
      }
    }
  }
  // furniture either side of the road, at least 4 m beyond its edge
  for (const side of [-1, 1] as const) {
    const near = mid.half + 5;
    const room = hx - near - 2;
    if (room < 3) continue;
    const spot = (d: number, a: number): Basis => moved(top, side * (near + d * room * 0.6), 0, a * (hz - 3));
    tank(city, spot(rng.range(0.1, 0.4), rng.range(-0.8, -0.3)), 2.2, 3.4);
    vent(city, spot(rng.range(0.5, 0.9), rng.range(-0.2, 0.3)), 2.4, 1.8, 1.8);
    if (side < 0) antenna(city, spot(0.85, rng.range(0.5, 0.9)), 12);
    else landingPad(city, spot(0.55, 0.55), Math.min(room * 0.42, hz * 0.34));
    vent(city, spot(rng.range(0.1, 0.3), rng.range(0.6, 0.9)), 1.4, 1.4, 1.2);
  }
  if (role === 'takeoff') {
    // a giant arrow board along each edge of the roof: three chevrons that chase toward the jump
    for (const side of [-1, 1] as const) {
      const lat = side * (hx - 1.4);
      for (const a of [-5.5, 5.5]) flat.box(top, lat - 0.3, lat + 0.3, 0, 7, a - 0.3, a + 0.3, BODY.steel, { skipBottom: true });
      const board: Basis = { o: at(top, lat, 9.6, 0), r: top.f, u: scaled(top.r, -side), f: top.u };
      flat.extrude(board, roundRect(8, 3.1, 0.9, 2), -0.3, 0.3, BODY.panel, { capBottom: true, grade: [1, 1] });
      for (let k = 0; k < 3; k++) {
        const x = (k - 1) * 4.7;
        flat.withAux([1 - k / 3, 1, 0.5], () => {
          flat.extrude(board, [[x - 1.5, 2.3], [x, 2.3], [x + 1.9, 0], [x + 0.4, 0]], 0.3, 0.75, NEON.amber, { neon: true });
          flat.extrude(board, [[x + 0.4, 0], [x + 1.9, 0], [x, -2.3], [x - 1.5, -2.3]], 0.3, 0.75, NEON.amber, { neon: true });
        });
      }
      lightPool(city, moved(top, lat - side * 4, 0.1, 0), 5, 9, NEON.amber, 0.12);
      if (wantsHalo(city)) halo(city, at(top, lat, 9.6, 0), 18, NEON.amber, 0.16);
    }
  }
  // arrows on the wall the karts fly toward
  if (role === 'landing') {
    const wall = turned(moved(top, 0, -7, -hz - 0.4), Math.PI);
    for (const d of [-9, 0, 9]) icon(city, moved(wall, d, 0, 0), 6.5, ICON_CHEVRON_UP, NEON.green, 0);
    glyphLine(city, moved(wall, 0, -7.5, 0), 22, 3.6, 5, NEON.white, 1);
  }
  keepout(city, at(base, 0, 0, 0), Math.hypot(hx, hz) + 3, true);
}

/** The arch over the lip of a jump: tall, hollow, all arrows. Its beam is 11 m above the road. */
export function jumpArch(city: City, p: Place): void {
  const { b } = p;
  const { flat } = city;
  const dl = -(p.left + 2.6);
  const dr = p.right + 2.6;
  for (const [d, color] of [
    [dl, NEON.magenta],
    [dr, NEON.cyan],
  ] as const) {
    flat.extrude(moved(b, d, -8, 0), roundRect(0.85, 0.85, 0.32, 2), 0, 21.5, BODY.steel, { grade: [0.45, 1.05] });
    flat.extrude(moved(b, d, -0.4, 0), roundRect(1.3, 1.3, 0.45, 2), 0, 1.1, BODY.light, { taper: 0.75 });
    flat.withAux([0.1, 3, 0], () => flat.box(b, d - 0.3, d + 0.3, 0.8, 13.2, -0.98, 0.98, color, { neon: true }));
    if (wantsHalo(city)) halo(city, at(b, d, 7, -1.2), 8, color, 0.25);
    for (let k = 0; k < 3; k++)
      icon(city, turned(moved(b, d, 3 + k * 3.2, -1.1), Math.PI), 2.6, ICON_CHEVRON_UP, NEON.amber, k);
  }
  flat.box(b, dl - 0.8, dr + 0.8, 11.4, 13.5, -0.8, 0.8, BODY.dark);
  flat.box(b, dl, dr, 11.1, 11.4, -0.5, 0.5, NEON.amber, { neon: true });
  const banner = turned(moved(b, 0, 15.4, 0), Math.PI);
  glyphLine(city, banner, (dr - dl) * 0.6, 3, 4, NEON.white, 0);
  icon(city, moved(banner, -(dr - dl) * 0.42, 0, 0), 3, ICON_RING, NEON.magenta, 1);
  icon(city, moved(banner, (dr - dl) * 0.42, 0, 0), 3, ICON_RING, NEON.cyan, 1);
}

/**
 * A free-standing hologram: a picture of scan lines hanging in the rain over a projector bar on a
 * mast, with the cone of the projector's light under it. The basis origin is the middle of the
 * picture and +f is the way it faces. Each one shows lettering with a ticker, or a picture that
 * moves: an eye that blinks, a drink that fills, arrows that run.
 */
export function hologramBillboard(city: City, b: Basis, width = 16, height = 8): void {
  const { flat, rng } = city;
  const color = NEON_LIST[rng.int(3)]!;
  const group = 60 + rng.int(40);
  const foot = at(b, 0, -height / 2 - 1.6, 0);
  const mast = uprightBasis(foot, b.f);
  const drop = foot[1] - city.floorY;
  // mast: a tapered column with a collar, a yoke and the projector bar with its lenses
  flat.extrude(moved(mast, 0, -drop, 0), polygon(1.5, 6), 0, drop - 1.2, BODY.steel, { taper: 0.55, grade: [0.3, 1] });
  flat.extrude(moved(mast, 0, -4.2, 0), polygon(1.25, 6), 0, 0.6, color, { neon: true, capTop: false });
  flat.extrude(moved(mast, 0, -1.4, 0), polygon(0.8, 6), 0, 1.2, BODY.light, { taper: 1.9 });
  const bar: Basis = { o: at(b, -width / 2, -height / 2 - 1.1, 0), r: b.f, u: b.r, f: b.u };
  flat.extrude(bar, roundRect(0.95, 0.55, 0.3, 2), 0, width, BODY.dark, { capBottom: true, grade: [1, 1] });
  const lenses = 5;
  for (let k = 0; k < lenses; k++)
    flat.withAux([k / lenses, 3, 0], () =>
      flat.ball(moved(b, (k - (lenses - 1) / 2) * (width / lenses), -height / 2 - 0.62, 0), 0.42, 6, 2, color, {
        neon: true,
        dome: true,
      }),
    );
  // the cone of light from the bar up into the picture
  const cone = scaled(color, 1 / 1.7);
  beam(
    city,
    at(b, -width * 0.42, -height / 2 - 0.5, 0.05),
    at(b, width * 0.42, -height / 2 - 0.5, 0.05),
    at(b, width * 0.52, height * 0.45, 0.05),
    at(b, -width * 0.52, height * 0.45, 0.05),
    cone,
    0.2,
  );
  pictogram(city, b, width, height, 8, scaled(color, 0.55), group);
  const kind = rng.weighted([2, 1, 1, 1]);
  if (kind === 0) {
    glyphLine(city, moved(b, 0, height * 0.15, 0.1), width * 0.84, height * 0.46, 3 + rng.int(2), NEON.white, group, 4);
    glyphLine(city, moved(b, -width * 0.1, -height * 0.27, 0.1), width * 0.6, height * 0.17, 6, color, group, 3, 0.7);
    icon(
      city,
      moved(b, width * 0.36, -height * 0.27, 0.1),
      height * 0.24,
      rng.pick([ICON_RING, ICON_ARROW_DOWN]),
      NEON.amber,
      group,
      false,
      4,
    );
  } else {
    const size = height * 0.86;
    pictogram(city, moved(b, -width * 0.22, 0, 0.1), size, size, 4 + kind, NEON.white, group);
    glyphLine(city, moved(b, width * 0.22, height * 0.16, 0.1), width * 0.44, height * 0.36, 2, color, group, 4);
    glyphLine(city, moved(b, width * 0.22, -height * 0.22, 0.1), width * 0.44, height * 0.16, 4, NEON.amber, group, 3, 0.9);
  }
  if (wantsHalo(city)) halo(city, at(b, 0, 0, 0.3), width * 1.3, color, 0.16);
  keepout(city, at(b, 0, 0, 0), width / 2 + 3, true);
}
