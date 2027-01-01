/**
 * Everything that moves or sits in the sky: flying traffic, searchlights, blinking beacons, the
 * ringed planet, the crowd lights and the streets far below. All animation writes into buffers
 * that already exist; nothing is allocated per frame.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Camera,
  type Object3D,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { linear } from '../../core/palette';
import { Batch, type Basis, type V3 } from './batch';
import { NEON, type City } from './city';

export interface Animated {
  readonly object: Object3D;
  update(time: number, dt: number, camera: Camera): void;
}

const LOCAL: Basis = { o: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, 1] };

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Streams of flying cars along the planned lanes, both ways. */
export function buildTraffic(city: City): Animated | null {
  const { rng, lanes } = city;
  const perLane = Math.round(10 + 14 * city.density);
  const count = lanes.length * perLane;
  if (count === 0) return null;
  const car = new Batch();
  car.box(LOCAL, -1.5, 1.5, 0, 1.3, -4, 4, [0.1, 0.12, 0.3]);
  car.box(LOCAL, -1.1, 1.1, 1.3, 2.1, -2.4, 1.2, [0.16, 0.5, 0.7], { skipBottom: true });
  car.box(LOCAL, -1.5, 1.5, 0.2, 1.0, 4, 4.3, [2.2, 2.1, 1.7], { neon: true });
  car.box(LOCAL, -1.5, 1.5, 0.2, 1.0, -4.3, -4, [2.0, 0.25, 0.6], { neon: true });
  car.box(LOCAL, -1.3, 1.3, -0.25, 0, -3, 3, [0.3, 1.2, 1.6], { neon: true, skipTop: true });
  const geometry = car.build()!;
  const material = new MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = 'megacity-traffic';
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  // instances never leave the lanes, so one big sphere would do; skipping the test is simpler
  mesh.frustumCulled = false;
  const origin = new Float32Array(count * 3);
  const motion = new Float32Array(count * 4);
  const m = new Matrix4();
  const size = new Vector3();
  const color = new Color();
  const tints: readonly V3[] = [
    [1, 1, 1],
    [1.3, 0.8, 1.2],
    [0.8, 1.2, 1.3],
    [1.3, 1.1, 0.7],
  ];
  let i = 0;
  for (const lane of lanes) {
    const length = lane.to - lane.from;
    for (let k = 0; k < perLane; k++, i++) {
      const dir = k % 2 === 0 ? 1 : -1;
      const across = lane.cross + dir * 4.5 + rng.range(-1.2, 1.2);
      const y = lane.y + dir * 2.5 + rng.range(-0.8, 0.8);
      const start = dir > 0 ? lane.from : lane.to;
      origin.set(lane.axis === 0 ? [start, y, across] : [across, y, start], i * 3);
      motion.set(
        [lane.axis === 0 ? dir : 0, lane.axis === 0 ? 0 : dir, rng.range(34, 58), rng.next() * length],
        i * 4,
      );
      m.makeRotationY(lane.axis === 0 ? (dir * Math.PI) / 2 : dir > 0 ? 0 : Math.PI);
      const scale = rng.range(1.1, 1.7);
      m.scale(size.set(scale, scale, scale));
      mesh.setMatrixAt(i, m);
      const tint = tints[rng.int(tints.length)]!;
      mesh.setColorAt(i, color.setRGB(tint[0], tint[1], tint[2]));
    }
  }
  const lengths = new Float32Array(count);
  i = 0;
  for (const lane of lanes) for (let k = 0; k < perLane; k++, i++) lengths[i] = lane.to - lane.from;
  const array = mesh.instanceMatrix.array as Float32Array;
  const drive = (time: number): void => {
    for (let j = 0; j < count; j++) {
      const length = lengths[j]!;
      const s = fract((motion[j * 4 + 3]! + motion[j * 4 + 2]! * time) / length) * length;
      array[j * 16 + 12] = origin[j * 3]! + motion[j * 4]! * s;
      array[j * 16 + 13] = origin[j * 3 + 1]!;
      array[j * 16 + 14] = origin[j * 3 + 2]! + motion[j * 4 + 1]! * s;
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  drive(0);
  return { object: mesh, update: drive };
}

/** Pairs of searchlights sweeping the sky from tall roofs well away from the road. */
export function buildSearchlights(city: City): Animated | null {
  const { rng } = city;
  const wanted = city.quality === 'low' ? 2 : city.quality === 'medium' ? 3 : 5;
  const roofs = city.roofs.filter((r) => r.clearance > 55 && r.clearance < 230);
  rng.shuffle(roofs);
  const sources = roofs.slice(0, wanted);
  const count = sources.length * 2;
  if (count === 0) return null;
  const cone = new Batch();
  const sides = 10;
  // both walls of the cone add up, and beams cross: keep each one faint
  const beam = scaledColor(NEON.cyan, 0.05);
  for (let k = 0; k < sides; k++) {
    const a0 = (k / sides) * Math.PI * 2;
    const a1 = ((k + 1) / sides) * Math.PI * 2;
    cone.gradientQuad(
      [Math.cos(a0) * 0.006, 0, Math.sin(a0) * 0.006],
      [Math.cos(a1) * 0.006, 0, Math.sin(a1) * 0.006],
      [Math.cos(a1) * 0.055, 1, Math.sin(a1) * 0.055],
      [Math.cos(a0) * 0.055, 1, Math.sin(a0) * 0.055],
      beam,
      [0, 0, 0],
    );
  }
  const material = new MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
  });
  const mesh = new InstancedMesh(cone.build()!, material, count);
  mesh.name = 'megacity-searchlights';
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  // the beams swing about far overhead; they are light, not an obstacle
  mesh.userData.ignoreRoadCheck = true;
  const position = new Vector3();
  const direction = new Vector3();
  const up = new Vector3(0, 1, 0);
  const scale = new Vector3(320, 320, 320);
  const q = new Quaternion();
  const m = new Matrix4();
  const phases = new Float32Array(count * 3);
  for (let i = 0; i < count; i++)
    phases.set(
      [rng.next() * Math.PI * 2, rng.range(0.1, 0.22) * (i % 2 === 0 ? 1 : -1), rng.next() * 6],
      i * 3,
    );
  const place = (time: number): void => {
    for (let i = 0; i < count; i++) {
      const src = sources[i >> 1]!;
      const yaw = phases[i * 3]! + phases[i * 3 + 1]! * time;
      const tilt = 0.42 + 0.2 * Math.sin(time * 0.27 + phases[i * 3 + 2]!);
      direction.set(Math.sin(tilt) * Math.cos(yaw), Math.cos(tilt), Math.sin(tilt) * Math.sin(yaw));
      q.setFromUnitVectors(up, direction);
      position.set(src.p[0], src.p[1], src.p[2]);
      m.compose(position, q, scale);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  place(0);
  return { object: mesh, update: place };
}

function scaledColor(c: V3, k: number): V3 {
  return [c[0] * k, c[1] * k, c[2] * k];
}

/** Every blinking light in the city as one instanced mesh; the blink is a colour per instance. */
export function buildBeacons(city: City): Animated | null {
  const list = city.beacons;
  const count = list.length;
  if (count === 0) return null;
  const geometry = new OctahedronGeometry(1, 0);
  const material = new MeshBasicMaterial({ toneMapped: false, fog: false });
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.name = 'megacity-beacons';
  mesh.frustumCulled = false;
  const m = new Matrix4();
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const b = list[i]!;
    m.makeScale(b.size, b.size, b.size).setPosition(b.p[0], b.p[1], b.p[2]);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceColor = new InstancedBufferAttribute(colors, 3);
  mesh.instanceColor.setUsage(DynamicDrawUsage);
  const timing = new Float32Array(count * 3);
  const base = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const b = list[i]!;
    timing.set([1 / b.period, b.phase, b.duty], i * 3);
    base.set(b.color, i * 3);
  }
  const paint = (time: number): void => {
    for (let i = 0; i < count; i++) {
      const level = fract(time * timing[i * 3]! + timing[i * 3 + 1]!) < timing[i * 3 + 2]! ? 1 : 0.1;
      colors[i * 3] = base[i * 3]! * level;
      colors[i * 3 + 1] = base[i * 3 + 1]! * level;
      colors[i * 3 + 2] = base[i * 3 + 2]! * level;
    }
    mesh.instanceColor!.needsUpdate = true;
  };
  paint(0);
  return { object: mesh, update: paint };
}

/** A ringed planet low in the sky. It keeps its place relative to the camera, as the sky does. */
export function buildPlanet(): Animated {
  const radius = 150;
  const sphere = new SphereGeometry(radius, 32, 20);
  const light = new Vector3(0.55, 0.62, -0.56).normalize();
  const tones = [linear(0xffb8e8), linear(0xd987e0), linear(0xffd9c2), linear(0xb46cd6)];
  const paint = (g: BufferGeometry, pick: (x: number, y: number, z: number) => V3): void => {
    const p = g.getAttribute('position');
    const colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) colors.set(pick(p.getX(i), p.getY(i), p.getZ(i)), i * 3);
    g.setAttribute('color', new BufferAttribute(colors, 3));
  };
  paint(sphere, (x, y, z) => {
    // flat cartoon bands, and a hard terminator: the night side is nearly the colour of the sky
    const bandIndex = Math.floor(((y / radius) * 0.5 + 0.5) * 9 + Math.sin(x * 0.02) * 0.4);
    const tone = tones[((bandIndex % tones.length) + tones.length) % tones.length]!;
    const lit = (x * light.x + y * light.y + z * light.z) / radius > -0.08 ? 0.82 : 0.1;
    return [tone[0] * lit, tone[1] * lit + (lit < 0.5 ? 0.004 : 0), tone[2] * lit + (lit < 0.5 ? 0.03 : 0)];
  });
  const ring = new RingGeometry(radius * 1.45, radius * 2.25, 64, 1);
  paint(ring, (x, y) => {
    const k = Math.hypot(x, y) > radius * 1.85 ? 0.5 : 0.8;
    return [0.35 * k, 0.8 * k, 1.0 * k];
  });
  ring.rotateX(Math.PI / 2 - 0.32);
  ring.rotateZ(0.3);
  const geometry = mergeGeometries([sphere, ring])!;
  sphere.dispose();
  ring.dispose();
  const material = new MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
    fog: false,
    side: DoubleSide,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'megacity-planet';
  mesh.frustumCulled = false;
  // behind every tower, in front of the sky dome
  mesh.renderOrder = -5;
  const offset = new Vector3(0.88, 0.38, -0.27).normalize().multiplyScalar(840);
  mesh.position.copy(offset);
  return {
    object: mesh,
    update(_time, _dt, camera) {
      mesh.position.set(
        camera.position.x + offset.x,
        camera.position.y + offset.y,
        camera.position.z + offset.z,
      );
    },
  };
}

/** The crowd in the stands: two sets of points that brighten in turn, so the stands shimmer. */
export function buildCrowd(city: City): Animated[] {
  const sets = city.quality === 'low' ? 1 : 2;
  const total = city.crowd.length / 6;
  const out: Animated[] = [];
  for (let k = 0; k < sets && total > 0; k++) {
    const positions: number[] = [];
    const colors: number[] = [];
    for (let i = k; i < total; i += sets) {
      positions.push(city.crowd[i * 6]!, city.crowd[i * 6 + 1]!, city.crowd[i * 6 + 2]!);
      colors.push(city.crowd[i * 6 + 3]!, city.crowd[i * 6 + 4]!, city.crowd[i * 6 + 5]!);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
    const material = new PointsMaterial({
      size: 0.7,
      vertexColors: true,
      toneMapped: false,
      sizeAttenuation: true,
    });
    const points = new Points(geometry, material);
    points.name = `megacity-crowd-${k}`;
    out.push({
      object: points,
      update(time) {
        material.color.setScalar(0.75 + 0.45 * Math.sin(time * 5 + k * Math.PI));
      },
    });
  }
  return out;
}

/** The streets far below: one big textured sheet that fades into the fog at its edges. */
export function buildStreets(city: City, texture: Texture): Mesh {
  const { bounds } = city;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const half = 1500;
  const tile = 250;
  const sheet = new Batch(true);
  sheet.quad(
    [cx - half, city.floorY, cz + half],
    [cx + half, city.floorY, cz + half],
    [cx + half, city.floorY, cz - half],
    [cx - half, city.floorY, cz - half],
    [1.5, 1.5, 1.5],
    true,
    [0, 1, 0],
    [0, 0, (2 * half) / tile, (2 * half) / tile],
  );
  const mesh = new Mesh(
    sheet.build()!,
    new MeshBasicMaterial({ map: texture, vertexColors: true, toneMapped: false }),
  );
  mesh.name = 'megacity-streets';
  return mesh;
}
