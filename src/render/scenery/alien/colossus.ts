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
import { Batch, C, GLOW, offsetPlace, placeMatrix, tubeGeometry, type Place, type RoadPlace } from './kit';

export interface Colossus {
  body: Mesh;
  tail: InstancedMesh;
  /** The eye on the side of the road: shut while the beast sleeps, it opens as the camera passes. */
  eye: Mesh;
  /** Where its breath comes out, pointing the way it blows. */
  nose: Place;
  update(time: number, camera: Camera): void;
}

// the hide of the hazard's own tail (drawn by the track renderer) is violet: the body matches it
const SKIN = { c: 0x34286e, c2: 0x8a6cd0, facet: 0.75, gain: 0.95 };
const BELLY = { c: 0x5a449c, c2: 0xb49ae8, facet: 0.6, gain: 0.95 };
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
  // neck and head, laid along the road towards the driver's way on, chin on the ground
  // the neck curls round towards the road, so the head rests where the karts pass close by it
  const headX = -side * 23 * k;
  const headZ = -27 * k;
  b.add(
    tubeGeometry(
      [
        0,
        12 * k,
        -14 * k,
        -side * 7 * k,
        12 * k,
        -21 * k,
        -side * 15 * k,
        8 * k,
        -24 * k,
        headX + side * 1.5 * k,
        4.5 * k,
        headZ + 2 * k,
      ],
      (t) => (8 - 3.5 * t) * k,
      8,
    ),
    SKIN,
  );
  b.add(ball(), SKIN, ellipsoid(headX, 3.6 * k, headZ, 5 * k, 4.2 * k, 7 * k, -side * 0.35));
  b.add(
    ball(),
    BELLY,
    ellipsoid(headX - side * 1.5 * k, 2.2 * k, headZ - 5.5 * k, 3.4 * k, 2.4 * k, 4 * k, -side * 0.35),
  );
  // the far eye stays shut: a soft glowing line. The near one is a mesh of its own (see below)
  b.add(
    new TorusGeometry(1.1 * k, 0.16 * k, 3, 8, Math.PI),
    { c: C.cyan, gain: GLOW, fx: 1 },
    new Matrix4()
      .makeTranslation(headX + side * 4.3 * k, 4.6 * k, headZ - 1.5 * k)
      .multiply(new Matrix4().makeRotationY(HALF))
      .multiply(new Matrix4().makeRotationZ(Math.PI)),
  );
  // ears: two soft fins behind the eyes that twitch in the wind
  for (const e of [-1, 1]) {
    b.add(
      new ConeGeometry(1.5 * k, 5.2 * k, 5),
      { c: 0x34508a, c2: C.pink, gain: 1.25, wind: (t) => 1.1 * k * t * t, fx: (t) => 0.8 * t },
      new Matrix4()
        .makeTranslation(headX + e * 3.4 * k, 8.6 * k, headZ + 3.4 * k)
        .multiply(new Matrix4().makeRotationZ(-e * 0.5))
        .multiply(new Matrix4().makeScale(0.35, 1, 1)),
    );
  }
  // nostrils
  for (const e of [-1, 1])
    b.add(
      new SphereGeometry(0.45 * k, 5, 3),
      { c: C.cyan, gain: GLOW, fx: 1 },
      new Matrix4().makeTranslation(headX - side * 2.6 * k + e * 1.2 * k, 3.4 * k, headZ - 8.6 * k),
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
  const base = placeMatrix(origin, new Matrix4());
  body.matrix.copy(base);

  // the tail: a chain of segments along a curve from the rump, over the arch, down to the hazard
  const seg = new Batch();
  seg.add(new SphereGeometry(1, round > 10 ? 8 : 6, round > 10 ? 5 : 4), SKIN, new Matrix4().makeScale(1, 1.25, 1));
  seg.add(new TorusGeometry(0.97, 0.06, 3, 8), { c: C.cyan, gain: 1.2, fx: 1 }, new Matrix4().makeRotationX(HALF));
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

  // the waking eye: an amber ball with a dark slit, in a mesh of its own so that its lid can move
  const eyeBatch = new Batch();
  eyeBatch.add(new SphereGeometry(1.5 * k, 10, 7), { c: 0xffa030, c2: 0xfff0a0, gain: GLOW, fx: 0.5 });
  eyeBatch.add(
    new SphereGeometry(0.62 * k, 6, 6),
    { c: 0x0a0618 },
    new Matrix4().makeTranslation(-side * 1.1 * k, 0, 0).multiply(new Matrix4().makeScale(0.55, 1.5, 0.5)),
  );
  const eye = eyeBatch.mesh(material, 'colossusEye')!;
  const eyeAt = new Matrix4().makeTranslation(headX - side * 4.1 * k, 4.7 * k, headZ - 1.5 * k);
  const eyeBase = new Matrix4().multiplyMatrices(base, eyeAt);
  const eyeWorld = new Vector3().setFromMatrixPosition(eyeBase);
  const nose: Place = {
    ...offsetPlace(origin, headX - side * 2.6 * k, 3.4 * k, -(headZ - 9.5 * k)),
    // breath rolls out along the ground ahead of the snout
    up: { x: -p.fwd.x * 0.9 + p.up.x * 0.42, y: -p.fwd.y * 0.9 + p.up.y * 0.42, z: -p.fwd.z * 0.9 + p.up.z * 0.42 },
  };
  let lid = 0.06;

  const update = (time: number, camera: Camera): void => {
    const s = Math.sin(time * 0.7);
    body.matrix.copy(base).scale(breath.set(1 + 0.018 * s, 1 + 0.03 * s, 1));
    body.matrixWorldNeedsUpdate = true;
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
  return { body, tail, eye, nose, update };
}
