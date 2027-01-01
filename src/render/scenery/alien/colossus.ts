/**
 * The colossus: a gentle giant asleep beside the road. Its body breathes; its tail arches over
 * the valley and comes down on the sweeper hazard, so the thing that crosses the road is
 * visibly the tip of its tail.
 */
import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Camera,
  type Material,
} from 'three';
import { sweeperD } from '@/core/hazards';
import type { SweeperRuntime } from '@/core/track';
import { Batch, C, GLOW, offsetPlace, placeMatrix, smoothed, tubeGeometry, type Place, type RoadPlace } from './kit';

export interface Colossus {
  body: Mesh;
  tail: InstancedMesh;
  /** The eye on the side of the road: shut while the beast sleeps, it opens as the camera passes. */
  eye: Mesh;
  /** Rings of glowing spores that it breathes out in its sleep (not on Low). */
  puffs: InstancedMesh | null;
  /** Where its breath comes out, pointing the way it blows. */
  nose: Place;
  update(time: number, camera: Camera): void;
}

// the hide of the hazard's own tail (drawn by the track renderer) is violet: the body matches it
const SKIN = { c: 0x34286e, c2: 0x8a6cd0, facet: 0.75, gain: 0.95, smooth: true };
const BELLY = { c: 0x5a449c, c2: 0xb49ae8, facet: 0.6, gain: 0.95, smooth: true };
const PLATE = { c: 0x2a2060, c2: 0x7458c4, facet: 0.7, gain: 0.95, smooth: true };
const DARK = { c: 0x140c2c, gain: 1 };
const TAIL_SEGMENTS = 16;
const HALF = Math.PI / 2;

function ellipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number, yaw = 0): Matrix4 {
  return new Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new Matrix4().makeRotationY(yaw))
    .multiply(new Matrix4().makeScale(rx, ry, rz));
}

/**
 * @param p      the road at the hazard (the tail comes down here)
 * @param side   which side of the road the body lies on (−1 left, +1 right)
 * @param ground height of the land under the body, relative to the road at `p`
 * @param span   overall length of the animal along the road, metres
 * @param height height of the tail's arch above the road, metres
 * @param pillow where the chin rests, looking along `fwd` at the karts that arrive (for example
 *               the low shoulder of the crag over the cave's way out); null = beside the road
 * @param puffing whether it breathes out spore rings (a small mesh of its own)
 * @param arch   how high the neck rises on its way to the pillow, metres per 90 m of span (35 clears a road)
 */
export function buildColossus(
  p: RoadPlace,
  worldSide: number,
  ground: number,
  span: number,
  height: number,
  sweeper: SweeperRuntime | null,
  material: Material,
  round = 10,
  pillow: Place | null = null,
  puffing = true,
  arch = 21,
): Colossus {
  const k = span / 90;
  const away = worldSide * (p.halfWidth + (worldSide < 0 ? p.shoulderL : p.shoulderR) + 32 * k);
  // It lies facing the karts as they arrive, rump towards the hazard: the body is built in a frame
  // turned half a circle, in which the road is on the other hand.
  const side = -worldSide;
  const SHIFT = 10 * k;
  const spot = offsetPlace(p, away, ground, -SHIFT);
  const origin: Place = {
    pos: spot.pos,
    up: p.up,
    fwd: { x: -p.fwd.x, y: -p.fwd.y, z: -p.fwd.z },
    right: { x: -p.right.x, y: -p.right.y, z: -p.right.z },
  };
  const b = new Batch();
  const ball = (): SphereGeometry => new SphereGeometry(1, round, Math.round(round * 0.7));
  // local axes: +X right of the road, +Y up, −Z forward along the road; the head lies forward
  b.add(ball(), SKIN, ellipsoid(0, 7 * k, 0, 15 * k, 12 * k, 24 * k));
  b.add(ball(), SKIN, ellipsoid(0, 11 * k, 9 * k, 12 * k, 11 * k, 14 * k));
  b.add(ball(), BELLY, ellipsoid(-side * 9 * k, 3 * k, -8 * k, 8 * k, 6 * k, 9 * k));
  b.add(ball(), BELLY, ellipsoid(-side * 8 * k, 3 * k, 13 * k, 8 * k, 6.5 * k, 8 * k));
  // ---- the head: chin on its pillow, face turned to the karts that arrive ------------------------
  const base = placeMatrix(origin, new Matrix4());
  const rest: Place = pillow ?? {
    pos: offsetPlace(origin, -side * 23 * k, 0, 27 * k).pos,
    fwd: origin.fwd,
    up: origin.up,
    right: origin.right,
  };
  // head-local axes: −Z is where the face looks, +Y up; H takes them into the body's frame
  const H = new Matrix4().copy(base).invert().multiply(placeMatrix(rest, new Matrix4()));
  const hs = 1.25 * k;
  const inHead = (x: number, y: number, z: number): Matrix4 => H.clone().multiply(new Matrix4().makeTranslation(x * hs, y * hs, z * hs));
  const hv = (x: number, y: number, z: number): Vector3 => new Vector3(x * hs, y * hs, z * hs).applyMatrix4(H);
  // the neck: one long lazy curve from the shoulders, up and over, down to the back of the skull
  {
    const b0 = new Vector3(0, 11 * k, -13 * k);
    const b3 = hv(0, 4.2, 3.2);
    const b1 = new Vector3().lerpVectors(b0, b3, 0.3).setY(arch * k);
    const b2 = new Vector3().lerpVectors(b0, b3, 0.72).setY(arch * k);
    const thick = (t: number): number => (arch > 25 ? 6.4 - 2.2 * t : 8.6 - 3.6 * t) * k;
    const pts: number[] = [];
    const N = 11;
    const q = new Vector3();
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const u = 1 - t;
      q.set(0, 0, 0)
        .addScaledVector(b0, u * u * u)
        .addScaledVector(b1, 3 * u * u * t)
        .addScaledVector(b2, 3 * u * t * t)
        .addScaledVector(b3, t * t * t);
      pts.push(q.x, q.y, q.z);
      // a fin on every other joint, like the ones down its back
      if (i > 1 && i < N - 1 && i % 2 === 0) {
        const r = thick(t);
        b.add(
          new ConeGeometry(1.3 * k, 3.6 * k, 4),
          { c: C.pink, c2: 0xffffff, gain: 1.3, wind: (h) => 0.35 * k * h, fx: 1 },
          new Matrix4().makeTranslation(q.x, q.y + r + 1.2 * k, q.z).multiply(new Matrix4().makeScale(0.45, 1, 1.3)),
        );
      }
    }
    b.add(smoothed(tubeGeometry(pts, thick, round > 10 ? 12 : 8)), SKIN);
  }
  const headBall = (): SphereGeometry => new SphereGeometry(1, round + 4, Math.round(round * 0.8) + 2);
  b.add(headBall(), SKIN, inHead(0, 4.4, 0).multiply(new Matrix4().makeScale(6.2 * hs, 4.8 * hs, 6.5 * hs)));
  b.add(headBall(), BELLY, inHead(0, 2.9, -4.6).multiply(new Matrix4().makeScale(4.4 * hs, 3.0 * hs, 4.2 * hs)));
  // closed eyes: two wide sleepy arcs with lashes, bright enough to read from the far end of the valley
  for (const e of [-1, 1]) {
    const eyeM = inHead(e * 3.05, 5.2, -5.2).multiply(new Matrix4().makeRotationY(-e * 0.5)).multiply(new Matrix4().makeRotationX(0.22));
    // a shallow arc, flat against the skull
    b.add(
      new TorusGeometry(1.55 * hs, 0.22 * hs, 4, round > 10 ? 12 : 8, Math.PI),
      { c: 0xbffff0, gain: 1.45, fx: 0.5 },
      eyeM.clone().multiply(new Matrix4().makeRotationZ(Math.PI)).multiply(new Matrix4().makeScale(1.1, 0.6, 0.5)),
    );
    for (const a of [-0.75, 0, 0.75])
      b.add(
        new ConeGeometry(0.17 * hs, 0.95 * hs, 4),
        { c: 0xbffff0, gain: 1.45, fx: 0.5 },
        eyeM
          .clone()
          .multiply(new Matrix4().makeTranslation(Math.sin(a) * 1.95 * hs, -Math.cos(a) * 1.25 * hs, 0))
          .multiply(new Matrix4().makeRotationZ(Math.PI + a)),
      );
    // floppy ears that twitch in its sleep
    b.add(
      new ConeGeometry(2.0 * hs, 6.4 * hs, 6),
      { c: 0x3a2c7a, c2: 0xd060c8, gain: 0.9, facet: 0.4, wind: (t) => 1.3 * k * t * t, fx: (t) => 0.8 * t },
      inHead(e * 7.6, 4.9, 1.0).multiply(new Matrix4().makeRotationZ(-e * 2.15)).multiply(new Matrix4().makeScale(1, 1, 0.42)),
    );
    // nostrils: dark, ringed with light
    const noseM = inHead(e * 1.35, 4.0, -8.2).multiply(new Matrix4().makeRotationX(-0.45));
    b.add(new SphereGeometry(0.55 * hs, 6, 4), DARK, noseM.clone().multiply(new Matrix4().makeScale(1, 0.8, 0.45)));
    b.add(new TorusGeometry(0.62 * hs, 0.1 * hs, 3, 8), { c: C.cyan, gain: GLOW, fx: 1 }, noseM);
  }
  // a wide sleepy smile across the muzzle
  {
    const pts: number[] = [];
    for (let i = 0; i <= 8; i++) {
      const x = -3.5 + (7 * i) / 8;
      const y = 2.0 + 0.55 * (x / 3.5) * (x / 3.5);
      const inside = 1 - (x * x) / (4.4 * 4.4) - ((y - 2.9) * (y - 2.9)) / 9;
      const q = hv(x, y, -4.6 - 4.2 * Math.sqrt(Math.max(0.02, inside)) - 0.08);
      pts.push(q.x, q.y, q.z);
    }
    b.add(tubeGeometry(pts, (t) => (0.1 + 0.12 * Math.sin(t * Math.PI)) * hs, 4), DARK);
  }
  b.add(
    new SphereGeometry(1, 10, 4),
    { c: 0x06241e, c2: 0x0f5a44, gain: 1, fx: 0.4 },
    inHead(0, 0.1, -2).multiply(new Matrix4().makeScale(6.6 * hs, 0.8 * hs, 8.4 * hs)),
  );
  // the moss it has slept on so long: a dark bed under the body, so that it lies ON the ground
  b.add(
    new SphereGeometry(1, 12, 4),
    { c: 0x06241e, c2: 0x0f5a44, gain: 1, fx: 0.4 },
    ellipsoid(0, 0.6 * k, -1 * k, 20 * k, 1.3 * k, 30 * k),
  );
  // it has slept so long that the forest grows on it: toadstools and moss on its back
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4;
    const x = Math.cos(a) * (3 + (i % 3) * 2.6) * k - side * 3 * k;
    const z = (-12 + i * 4.1) * k;
    const top = (17.2 + 3.4 * Math.sin(Math.min(1, (z / k + 20) / 42) * Math.PI) - Math.abs(x / k) * 0.42) * k;
    const h = (2.2 + (i % 4) * 0.9) * k;
    const hue = [C.pink, C.cyan, C.amber, C.green][i % 4]!;
    b.add(
      new CylinderGeometry(0.22 * k, 0.4 * k, h + 2 * k, 5),
      { c: 0x6aa090, c2: 0xc8e8d8, gain: 0.9, wind: (t) => 0.2 * k * t },
      new Matrix4().makeTranslation(x, top + h / 2 - 1.6 * k, z),
    );
    b.add(
      new SphereGeometry((1.3 + (i % 3) * 0.5) * k, 8, 3, 0, Math.PI * 2, 0, HALF),
      { c: hue, c2: 0xffffff, gain: 1.4, facet: 0.3, wind: 0.25 * k, fx: 1 },
      new Matrix4().makeTranslation(x, top + h - 0.7 * k, z).multiply(new Matrix4().makeScale(1, 0.62, 1)),
    );
  }
  for (let i = 0; i < 6; i++) {
    const z = (-14 + i * 5.5) * k;
    b.add(
      new SphereGeometry(3.2 * k, 7, 3, 0, Math.PI * 2, 0, HALF),
      { c: 0x14503c, c2: C.mossGlow, gain: 0.95, fx: 0.6 },
      new Matrix4()
        .makeTranslation(-side * (7.5 + (i % 2) * 2) * k, (13.4 + 1.5 * Math.sin(i * 1.3)) * k, z)
        .multiply(new Matrix4().makeRotationZ(side * 0.75))
        .multiply(new Matrix4().makeScale(1, 0.3, 1.3)),
    );
  }
  // a crest of glowing fins down the spine, and spots along the flank that faces the road
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const z = (-20 + 42 * t) * k;
    const y = (17.5 + 5.5 * Math.sin(Math.min(1, t * 1.25) * Math.PI) - (t < 0.15 ? 4 : 0)) * k;
    b.add(
      new ConeGeometry(1.5 * k, (3.2 + 2 * Math.sin(t * Math.PI)) * k, 4),
      { c: C.pink, c2: 0xffffff, gain: 1.3, wind: (h) => 0.35 * k * h, fx: 1 },
      new Matrix4().makeTranslation(0, y, z).multiply(new Matrix4().makeScale(0.45, 1, 1.3)),
    );
  }
  for (let i = 0; i < 10; i++) {
    const t = i / 9;
    const z = (-17 + 36 * t) * k;
    const y = (9 + 3 * Math.sin(t * 7)) * k;
    const r = (0.7 + 0.5 * ((i * 7) % 3)) * k;
    b.add(
      new SphereGeometry(r, 6, 4),
      { c: i % 3 === 0 ? C.pink : C.cyan, gain: GLOW, fx: 3 + (i * 0.17) % 0.9 },
      new Matrix4().makeTranslation(-side * (14.2 - 2.2 * Math.abs(t - 0.45) * 2) * k, y, z),
    );
  }
  b.add(new BoxGeometry(0.3 * k, 0.3 * k, 0.3 * k), SKIN, new Matrix4().makeTranslation(0, -2, 0));
  const body = b.mesh(material, 'colossus')!;
  body.matrix.copy(base);
  // where the torso lies (the mesh as a whole reaches across the road with its neck)
  body.userData.torso = new Vector3(0, 8 * k, 0).applyMatrix4(base);

  // the tail: a chain of segments along a curve from the rump, over the arch, down to the hazard
  // each segment is a smooth ball under an armour plate that laps over the joint towards the rump,
  // with a line of light round the plate's rim and a spine on its back
  const seg = new Batch();
  const fine = round > 14;
  seg.add(new SphereGeometry(1, fine ? 12 : round > 10 ? 8 : 6, fine ? 8 : round > 10 ? 5 : 4), SKIN, new Matrix4().makeScale(1, 1.25, 1));
  seg.add(new CylinderGeometry(0.97, 1.16, 1.15, fine ? 12 : round > 10 ? 8 : 6, 1, true), PLATE, new Matrix4().makeTranslation(0, -0.5, 0));
  seg.add(new TorusGeometry(1.17, 0.06, 3, fine ? 10 : 5), { c: C.cyan, gain: 1.2, fx: 1 }, new Matrix4().makeTranslation(0, -1.07, 0).multiply(new Matrix4().makeRotationX(HALF)));
  seg.add(
    new ConeGeometry(0.3, 1.0, 4),
    { c: C.pink, c2: 0xffffff, gain: 1.3, fx: 1 },
    new Matrix4().makeTranslation(worldSide * 1.35, -0.3, 0).multiply(new Matrix4().makeRotationZ(-worldSide * HALF)).multiply(new Matrix4().makeScale(1, 1, 0.5)),
  );
  const tail = new InstancedMesh(seg.geometry()!, material, TAIL_SEGMENTS);
  tail.name = 'colossusTail';
  tail.frustumCulled = false;
  // it follows the hazard across the road, inside the hazard's own footprint below the clear height
  tail.userData.ignoreRoadCheck = true;

  const toWorld = (d: number, h: number, a: number, out: Vector3): Vector3 =>
    out.set(
      p.pos.x + p.right.x * d + p.up.x * h + p.fwd.x * a,
      p.pos.y + p.right.y * d + p.up.y * h + p.fwd.y * a,
      p.pos.z + p.right.z * d + p.up.z * h + p.fwd.z * a,
    );
  // The track renderer draws the club and the first stretch of tail: it leaves the club towards
  // the body's side and ends 6.6 radii out, 2.2 radii up. This chain carries on from there to the rump.
  const reach = sweeper ? sweeper.radius * 6.6 : 14;
  const joinH = sweeper ? sweeper.radius * 2.2 : 6;
  const p0 = toWorld(away * 0.97, ground + 13 * k, 12 * k, new Vector3());
  const p1 = toWorld(away * 0.8, Math.max(ground + 17 * k, height * 0.5), 24 * k, new Vector3());
  const p2 = new Vector3();
  const p3 = new Vector3();
  const pos = new Vector3();
  const tan = new Vector3();
  const ax = new Vector3();
  const az = new Vector3();
  const m = new Matrix4();
  const breath = new Vector3();
  const tipRadius = sweeper ? sweeper.radius * 1.12 : 1.6;

  // the waking eye: an amber ball with a dark slit, in a mesh of its own so that its lid can move.
  // It is the eye on the road's side; the arc of its closed lid stays as the lower lid when it opens
  const eyeBatch = new Batch();
  eyeBatch.add(new SphereGeometry(1.3 * hs, 10, 7), { c: 0xffa030, c2: 0xfff0a0, gain: GLOW, fx: 0.5 });
  eyeBatch.add(
    new SphereGeometry(0.62 * hs, 6, 6),
    { c: 0x0a0618 },
    new Matrix4().makeTranslation(0, 0, -1.0 * hs).multiply(new Matrix4().makeScale(0.5, 1.5, 0.55)),
  );
  const eye = eyeBatch.mesh(material, 'colossusEye')!;
  const roadSide = Math.sign((p.pos.x - rest.pos.x) * rest.right.x + (p.pos.y - rest.pos.y) * rest.right.y + (p.pos.z - rest.pos.z) * rest.right.z) || 1;
  const eyeBase = new Matrix4().multiplyMatrices(base, inHead(roadSide * 3.05, 5.45, -4.6).multiply(new Matrix4().makeRotationY(-roadSide * 0.5)));
  const eyeWorld = new Vector3().setFromMatrixPosition(eyeBase);
  const headWorld = new Matrix4().multiplyMatrices(base, H);
  const out = new Vector3(0, 0.8, -0.6).transformDirection(headWorld);
  const nose: Place = {
    pos: new Vector3(0, 3.8 * hs, -9.2 * hs).applyMatrix4(headWorld),
    fwd: rest.fwd,
    right: rest.right,
    // breath rolls out ahead of the snout
    up: { x: out.x, y: out.y, z: out.z },
  };
  // spore rings: one from each nostril on every breath out, widening as it drifts off
  let puffs: InstancedMesh | null = null;
  const nostril = [new Vector3(), new Vector3()];
  const ringBase = new Matrix4();
  if (puffing) {
    const ring = new Batch();
    ring.add(new TorusGeometry(1, 0.09, 4, 12), { c: C.cyan, c2: 0xffffff, gain: 1.3, fx: 0.5 });
    puffs = new InstancedMesh(ring.geometry()!, material, 4);
    puffs.name = 'colossusPuffs';
    puffs.frustumCulled = false;
    nostril[0]!.set(-1.35 * hs, 4.1 * hs, -8.7 * hs).applyMatrix4(headWorld);
    nostril[1]!.set(1.35 * hs, 4.1 * hs, -8.7 * hs).applyMatrix4(headWorld);
    // a ring lies across the way it travels: its own axis (local Z) along `out`
    const rx = new Vector3(rest.right.x, rest.right.y, rest.right.z);
    const ry = new Vector3().crossVectors(out, rx).normalize();
    ringBase.makeBasis(rx, ry, out);
  }
  let lid = 0.06;

  const update = (time: number, camera: Camera): void => {
    const s = Math.sin(time * 0.7);
    body.matrix.copy(base).scale(breath.set(1 + 0.018 * s, 1 + 0.03 * s, 1));
    body.matrixWorldNeedsUpdate = true;
    if (puffs) {
      // breathing out is the half of the cycle in which the chest falls
      const cycle = (time * 0.7) / (Math.PI * 2) - 0.25;
      for (let i = 0; i < 4; i++) {
        const f = cycle + (i >> 1) * 0.5 - Math.floor(cycle + (i >> 1) * 0.5);
        const size = (0.35 + 0.95 * f) * hs * Math.min(1, f * 10) * Math.min(1, (1 - f) * 3);
        m.copy(ringBase).scale(breath.set(size, size, size));
        pos.copy(nostril[i & 1]!).addScaledVector(out, f * 11 * k);
        m.setPosition(pos);
        puffs.setMatrixAt(i, m);
      }
      puffs.instanceMatrix.needsUpdate = true;
    }
    // one eye opens while a kart is near, and closes again slowly
    const near = camera.position.distanceTo(eyeWorld) < 75 * k ? 1 : 0.06;
    lid += (near - lid) * (near > lid ? 0.08 : 0.02);
    eye.matrix.copy(eyeBase).scale(breath.set(1, lid, 1));
    eye.matrixWorldNeedsUpdate = true;
    const d = sweeper ? sweeperD(sweeper, time) : 0;
    const sway = Math.sin(time * 0.5) * 1.2;
    toWorld(d + worldSide * reach, joinH, 0, p3);
    // it leaves the track's part of the tail on the same downward slope, then climbs to the rump
    toWorld(d + worldSide * (reach + 9), joinH - 2.5 + sway, 0, p2);
    for (let i = 0; i < TAIL_SEGMENTS; i++) {
      const t = i / (TAIL_SEGMENTS - 1);
      const u = 1 - t;
      const b0 = u * u * u;
      const b1 = 3 * u * u * t;
      const b2 = 3 * u * t * t;
      const b3 = t * t * t;
      pos.set(
        b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x,
        b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y,
        b0 * p0.z + b1 * p1.z + b2 * p2.z + b3 * p3.z,
      );
      tan.set(
        3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
        3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
        3 * u * u * (p1.z - p0.z) + 6 * u * t * (p2.z - p1.z) + 3 * t * t * (p3.z - p2.z),
      );
      const len = tan.length() / (TAIL_SEGMENTS - 1);
      tan.normalize();
      ax.set(p.fwd.x, p.fwd.y, p.fwd.z).cross(tan);
      if (ax.lengthSq() < 1e-4) ax.set(p.right.x, p.right.y, p.right.z);
      ax.normalize();
      az.crossVectors(ax, tan);
      const r = 5.2 * k * u + tipRadius * t;
      m.makeBasis(ax, tan, az);
      m.scale(breath.set(r, Math.max(r * 0.8, len * 0.62), r));
      m.setPosition(pos);
      tail.setMatrixAt(i, m);
    }
    tail.instanceMatrix.needsUpdate = true;
  };
  update(0, { position: new Vector3(1e6, 0, 0) } as unknown as Camera);
  return { body, tail, eye, puffs, nose, update };
}
