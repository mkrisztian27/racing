/**
 * The colossus: a gentle giant asleep beside the road. Its body breathes; its tail arches over
 * the valley and comes down on the sweeper hazard, so the thing that crosses the road is
 * visibly the tip of its tail.
 */
import {
  BoxGeometry,
  ConeGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Material,
} from 'three';
import { sweeperD } from '@/core/hazards';
import type { SweeperRuntime } from '@/core/track';
import { Batch, C, GLOW, offsetPlace, placeMatrix, tubeGeometry, type RoadPlace } from './kit';

export interface Colossus {
  body: Mesh;
  tail: InstancedMesh;
  update(time: number): void;
}

const SKIN = { c: 0x1d2c52, c2: 0x5b78b8, facet: 0.75, gain: 0.9 };
const BELLY = { c: 0x34508a, c2: 0x86a4d8, facet: 0.6, gain: 0.9 };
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
  side: number,
  ground: number,
  span: number,
  height: number,
  sweeper: SweeperRuntime | null,
  material: Material,
): Colossus {
  const k = span / 90;
  const away = side * (p.halfWidth + (side < 0 ? p.shoulderL : p.shoulderR) + 32 * k);
  const origin = offsetPlace(p, away, ground, 0);
  const b = new Batch();
  const ball = (): SphereGeometry => new SphereGeometry(1, 10, 7);
  // local axes: +X right of the road, +Y up, −Z forward along the road; the head lies forward
  b.add(ball(), SKIN, ellipsoid(0, 7 * k, 0, 15 * k, 12 * k, 24 * k));
  b.add(ball(), SKIN, ellipsoid(0, 11 * k, 9 * k, 12 * k, 11 * k, 14 * k));
  b.add(ball(), BELLY, ellipsoid(-side * 9 * k, 3 * k, -8 * k, 8 * k, 6 * k, 9 * k));
  b.add(ball(), BELLY, ellipsoid(-side * 8 * k, 3 * k, 13 * k, 8 * k, 6.5 * k, 8 * k));
  // neck and head, laid along the road towards the driver's way on, chin on the ground
  const headX = -side * 17 * k;
  const headZ = -42 * k;
  b.add(
    tubeGeometry(
      [
        0,
        12 * k,
        -16 * k,
        -side * 4 * k,
        12 * k,
        -26 * k,
        -side * 11 * k,
        8 * k,
        -34 * k,
        headX,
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
  // closed eyes: a soft glowing line on each side of the head
  for (const e of [-1, 1]) {
    b.add(
      new TorusGeometry(1.1 * k, 0.16 * k, 3, 8, Math.PI),
      { c: C.cyan, gain: GLOW },
      new Matrix4()
        .makeTranslation(headX + e * 4.3 * k, 4.6 * k, headZ - 1.5 * k)
        .multiply(new Matrix4().makeRotationY(HALF))
        .multiply(new Matrix4().makeRotationZ(Math.PI)),
    );
  }
  // a crest of glowing fins down the spine, and spots along the flank that faces the road
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const z = (-20 + 42 * t) * k;
    const y = (17.5 + 5.5 * Math.sin(Math.min(1, t * 1.25) * Math.PI) - (t < 0.15 ? 4 : 0)) * k;
    b.add(
      new ConeGeometry(1.5 * k, (3.2 + 2 * Math.sin(t * Math.PI)) * k, 4),
      { c: C.pink, c2: 0xffffff, gain: 1.3 },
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
      { c: i % 3 === 0 ? C.pink : C.cyan, gain: GLOW },
      new Matrix4().makeTranslation(-side * (14.2 - 2.2 * Math.abs(t - 0.45) * 2) * k, y, z),
    );
  }
  b.add(new BoxGeometry(0.3 * k, 0.3 * k, 0.3 * k), SKIN, new Matrix4().makeTranslation(0, -2, 0));
  const body = b.mesh(material, 'colossus')!;
  const base = placeMatrix(origin, new Matrix4());
  body.matrix.copy(base);

  // the tail: a chain of segments along a curve from the rump, over the arch, down to the hazard
  const seg = new Batch();
  seg.add(new SphereGeometry(1, 8, 5), SKIN, new Matrix4().makeScale(1, 1.25, 1));
  seg.add(new TorusGeometry(0.98, 0.09, 3, 8), { c: C.cyan, gain: GLOW }, new Matrix4().makeRotationX(HALF));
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
  const p0 = toWorld(away, ground + 15 * k, -22 * k, new Vector3());
  const p1 = toWorld(away * 0.8, height * 1.25, -30 * k, new Vector3());
  const p2 = new Vector3();
  const p3 = new Vector3();
  const pos = new Vector3();
  const tan = new Vector3();
  const ax = new Vector3();
  const az = new Vector3();
  const m = new Matrix4();
  const breath = new Vector3();
  const tipRadius = sweeper ? Math.min(sweeper.radius * 0.8, 2.2) : 1.6;

  const update = (time: number): void => {
    const s = Math.sin(time * 0.7);
    body.matrix.copy(base).scale(breath.set(1 + 0.018 * s, 1 + 0.03 * s, 1));
    body.matrixWorldNeedsUpdate = true;
    const d = sweeper ? sweeperD(sweeper, time) : 0;
    const tipH = sweeper ? sweeper.radius * 1.75 + 0.6 : 8;
    toWorld(d, tipH, 0, p3);
    // arriving straight down: below the clear height the tail stays above the hazard itself
    toWorld(d, height * 0.8, 0, p2);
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
  update(0);
  return { body, tail, update };
}
