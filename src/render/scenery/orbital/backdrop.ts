/**
 * What hangs in space around Halo Station: the planet (the star of the sky) with its atmosphere,
 * a cratered moon, the sun's corona and streaks, a comet, ships that come and go on curved paths,
 * a shuttle that docks, worker drones, satellites and the thin lines of their network. Nothing
 * here touches the road.
 */
import { InstancedBufferAttribute, InstancedMesh, Matrix3, Mesh, Quaternion, SphereGeometry, Vector3, type BufferGeometry, type Camera, type Group } from 'three';
import { linear } from '../../core/palette';
import { cross, dot, Geo, mad, mul, norm, sub, vec, type Basis, type RGB, type V } from './geo';
import { C, N, clearance, halo, placeAt, tagS, withFx, type Kit } from './kit';
import { atmosphereMaterial, fxMaterial, moonMaterial, planetMaterial, shipMaterial } from './shaders';

export interface Backdrop {
  update(time: number, camera: Camera): void;
}

/** How much bigger than the track author's figure the planet is drawn, so that its limb stands above the deck's horizon. */
const PLANET_SWELL = 1.38;
const SUN_DISTANCE = 820;
const q = new Quaternion();
const v3 = new Vector3();

const MODEL: Basis = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
/** A basis whose lathe axis runs along the model's +Z (nose), starting at z. */
const alongZ = (z: number, x = 0, y = 0): Basis => ({ o: [x, y, z], x: [1, 0, 0], y: [0, 0, 1], z: [0, 1, 0] });

/** Builds a ship model: paint, lights (aux.x = 1 steady, 2 blinking) and plumes (3). */
function shipGeo(build: (g: Geo, light: (kind: number, phase: number, add: () => void) => void) => void): BufferGeometry {
  const g = new Geo('fx');
  const light = (kind: number, phase: number, add: () => void): void => {
    g.fx = [kind, 0, phase, 0];
    add();
    g.fx = [0, 0, 0, 0];
  };
  build(g, light);
  return g.toGeometry();
}

/** An engine: a bell, a glowing throat and a plume with shock diamonds trailing behind (towards -Z). */
function engine(g: Geo, light: (kind: number, phase: number, add: () => void) => void, x: number, y: number, z: number, r: number, sides: number, glow: RGB, plume: number): void {
  g.lathe(alongZ(z, x, y), [[r * 0.55, 0.4 * r], [r * 0.8, -0.6 * r], [r, -1.8 * r]], sides, C.dark, { foot: 1 });
  g.torus(alongZ(z - 1.8 * r, x, y), r, r * 0.12, sides, 4, C.steel);
  light(1, 0, () => g.disc([x, y, z - 0.9 * r], [0, 0, -1], r * 0.8, sides, glow));
  light(3, 0, () => g.cyl([x, y, z - 1.2 * r], [x, y, z - 1.2 * r - plume], r * 0.8, r * 0.1, sides, glow, false));
}

/** The hauler: a rounded hull carrying a row of coloured cargo pods, a bridge with a visor, two big engines and tail fins. About 42 m. */
function haulerModel(sides: number): BufferGeometry {
  return shipGeo((g, light) => {
    g.rbox(MODEL, -4.2, 4.2, -3, 2.2, -12, 13, 1.6, C.white, C.steel);
    g.rbox(MODEL, -3.2, 3.2, -2.2, 1.6, 13, 19, 1.4, C.steel);
    g.capsule([0, -0.6, 17], [0, -0.6, 20.5], 2.1, sides, C.white);
    // the bridge and its visor
    g.rbox(MODEL, -2.6, 2.6, 2.2, 5.2, 6, 12.5, 1.1, C.mid, C.white);
    light(1, 0, () => g.quad([-2.1, 3.3, 12.56], [2.1, 3.3, 12.56], [1.8, 4.5, 12.1], [-1.8, 4.5, 12.1], N.cyan));
    // cargo pods along the spine
    const paints = [C.orange, C.teal, C.white, C.orange, C.mid];
    for (let i = 0; i < 5; i++) {
      const z = -10.5 + i * 3.3;
      for (const side of [-1, 1]) g.rbox(MODEL, side < 0 ? -6.6 : 4.3, side < 0 ? -4.3 : 6.6, -2.2, 1.4, z, z + 2.9, 0.5, paints[(i + (side < 0 ? 0 : 2)) % 5]!);
    }
    g.rbox(MODEL, -4.6, 4.6, 0.4, 1.3, -11.5, 12, 0.3, C.orange);
    // tail: engine block, fins
    g.rbox(MODEL, -5.4, 5.4, -3.2, 2.6, -17, -12, 1.2, C.mid, C.steel);
    for (const side of [-1, 1]) {
      g.quad([side * 5.2, 0.2, -12.5], [side * 10.5, 2.4, -17.5], [side * 10.5, 2.4, -19.5], [side * 5.2, 0.2, -17], C.orange);
      g.quad([side * 5.2, -0.2, -12.5], [side * 5.2, -0.2, -17], [side * 10.5, 2.0, -19.5], [side * 10.5, 2.0, -17.5], C.steel);
      light(2, side * 0.25, () => g.ball({ o: [side * 10.5, 2.3, -18.5], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.55, 6, side < 0 ? N.red : N.green));
      engine(g, light, side * 3, -0.4, -17, 2.3, sides, N.orange, 15);
    }
    g.quad([0, 2.4, -12.5], [0, 7.4, -17.5], [0, 7.4, -19], [0, 2.4, -16.5], C.white);
    light(2, 0.5, () => g.ball({ o: [0, 7.6, -18.3], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.5, 6, N.white));
    // window rows
    for (const side of [-1, 1]) for (let i = 0; i < 6; i++) light(1, 0, () => g.quad([side * 4.26, 1.5, 13.5 - i * 1.6], [side * 4.26, 1.5, 12.5 - i * 1.6], [side * 4.26, 1.95, 12.5 - i * 1.6], [side * 4.26, 1.95, 13.5 - i * 1.6], N.warm));
  });
}

/** The courier: a teardrop with a hoop wing round its tail, a bubble canopy and one engine. About 14 m. */
function courierModel(sides: number): BufferGeometry {
  return shipGeo((g, light) => {
    g.lathe(alongZ(-6), [[0.9, 0], [1.9, 1.5], [2.3, 5], [2.0, 8.5], [1.2, 11.5], [0.25, 13.5]], sides, C.white, { foot: 1, tones: [C.mid, C.white, C.white, C.teal, C.white, C.orange] });
    light(1, 0, () => g.ball({ o: [0, 1.5, 3.2], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 1.35, sides, N.cyan, 1.1, 0.8));
    g.torus(alongZ(-4.2), 4.6, 0.42, sides * 2, 5, C.orange);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.quad([c * 1.8, s * 1.8, -2.2], [c * 4.5, s * 4.5, -3.6], [c * 4.5, s * 4.5, -4.9], [c * 1.5, s * 1.5, -5.6], C.steel);
      light(2, i * 0.33, () => g.ball({ o: [c * 5.1, s * 5.1, -4.2], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.36, 6, i === 0 ? N.white : i === 1 ? N.red : N.green));
    }
    engine(g, light, 0, 0, -6, 1.5, sides, N.cyan, 9);
  });
}

/** The tanker: two big fuel balls on a spine, a cab in front, four small engines. About 30 m. */
function tankerModel(sides: number): BufferGeometry {
  return shipGeo((g, light) => {
    for (const [z, paint] of [[-5.5, C.white], [5, C.orange]] as const) {
      g.ball({ o: [0, 0, z], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 4.8, sides, paint, 4.8, 0.7);
      g.torus(alongZ(z), 4.9, 0.4, sides, 4, C.dark);
    }
    g.cyl([0, 0, -12], [0, 0, 11], 1.5, 1.5, 8, C.steel, false);
    g.rbox(MODEL, -2.4, 2.4, -1.6, 2.2, 10.5, 15.5, 1, C.mid, C.white);
    light(1, 0, () => g.quad([-1.8, 0.6, 15.56], [1.8, 0.6, 15.56], [1.5, 1.6, 15.3], [-1.5, 1.6, 15.3], N.warm));
    g.rbox(MODEL, -3.4, 3.4, -3.4, 3.4, -14.5, -11, 0.9, C.dark, C.mid);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) engine(g, light, sx * 2, sy * 2, -14.5, 1.15, Math.max(6, sides - 4), N.blue, 8);
    for (const side of [-1, 1]) {
      g.quad([side * 1.5, 0, -1.8], [side * 9, 0, -1.8], [side * 9, 0, 1.8], [side * 1.5, 0, 1.8], C.solar);
      light(2, side * 0.2 + 0.1, () => g.ball({ o: [side * 9.3, 0, 0], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.45, 6, side < 0 ? N.red : N.green));
    }
  });
}

/** A worker drone: a round body in a hoop, one big eye, a grabber and two blinking lights. About 2 m. */
function droneModel(): BufferGeometry {
  return shipGeo((g, light) => {
    g.ball(MODEL, 0.8, 8, C.orange, 0.7, 0.7);
    g.torus(MODEL, 1.15, 0.14, 10, 4, C.white);
    light(1, 0, () => g.ball({ o: [0, 0.1, 0.62], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.34, 6, N.cyan));
    g.cyl([0, -0.5, 0.2], [0, -1.3, 0.5], 0.1, 0.07, 5, C.steel, false);
    g.box(MODEL, -0.3, 0.3, -1.45, -1.25, 0.3, 0.7, C.dark);
    light(2, 0, () => g.ball({ o: [-1.15, 0.05, 0], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.16, 5, N.red));
    light(2, 0.5, () => g.ball({ o: [1.15, 0.05, 0], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.16, 5, N.green));
    light(3, 0, () => g.cyl([0, 0, -0.7], [0, 0, -2.1], 0.3, 0.04, 6, N.cyan, false));
  });
}

/** A satellite: a capsule bus, two framed solar wings, a dish and a blinking lamp. About 22 m across. */
function satelliteModel(sides: number): BufferGeometry {
  return shipGeo((g, light) => {
    g.capsule([0, 0, -2.2], [0, 0, 2.2], 1.7, sides, C.white);
    g.torus(alongZ(0), 1.78, 0.2, sides, 4, C.orange);
    for (const side of [-1, 1]) {
      g.cyl([side * 1.6, 0, 0], [side * 3.2, 0, 0], 0.2, 0.2, 5, C.steel, false);
      g.box(MODEL, side < 0 ? -11.2 : 3.2, side < 0 ? -3.2 : 11.2, -0.12, 0.12, -2, 2, C.solar);
      for (const z of [-2.1, 2.1]) g.box(MODEL, side < 0 ? -11.3 : 3.1, side < 0 ? -3.1 : 11.3, -0.18, 0.18, z - 0.12, z + 0.12, C.white);
      light(1, 0, () => g.quad([side * 3.3, 0.14, -0.1], [side * 11.1, 0.14, -0.1], [side * 11.1, 0.14, 0.1], [side * 3.3, 0.14, 0.1], N.blue));
    }
    g.lathe({ o: [0, 1.6, 0], x: MODEL.x, y: MODEL.y, z: MODEL.z }, [[0.3, 0], [1.6, 0.5], [2.6, 1.3], [3.1, 2.1]], sides, C.white, { foot: 0.8 });
    g.cyl([0, 1.6, 0], [0, 4.2, 0], 0.08, 0.08, 4, C.steel, false);
    light(2, 0.3, () => g.ball({ o: [0, 4.3, 0], x: MODEL.x, y: MODEL.y, z: MODEL.z }, 0.3, 5, N.orange));
  });
}

/** A path round the station: an ellipse (centre, two half axes), or a berth run from far out, to a stop, and away again. */
interface Flight {
  kind: 'orbit' | 'berth' | 'still' | 'hover';
  c: V;
  a: V;
  b: V;
  /** Where "up" is for the hull. */
  up: V;
  rate: number;
  phase: number;
  scale: number;
}

interface Fleet {
  mesh: InstancedMesh;
  flights: Flight[];
  thrust: InstancedBufferAttribute;
}

export interface Docked {
  pos: V;
  dir: V;
  up: V;
  scale: number;
}

export function buildBackdrop(kit: Kit, group: Group, docked: readonly Docked[]): Backdrop {
  const { track, rng: base, quality, fx } = kit;
  const rng = base.fork();
  const low = quality === 'low';
  const sunDir: V = [fx.sun.x, fx.sun.y, fx.sun.z];
  const start = placeAt(track, 0, track.startS);
  const east = vec(start.right);
  const north = vec(start.fwd);
  const up = kit.deckN;
  // the middle of the lap, so the traffic circles the whole station
  let mid: V = [0, 0, 0];
  for (let i = 0; i < track.main.n; i += 8) mid = mad(mid, [track.main.pos[i * 3]!, track.main.pos[i * 3 + 1]!, track.main.pos[i * 3 + 2]!], 8 / track.main.n);

  // ---- planet -------------------------------------------------------------------------------
  const prop = track.props.find((p) => p.kind === 'planet');
  const centre: V = prop ? vec(prop.pos) : mad(mad(kit.deckO, kit.deckN, -650), north, 700);
  const radius = (prop && prop.scale > 10 ? prop.scale : 520) * PLANET_SWELL;
  const toStation = norm(sub(mid, centre));
  // Only the cap that faces the station is ever seen, so only that is built, and built finely:
  // the limb is a long smooth curve on the screen.
  const around = low ? 72 : quality === 'medium' ? 96 : 128;
  const cap = new SphereGeometry(radius, around, low ? 14 : 22, 0, Math.PI * 2, 0, 1.3);
  cap.deleteAttribute('uv');
  const centre3 = new Vector3(centre[0], centre[1], centre[2]);
  // the pole leans away from the sun, so the aurora ring shows on the dark side of the limb
  const awaySun = norm(sub(mul(toStation, dot(sunDir, toStation)), sunDir));
  const pole = norm(mad(mul(toStation, Math.cos(0.62)), awaySun, Math.sin(0.62)));
  const ex = norm(cross(pole, toStation));
  const ez = cross(ex, pole);
  const frame = new Matrix3().set(ex[0], ex[1], ex[2], pole[0], pole[1], pole[2], ez[0], ez[1], ez[2]);
  const planet = new Mesh(cap, planetMaterial(fx, centre3, frame));
  planet.name = 'planet';
  planet.position.copy(centre3);
  planet.quaternion.setFromUnitVectors(v3.set(0, 1, 0), new Vector3(toStation[0], toStation[1], toStation[2]));
  planet.updateMatrix();
  planet.matrixAutoUpdate = false;
  planet.frustumCulled = false;
  group.add(planet);

  // the air beyond the limb: only the band of the shell that can show past the planet's edge
  const shell = radius * 1.05;
  const band = new SphereGeometry(shell, around, 6, 0, Math.PI * 2, 0.3, 1.12);
  band.deleteAttribute('uv');
  band.deleteAttribute('normal');
  const air = new Mesh(band, atmosphereMaterial(fx, centre3, radius, shell));
  air.name = 'planet-atmosphere';
  air.position.copy(centre3);
  air.quaternion.copy(planet.quaternion);
  air.updateMatrix();
  air.matrixAutoUpdate = false;
  air.frustumCulled = false;
  air.renderOrder = 1;
  group.add(air);

  // ---- moon ---------------------------------------------------------------------------------
  const moon = new Mesh(new SphereGeometry(105, low ? 20 : 32, low ? 12 : 20), moonMaterial(fx));
  moon.geometry.deleteAttribute('uv');
  moon.name = 'moon';
  // away from the planet and away from the sun, a little above the deck
  const side = norm(cross(kit.deckN, sunDir));
  const away = norm(mad(mad(mul(sub(kit.deckO, centre), 1 / 1200), side, 0.9), kit.deckN, 0.25));
  moon.position.set(kit.deckO[0] + away[0] * 1150, kit.deckO[1] + away[1] * 1150, kit.deckO[2] + away[2] * 1150);
  moon.updateMatrix();
  moon.matrixAutoUpdate = false;
  group.add(moon);

  // ---- sun: a hot core, a corona whose rays turn, and lens streaks (cards, not a pass) ----------
  const flare = new Geo('fx', true);
  const card = (w: number, h: number, angle: number, c: RGB, kind = 0): void => {
    const cx = Math.cos(angle);
    const sx = Math.sin(angle);
    const p = (x: number, y: number): V => [x * cx - y * sx, x * sx + y * cx, 0];
    flare.fx = [kind, 0, 0, 0];
    flare.quad(p(-w, -h), p(w, -h), p(w, h), p(-w, h), c);
  };
  // a tight halo: a wide one would wash the black sky brown
  card(150, 150, 0, linear(0xffd9a0, 0.55), 8);
  card(90, 90, 0, linear(0xfff4dc, 0.9));
  card(44, 44, 0, linear(0xffffff, 2.6));
  card(480, 9, 0, linear(0xffc27a, 0.9));
  card(270, 6, Math.PI / 2, linear(0x9fd8ff, 0.7));
  if (!low) {
    card(210, 4, Math.PI / 4, linear(0xffe2b0, 0.5));
    card(210, 4, -Math.PI / 4, linear(0xffe2b0, 0.5));
  }
  const sun = new Mesh(flare.toGeometry(), fxMaterial(fx));
  sun.name = 'sun-flare';
  sun.renderOrder = 3;
  sun.frustumCulled = false;
  sun.position.set(sunDir[0] * SUN_DISTANCE, sunDir[1] * SUN_DISTANCE, sunDir[2] * SUN_DISTANCE);
  group.add(sun);

  // ---- a distant comet: a bright head and a tail blown away from the sun ----------------------
  {
    const out = norm(mad(mad(mul(north, -0.55), east, 0.7), up, 0.5));
    const head = mad(mid, out, 1250);
    const tail = norm(sub(mul(out, dot(sunDir, out)), sunDir));
    const wide = norm(cross(out, tail));
    const g = kit.field;
    withFx(g, [4, 0, 0, 0], () => {
      const a = mad(head, wide, -16);
      const b = mad(head, wide, 16);
      g.quad(a, mad(mad(head, tail, 330), wide, -60), mad(mad(head, tail, 330), wide, 60), b, linear(0x9fd8ff, 0.55), [0, 0, 1, 1]);
      g.quad(mad(head, wide, -7), mad(mad(head, tail, 420), wide, 4), mad(mad(head, tail, 420), wide, 26), mad(head, wide, 7), linear(0xe8f4ff, 0.6), [0, 0, 1, 1]);
    });
    halo(kit, head, 58, linear(0xdff2ff, 3), { always: true });
  }

  // ---- ships ----------------------------------------------------------------------------------
  const sides = low ? 8 : quality === 'medium' ? 10 : 12;
  const material = shipMaterial(fx);
  const fleets: Fleet[] = [];
  const fleet = (name: string, model: BufferGeometry, flights: Flight[]): void => {
    const mesh = new InstancedMesh(model, material, Math.max(1, flights.length));
    mesh.name = name;
    mesh.count = flights.length;
    mesh.frustumCulled = false;
    const thrust = new InstancedBufferAttribute(new Float32Array(Math.max(1, flights.length) * 2), 2);
    flights.forEach((f, i) => thrust.setXY(i, f.kind === 'still' ? 0 : 1, f.phase));
    model.setAttribute('iThrust', thrust);
    group.add(mesh);
    fleets.push({ mesh, flights, thrust });
  };
  /** A tilted ellipse round the middle of the station. */
  const orbit = (dist: number, scale: number, rate: number): Flight => {
    const azimuth = rng.range(0, Math.PI * 2);
    const tilt = rng.range(-0.35, 0.35);
    const a = norm(mad(mad(mul(east, Math.cos(azimuth)), north, Math.sin(azimuth)), up, tilt));
    const b = norm(cross(up, a));
    const lift = rng.range(-40, 130);
    return { kind: 'orbit', c: mad(mid, up, lift), a: mul(a, dist), b: mul(b, dist * rng.range(0.6, 0.95)), up, rate: (rng.chance(0.5) ? 1 : -1) * rate, phase: rng.next(), scale };
  };
  const nearEnough = (f: Flight): boolean => {
    // an orbit must stay well clear of everything built: check it all the way round
    for (let k = 0; k < 24; k++) {
      const t = (k / 24) * Math.PI * 2;
      const p = mad(mad(f.c, f.a, Math.cos(t)), f.b, Math.sin(t));
      if (clearance(kit, p, 90, 90) < 60 + f.scale * 22) return false;
    }
    return true;
  };
  const haulers: Flight[] = [];
  const want = low ? 3 : Math.round(10 * kit.density);
  for (let i = 0; i < want * 3 && haulers.length < want; i++) {
    const f = orbit(rng.range(230, 600), rng.range(0.8, 2.2), rng.range(0.004, 0.009));
    // quantised so the wrapped clock closes every loop
    f.rate = Math.round(f.rate * 1000) / 1000;
    if (nearEnough(f)) haulers.push(f);
  }
  // close traffic beside the glass tube: something to watch through the glass
  const gIn = tagS(track, 'glassIn');
  const gOut = tagS(track, 'glassOut');
  if (gIn !== null && gOut !== null) {
    const a0 = vec(placeAt(track, 0, gIn).pos);
    const b0 = vec(placeAt(track, 0, gOut).pos);
    const dir = norm(sub(b0, a0));
    let outward = norm(cross(dir, up));
    if (dot(outward, sub(a0, mid)) < 0) outward = mul(outward, -1);
    const n = low ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const c = mad(mad(mad(a0, dir, 50), outward, 150 + i * 40), up, -14 + i * 20);
      haulers.push({ kind: 'orbit', c, a: mul(dir, 260), b: mul(outward, 75 + i * 10), up, rate: i === 0 ? 0.011 : -0.008, phase: 0.2 + i * 0.4, scale: 0.6 + i * 0.25 });
    }
  }
  for (const d of docked) haulers.push({ kind: 'still', c: d.pos, a: d.dir, b: d.dir, up: d.up, rate: 0, phase: 0, scale: d.scale });
  fleet('ships', haulerModel(sides), haulers);

  const tankers: Flight[] = [];
  const wantT = low ? 2 : Math.round(5 * kit.density);
  for (let i = 0; i < wantT * 3 && tankers.length < wantT; i++) {
    const f = orbit(rng.range(210, 480), rng.range(0.9, 1.8), rng.range(0.005, 0.011));
    f.rate = Math.round(f.rate * 1000) / 1000;
    if (nearEnough(f)) tankers.push(f);
  }
  if (tankers.length > 0) fleet('tankers', tankerModel(sides), tankers);

  // couriers: quick ones on tight loops, and one that comes in to a berth, waits and leaves
  const couriers: Flight[] = [];
  const wantC = low ? 2 : Math.round(7 * kit.density);
  for (let i = 0; i < wantC * 3 && couriers.length < wantC; i++) {
    const f = orbit(rng.range(170, 330), rng.range(0.9, 1.6), rng.range(0.012, 0.022));
    f.rate = Math.round(f.rate * 1000) / 1000;
    if (nearEnough(f)) couriers.push(f);
  }
  for (const d of docked) {
    // the berth on the other side of the docking arm from the moored hauler
    const berth = mad(mad(d.pos, d.dir, -52), d.up, 9);
    const inDir = norm(mad(d.dir, d.up, 0.25));
    if (clearance(kit, berth, 60, 60) > 20) couriers.push({ kind: 'berth', c: berth, a: inDir, b: norm(cross(d.up, inDir)), up: d.up, rate: 0.025, phase: 0.1, scale: 1.3 });
  }
  if (couriers.length > 0) fleet('couriers', courierModel(sides), couriers);

  // ---- satellites and the lines of their network -----------------------------------------------
  const satCount = low ? 3 : Math.round(9 * kit.density);
  const sats: Flight[] = [];
  for (let i = 0; i < satCount * 6 && sats.length < satCount; i++) {
    const azimuth = rng.range(0, Math.PI * 2);
    const out = norm(mad(mad(mul(east, Math.cos(azimuth)), north, Math.sin(azimuth)), up, rng.range(0.15, 1.1)));
    const p = mad(mid, out, rng.range(150, 330));
    let near = Infinity;
    for (let k = 0; k < track.main.n; k += 6) near = Math.min(near, Math.hypot(p[0] - track.main.pos[k * 3]!, p[1] - track.main.pos[k * 3 + 1]!, p[2] - track.main.pos[k * 3 + 2]!));
    if (near < 70) continue;
    sats.push({ kind: 'hover', c: p, a: norm([rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]), b: up, up, rate: Math.round(rng.range(0.008, 0.024) * 1000) / 1000, phase: rng.next(), scale: rng.range(0.8, 1.7) });
  }
  if (sats.length > 0) fleet('satellites', satelliteModel(8), sats);
  if (!low && sats.length > 2) {
    const g = kit.field;
    withFx(g, [9, 26, 0.5, 0], () => {
      for (let i = 0; i < sats.length; i++) {
        const a = sats[i]!.c;
        const b = sats[(i + 1) % sats.length]!.c;
        const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (l > 420) continue;
        const dir = norm(sub(b, a));
        const w1 = norm(cross(dir, up));
        const w2 = cross(dir, w1);
        for (const w of [w1, w2]) g.quad(mad(a, w, -0.45), mad(b, w, -0.45), mad(b, w, 0.45), mad(a, w, 0.45), linear(0x7fd8ff, 0.5), [0, 0, l, 1]);
      }
    });
  }

  // ---- worker drones: they hover round the big structures, well away from the road -------------
  const drones: Flight[] = [];
  const wantD = low ? 6 : Math.round(20 * kit.density);
  for (let i = 0; i < wantD * 8 && drones.length < wantD; i++) {
    const k = rng.int(track.main.n);
    const road: V = [track.main.pos[k * 3]!, track.main.pos[k * 3 + 1]!, track.main.pos[k * 3 + 2]!];
    const rUp: V = [track.main.up[k * 3]!, track.main.up[k * 3 + 1]!, track.main.up[k * 3 + 2]!];
    const rRight: V = [track.main.right[k * 3]!, track.main.right[k * 3 + 1]!, track.main.right[k * 3 + 2]!];
    const c = mad(mad(road, rRight, (rng.chance(0.5) ? -1 : 1) * rng.range(13, 30)), rUp, rng.range(5, 13));
    const r = rng.range(2.5, 5);
    if (clearance(kit, c, 30, 30) < r + 4.5) continue;
    const a = norm(cross(rUp, [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)]));
    drones.push({ kind: 'orbit', c, a: mul(a, r), b: mul(norm(cross(rUp, a)), r * 0.7), up: rUp, rate: Math.round(rng.range(0.05, 0.11) * 1000) / 1000, phase: rng.next(), scale: rng.range(0.8, 1.3) });
  }
  if (drones.length > 0) fleet('drones', droneModel(), drones);

  /** Writes one instance: columns x, y, z (scaled) and the position, with no allocation. */
  const write = (m: Float32Array, i: number, px: number, py: number, pz: number, zx: number, zy: number, zz: number, u: V, scale: number): void => {
    // x = up x z, y = z x x
    let xx = u[1] * zz - u[2] * zy;
    let xy = u[2] * zx - u[0] * zz;
    let xz = u[0] * zy - u[1] * zx;
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl;
    xy /= xl;
    xz /= xl;
    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;
    const o = i * 16;
    m[o] = xx * scale;
    m[o + 1] = xy * scale;
    m[o + 2] = xz * scale;
    m[o + 3] = 0;
    m[o + 4] = yx * scale;
    m[o + 5] = yy * scale;
    m[o + 6] = yz * scale;
    m[o + 7] = 0;
    m[o + 8] = zx * scale;
    m[o + 9] = zy * scale;
    m[o + 10] = zz * scale;
    m[o + 11] = 0;
    m[o + 12] = px;
    m[o + 13] = py;
    m[o + 14] = pz;
    m[o + 15] = 1;
  };

  const turned: [number, number, number] = [0, 1, 0];
  /** Moves every ship along its path. */
  const drift = (time: number): void => {
    for (let fi = 0; fi < fleets.length; fi++) {
      const { mesh, flights, thrust } = fleets[fi]!;
      const m = mesh.instanceMatrix.array as Float32Array;
      let thrustChanged = false;
      for (let i = 0; i < flights.length; i++) {
        const f = flights[i]!;
        if (f.kind === 'orbit') {
          const t = (f.phase + time * f.rate) * Math.PI * 2;
          const cs = Math.cos(t);
          const sn = Math.sin(t);
          const dir = f.rate < 0 ? -1 : 1;
          let zx = (-f.a[0] * sn + f.b[0] * cs) * dir;
          let zy = (-f.a[1] * sn + f.b[1] * cs) * dir;
          let zz = (-f.a[2] * sn + f.b[2] * cs) * dir;
          const zl = Math.hypot(zx, zy, zz) || 1;
          zx /= zl;
          zy /= zl;
          zz /= zl;
          write(m, i, f.c[0] + f.a[0] * cs + f.b[0] * sn, f.c[1] + f.a[1] * cs + f.b[1] * sn, f.c[2] + f.a[2] * cs + f.b[2] * sn, zx, zy, zz, f.up, f.scale);
        } else if (f.kind === 'berth') {
          // in from far out along a curve, slower and slower; a wait at the berth; then away
          const u = (((f.phase + time * f.rate) % 1) + 1) % 1;
          let along: number;
          let burn: number;
          if (u < 0.42) {
            const k = 1 - u / 0.42;
            along = -k * k * k * 520;
            burn = 0.25 + 0.75 * k;
          } else if (u < 0.58) {
            along = 0;
            burn = 0;
          } else {
            const k = (u - 0.58) / 0.42;
            along = k * k * k * 520;
            burn = 0.3 + 0.7 * k;
          }
          // the curve: the further out, the further it swings to the side
          const swing = (along * along) / 1500;
          const slope = (2 * along) / 1500;
          let zx = f.a[0] + f.b[0] * slope;
          let zy = f.a[1] + f.b[1] * slope;
          let zz = f.a[2] + f.b[2] * slope;
          const zl = Math.hypot(zx, zy, zz) || 1;
          zx /= zl;
          zy /= zl;
          zz /= zl;
          write(m, i, f.c[0] + f.a[0] * along + f.b[0] * swing, f.c[1] + f.a[1] * along + f.b[1] * swing, f.c[2] + f.a[2] * along + f.b[2] * swing, zx, zy, zz, f.up, f.scale);
          thrust.setX(i, burn);
          thrustChanged = true;
        } else if (f.kind === 'hover') {
          q.setFromAxisAngle(v3.set(f.a[0], f.a[1], f.a[2]), (f.phase + time * f.rate) * Math.PI * 2);
          v3.set(0, 0, 1).applyQuaternion(q);
          const zx = v3.x;
          const zy = v3.y;
          const zz = v3.z;
          v3.set(0, 1, 0).applyQuaternion(q);
          turned[0] = v3.x;
          turned[1] = v3.y;
          turned[2] = v3.z;
          write(m, i, f.c[0], f.c[1], f.c[2], zx, zy, zz, turned, f.scale);
        } else {
          write(m, i, f.c[0], f.c[1], f.c[2], f.a[0], f.a[1], f.a[2], f.up, f.scale);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (thrustChanged) thrust.needsUpdate = true;
    }
  };
  drift(0);

  return {
    update(time, camera) {
      sun.position.set(camera.position.x + sunDir[0] * SUN_DISTANCE, camera.position.y + sunDir[1] * SUN_DISTANCE, camera.position.z + sunDir[2] * SUN_DISTANCE);
      sun.quaternion.copy(camera.quaternion);
      drift(time);
    },
  };
}
