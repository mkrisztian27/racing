/**
 * What hangs in space around Halo Station: the planet with its atmosphere and clouds, a moon, the
 * sun's flare, and ships and satellites drifting past. Nothing here touches the road.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
  type Camera,
  type DataTexture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { linear, PALETTES } from '../../core/palette';
import { cross, dot, Geo, mad, mul, norm, sub, vec, type RGB, type V } from './geo';
import { C, N, tagS, placeAt, type Kit } from './kit';
import { cloudTexture, glowTexture, planetTexture, rimTexture, RIM_EDGE } from './textures';

export interface Backdrop {
  update(time: number, camera: Camera): void;
}

const SUN_DISTANCE = 820;
const m4 = new Matrix4();
const q = new Quaternion();
const v3 = new Vector3();

/** A Three.js primitive moved into place and painted one colour, ready to merge into a model. */
function part(g: BufferGeometry, color: RGB, x: number, y: number, z: number, glow = false): BufferGeometry {
  g.translate(x, y, z);
  const n = g.getAttribute('normal');
  const colors = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    // models are drawn unlit: a fixed "light from above and ahead" is baked in, glow is left alone
    const k = glow ? 1 : 0.4 + 0.6 * Math.max(0, n.getX(i) * 0.3 + n.getY(i) * 0.82 + n.getZ(i) * 0.48);
    colors.set([color[0] * k, color[1] * k, color[2] * k], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  for (const p of parts) p.dispose();
  return g;
}

/** A chunky freighter, nose towards +Z, about 40 m long. */
function freighterModel(): BufferGeometry {
  const engine = new CylinderGeometry(2.4, 3.0, 5, 8);
  engine.rotateX(Math.PI / 2);
  const flare = new CylinderGeometry(2.0, 2.0, 0.5, 8);
  flare.rotateX(Math.PI / 2);
  return merged([
    part(new BoxGeometry(9, 6, 26), C.white, 0, 0, 0),
    part(new BoxGeometry(10.5, 2, 14), C.mid, 0, -3.6, -2),
    part(new BoxGeometry(6, 4, 8), C.steel, 0, 4.4, 9),
    part(new BoxGeometry(6.2, 1.2, 3), N.cyan, 0, 5, 12.6, true),
    part(new BoxGeometry(9.3, 1.1, 18), C.orange, 0, 1.2, -1),
    part(new BoxGeometry(16, 1, 6), C.steel, 0, 0, -9),
    part(new BoxGeometry(11, 5, 4), C.mid, 0, 0, -13.5),
    part(engine, C.steel, -3.1, 0, -16.5),
    part(engine.clone(), C.steel, 3.1, 0, -16.5),
    part(flare, N.orange, -3.1, 0, -19.1, true),
    part(flare.clone(), N.orange, 3.1, 0, -19.1, true),
    part(new BoxGeometry(0.8, 0.8, 0.8), N.red, 0, 7, -10, true),
  ]);
}

/** A satellite: a bus, two solar wings and a dish. About 22 m across. */
function satelliteModel(): BufferGeometry {
  const dish = new CylinderGeometry(3.2, 0.6, 1.6, 10);
  return merged([
    part(new BoxGeometry(3.4, 3.4, 4.6), C.white, 0, 0, 0),
    part(new BoxGeometry(8.5, 0.25, 3.6), C.solar, -6.4, 0, 0),
    part(new BoxGeometry(8.5, 0.25, 3.6), C.solar, 6.4, 0, 0),
    part(new BoxGeometry(8.7, 0.3, 0.3), N.cyan, -6.4, 0, 1.9, true),
    part(new BoxGeometry(8.7, 0.3, 0.3), N.cyan, 6.4, 0, 1.9, true),
    part(dish, C.steel, 0, 2.6, 0),
    part(new BoxGeometry(0.7, 0.7, 0.7), N.orange, 0, -2, 2.4, true),
  ]);
}

interface Lane {
  from: V;
  dir: V;
  length: number;
  speed: number;
  phase: number;
}

/** A ship that does not move: moored at a docking arm. */
export interface Docked {
  pos: V;
  dir: V;
  up: V;
  scale: number;
}

export function buildBackdrop(kit: Kit, group: Group, textures: DataTexture[], docked: readonly Docked[]): Backdrop {
  const { track, rng: base, quality } = kit;
  const rng = base.fork();
  const sunDir = norm(PALETTES.orbital.sunDir);

  // ---- planet -------------------------------------------------------------------------------
  const prop = track.props.find((p) => p.kind === 'planet');
  const centre: V = prop ? vec(prop.pos) : mad(mad(kit.deckO, kit.deckN, -650), [0, 0, -1], 700);
  const radius = prop && prop.scale > 10 ? prop.scale : 520;
  const detail = quality === 'low' ? 28 : 44;
  const sphere = new SphereGeometry(radius, detail, Math.round(detail * 0.6));
  // Day and night are painted into vertex colours on a sphere that stays put (the lights in the
  // scene follow the camera's up, so a lit material would flicker inside the ring); the planet
  // turns by sliding its texture instead.
  const tilt = new Quaternion().setFromAxisAngle(v3.set(0.35, 0, 0.94).normalize(), 0.5);
  const normals = sphere.getAttribute('normal');
  const shadeAttr = new Float32Array(normals.count * 3);
  for (let i = 0; i < normals.count; i++) {
    v3.fromBufferAttribute(normals, i).applyQuaternion(tilt);
    const d = v3.x * sunDir[0] + v3.y * sunDir[1] + v3.z * sunDir[2];
    const k = 0.12 + 0.95 * Math.max(0, Math.min(1, d * 1.5 + 0.5));
    shadeAttr.set([k, k, k * 1.04 + 0.03], i * 3);
  }
  sphere.setAttribute('color', new BufferAttribute(shadeAttr, 3));
  const surface = planetTexture(rng, quality === 'low');
  textures.push(surface);
  const planet = new Mesh(sphere, new MeshBasicMaterial({ map: surface, vertexColors: true, fog: false }));
  planet.name = 'planet';
  planet.position.set(centre[0], centre[1], centre[2]);
  // tip the pole away from world up so the cloud bands cross the view at a slant
  planet.quaternion.copy(tilt);
  planet.updateMatrix();
  planet.matrixAutoUpdate = false;
  group.add(planet);

  let clouds: DataTexture | null = null;
  if (quality !== 'low') {
    clouds = cloudTexture(rng);
    textures.push(clouds);
    const shell = new Mesh(sphere, new MeshBasicMaterial({ map: clouds, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
    shell.name = 'planet-clouds';
    shell.position.copy(planet.position);
    shell.quaternion.copy(planet.quaternion);
    shell.scale.setScalar(1.012);
    shell.updateMatrix();
    shell.matrixAutoUpdate = false;
    shell.renderOrder = 1;
    group.add(shell);
  }

  const rimMap = rimTexture();
  const glowMap = glowTexture();
  textures.push(rimMap, glowMap);
  const glowMaterial = (map: DataTexture): MeshBasicMaterial => new MeshBasicMaterial({ map, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: DoubleSide });
  const rim = new Mesh(new PlaneGeometry(2, 2), glowMaterial(rimMap));
  rim.geometry.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(0.95), 3));
  rim.name = 'planet-atmosphere';
  rim.renderOrder = 2;
  rim.frustumCulled = false;
  // both sprites are re-aimed at the camera every frame; until the first frame they sit out in space
  rim.position.copy(planet.position);
  rim.scale.setScalar(radius);
  group.add(rim);

  // ---- moon ---------------------------------------------------------------------------------
  const moonGeo = new SphereGeometry(105, 22, 14);
  const mn = moonGeo.getAttribute('normal');
  const moonShade = new Float32Array(mn.count * 3);
  const moonTint = linear(0xb9c4d8);
  for (let i = 0; i < mn.count; i++) {
    const nx = mn.getX(i);
    const ny = mn.getY(i);
    const nz = mn.getZ(i);
    const d = nx * sunDir[0] + ny * sunDir[1] + nz * sunDir[2];
    // flat grey "seas" so it reads as a moon and not as a lamp
    const sea = Math.sin(nx * 6 + 1) * Math.sin(ny * 7 + 2) * Math.sin(nz * 5 + 0.5) > 0.22 ? 0.72 : 1;
    const k = (0.06 + 0.8 * Math.max(0, Math.min(1, d * 2 + 0.25))) * sea;
    moonShade.set([moonTint[0] * k, moonTint[1] * k, moonTint[2] * k], i * 3);
  }
  moonGeo.setAttribute('color', new BufferAttribute(moonShade, 3));
  const flat = new MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false });
  const moon = new Mesh(moonGeo, flat);
  moon.name = 'moon';
  // away from the planet and away from the sun, a little above the deck
  const side = norm(cross(kit.deckN, sunDir));
  const away = norm(mad(mad(mul(sub(kit.deckO, centre), 1 / 1200), side, 0.9), kit.deckN, 0.25));
  moon.position.set(kit.deckO[0] + away[0] * 1150, kit.deckO[1] + away[1] * 1150, kit.deckO[2] + away[2] * 1150);
  moon.updateMatrix();
  moon.matrixAutoUpdate = false;
  group.add(moon);

  // ---- sun flare ----------------------------------------------------------------------------
  const flare = new Geo();
  const streak = (w: number, h: number, angle: number, c: RGB): void => {
    const cx = Math.cos(angle);
    const sx = Math.sin(angle);
    const p = (x: number, y: number): V => [x * cx - y * sx, x * sx + y * cx, 0];
    flare.quad(p(-w, -h), p(w, -h), p(w, h), p(-w, h), c);
  };
  // a tight halo: a wide one would wash the black sky brown
  streak(95, 95, 0, linear(0xfff4dc, 0.9));
  streak(48, 48, 0, linear(0xffffff, 2.4));
  streak(460, 8, 0, linear(0xffc27a, 0.9));
  streak(260, 6, Math.PI / 2, linear(0x9fd8ff, 0.7));
  if (quality !== 'low') {
    streak(200, 4, Math.PI / 4, linear(0xffe2b0, 0.5));
    streak(200, 4, -Math.PI / 4, linear(0xffe2b0, 0.5));
  }
  const sun = new Mesh(flare.toGeometry(true), glowMaterial(glowMap));
  sun.name = 'sun-flare';
  sun.renderOrder = 3;
  sun.frustumCulled = false;
  sun.position.set(sunDir[0] * SUN_DISTANCE, sunDir[1] * SUN_DISTANCE, sunDir[2] * SUN_DISTANCE);
  group.add(sun);

  // ---- drifting ships -----------------------------------------------------------------------
  const start = placeAt(track, 0, track.startS);
  const east = vec(start.right);
  const north = vec(start.fwd);
  const up = kit.deckN;
  // the middle of the lap, so the traffic circles the whole station
  let mid: V = [0, 0, 0];
  for (let i = 0; i < track.main.n; i += 8) mid = mad(mid, [track.main.pos[i * 3]!, track.main.pos[i * 3 + 1]!, track.main.pos[i * 3 + 2]!], 8 / track.main.n);
  const lanes: Array<Lane & { scale: number; up: V }> = [];
  const farCount = Math.round(16 * kit.density);
  for (let i = 0; i < farCount; i++) {
    const azimuth = rng.range(0, Math.PI * 2);
    const lift = rng.range(-0.25, 0.75);
    const out = norm(mad(mad(mul(east, Math.cos(azimuth)), north, Math.sin(azimuth)), up, lift));
    const dist = rng.range(300, 620);
    const dir = norm(mad(cross(up, out), up, rng.range(-0.12, 0.12)));
    const length = rng.range(700, 1100);
    const heading = rng.chance(0.5) ? dir : mul(dir, -1);
    lanes.push({ from: mad(mad(mid, out, dist), heading, -length / 2), dir: heading, length, speed: rng.range(9, 26), phase: rng.next(), scale: rng.range(0.9, 2.6), up });
  }
  // close traffic beside the glass tube: something to watch through the glass
  const gIn = tagS(track, 'glassIn');
  const gOut = tagS(track, 'glassOut');
  if (gIn !== null && gOut !== null) {
    const a = vec(placeAt(track, 0, gIn).pos);
    const b = vec(placeAt(track, 0, gOut).pos);
    const dir = norm(sub(b, a));
    let outward = norm(cross(dir, up));
    if (dot(outward, sub(a, mid)) < 0) outward = mul(outward, -1);
    const n = quality === 'low' ? 1 : 3;
    for (let i = 0; i < n; i++) {
      const from = mad(mad(mad(a, dir, -260), outward, 62 + i * 34), up, -8 + i * 9);
      lanes.push({ from, dir, length: 640, speed: 11 + i * 5, phase: 0.3 + i * 0.27, scale: 0.55 + i * 0.25, up });
    }
  }
  for (const d of docked) lanes.push({ from: d.pos, dir: d.dir, length: 1, speed: 0, phase: 0, scale: d.scale, up: d.up });
  const shipMaterial = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
  const ships = new InstancedMesh(freighterModel(), shipMaterial, lanes.length);
  ships.name = 'ships';
  ships.frustumCulled = false;
  lanes.forEach((lane, i) => {
    const z = lane.dir;
    const x = norm(cross(lane.up, z));
    const y = cross(z, x);
    m4.makeBasis(v3.set(x[0], x[1], x[2]), new Vector3(y[0], y[1], y[2]), new Vector3(z[0], z[1], z[2]));
    m4.scale(v3.setScalar(lane.scale));
    ships.setMatrixAt(i, m4);
  });
  group.add(ships);

  // ---- satellites ---------------------------------------------------------------------------
  const satCount = Math.round(10 * kit.density);
  const sats: Array<{ pos: Vector3; axis: Vector3; rate: number; phase: number; scale: number }> = [];
  for (let i = 0; i < satCount * 6 && sats.length < satCount; i++) {
    const azimuth = rng.range(0, Math.PI * 2);
    const out = norm(mad(mad(mul(east, Math.cos(azimuth)), north, Math.sin(azimuth)), up, rng.range(0.15, 1.1)));
    const p = mad(mid, out, rng.range(150, 330));
    let near = Infinity;
    for (let k = 0; k < track.main.n; k += 6) near = Math.min(near, Math.hypot(p[0] - track.main.pos[k * 3]!, p[1] - track.main.pos[k * 3 + 1]!, p[2] - track.main.pos[k * 3 + 2]!));
    if (near < 70) continue;
    sats.push({ pos: new Vector3(p[0], p[1], p[2]), axis: new Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(), rate: rng.range(0.05, 0.16), phase: rng.range(0, 6), scale: rng.range(0.8, 1.7) });
  }
  const satellites = new InstancedMesh(satelliteModel(), shipMaterial, Math.max(1, sats.length));
  satellites.name = 'satellites';
  satellites.count = sats.length;
  satellites.frustumCulled = false;
  group.add(satellites);

  const shipMatrices = ships.instanceMatrix.array as Float32Array;
  const planetPos = planet.position;

  /** Moves the ships along their lanes and turns the satellites. */
  const drift = (time: number): void => {
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i]!;
      let u = (lane.phase + (time * Math.abs(lane.speed)) / lane.length) % 1;
      if (u < 0) u += 1;
      const along = u * lane.length;
      shipMatrices[i * 16 + 12] = lane.from[0] + lane.dir[0] * along;
      shipMatrices[i * 16 + 13] = lane.from[1] + lane.dir[1] * along;
      shipMatrices[i * 16 + 14] = lane.from[2] + lane.dir[2] * along;
    }
    ships.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < sats.length; i++) {
      const s = sats[i]!;
      q.setFromAxisAngle(s.axis, s.phase + time * s.rate);
      m4.compose(s.pos, q, v3.setScalar(s.scale));
      satellites.setMatrixAt(i, m4);
    }
    satellites.instanceMatrix.needsUpdate = true;
  };
  drift(0);

  return {
    update(time, camera) {
      surface.offset.x = (time * 0.0016) % 1;
      if (clouds) clouds.offset.x = (time * 0.0031) % 1;

      // The atmosphere is a sprite standing just in front of the planet and facing the camera,
      // sized so its bright ring sits exactly on the limb as seen from here.
      v3.copy(planetPos).sub(camera.position);
      const dist = Math.max(v3.length(), radius * 1.05);
      const gap = (dist - radius) * 0.98;
      const limb = (gap * radius) / Math.sqrt(dist * dist - radius * radius);
      rim.position.copy(camera.position).addScaledVector(v3, gap / dist);
      rim.quaternion.copy(camera.quaternion);
      rim.scale.setScalar(limb / RIM_EDGE);

      sun.position.set(camera.position.x + sunDir[0] * SUN_DISTANCE, camera.position.y + sunDir[1] * SUN_DISTANCE, camera.position.z + sunDir[2] * SUN_DISTANCE);
      sun.quaternion.copy(camera.quaternion);
      drift(time);
    },
  };
}
