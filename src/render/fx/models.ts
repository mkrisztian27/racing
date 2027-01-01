/**
 * The solid bodies of the item entities: small flat-shaded cartoon shapes, one instanced mesh per
 * kind. Shading is baked into vertex colours against a light from the model's own "up", so the
 * bodies need no scene lights and look the same on a floor, a wall or a ceiling.
 *
 * Model space matches the karts: +Y up, -Z forward, +X right.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  OctahedronGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const LIGHT = new Vector3(0.35, 0.85, 0.4).normalize();

/** A flat-shaded, vertex-coloured copy of `source`, transformed by `matrix`. */
function part(source: BufferGeometry, hex: number, matrix?: Matrix4): BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  source.dispose();
  if (matrix) geo.applyMatrix4(matrix);
  geo.computeVertexNormals();
  const normal = geo.getAttribute('normal');
  const base = new Color(hex);
  const colors = new Float32Array(normal.count * 3);
  const n = new Vector3();
  for (let i = 0; i < normal.count; i++) {
    n.fromBufferAttribute(normal, i);
    // Two-step toon ramp plus a little ambient.
    const lit = n.dot(LIGHT);
    const shade = lit > 0.35 ? 1 : lit > -0.25 ? 0.72 : 0.48;
    colors[i * 3] = base.r * shade;
    colors[i * 3 + 1] = base.g * shade;
    colors[i * 3 + 2] = base.b * shade;
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  return geo;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('effect model parts do not match');
  return merged;
}

const m = new Matrix4();
const t = new Matrix4();

function place(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0): Matrix4 {
  m.makeScale(sx, sy, sz);
  if (rx !== 0) m.premultiply(t.makeRotationX(rx));
  if (rz !== 0) m.premultiply(t.makeRotationZ(rz));
  m.premultiply(t.makeTranslation(x, y, z));
  return m.clone();
}

/** Zap Bolt: a long neon dart with a bright core and two swept fins. */
function boltGeometry(): BufferGeometry {
  return merge([
    part(new OctahedronGeometry(0.5), 0xeaffd9, place(0, 0, -0.15, 0.55, 0.55, 2.6)),
    part(new OctahedronGeometry(0.5), 0x7dff6b, place(0, 0, 0.55, 1.5, 0.16, 1.3)),
    part(new OctahedronGeometry(0.5), 0x35d94a, place(0, 0, 0.6, 0.16, 1.2, 1.1)),
  ]);
}

/** Seeker: a stubby drone — round red body, dark visor band, two thruster pods, a tail fin. */
function seekerGeometry(): BufferGeometry {
  return merge([
    part(new IcosahedronGeometry(0.6, 1), 0xff4d6d, place(0, 0, 0, 1, 0.82, 1.25)),
    part(new CylinderGeometry(0.5, 0.56, 0.2, 10), 0x2a1030, place(0, 0, -0.42, 1, 1, 1, Math.PI / 2)),
    part(new BoxGeometry(0.28, 0.28, 0.8), 0xffd0d8, place(-0.72, 0, 0.15)),
    part(new BoxGeometry(0.28, 0.28, 0.8), 0xffd0d8, place(0.72, 0, 0.15)),
    part(new BoxGeometry(1.5, 0.08, 0.3), 0x8a1c3a, place(0, 0, 0.15)),
    part(new ConeGeometry(0.22, 0.7, 4), 0xffe14d, place(0, 0.55, 0.45, 0.4, 1, 1.4)),
  ]);
}

/** Grav Mine: a dark faceted orb with a bright belt and six neon spikes. */
function mineGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [
    part(new IcosahedronGeometry(0.62, 0), 0x3b1c66),
    part(new CylinderGeometry(0.66, 0.66, 0.16, 12), 0xc77dff),
  ];
  const spikes: [number, number][] = [
    [0, 0],
    [Math.PI, 0],
    [Math.PI / 2, 0],
    [-Math.PI / 2, 0],
    [0, Math.PI / 2],
    [0, -Math.PI / 2],
  ];
  for (const [rx, rz] of spikes) {
    const cone = new ConeGeometry(0.2, 0.55, 5);
    cone.translate(0, 0.82, 0);
    parts.push(part(cone, 0xe9c8ff, place(0, 0, 0, 1, 1, 1, rx, rz)));
  }
  return merge(parts);
}

/** Comet: a chunky ice-blue rock with a paler nose. */
function cometGeometry(): BufferGeometry {
  return merge([
    part(new IcosahedronGeometry(1.5, 0), 0x5a8dff, place(0, 0, 0, 1, 1, 1.25)),
    part(new IcosahedronGeometry(0.95, 0), 0xdde9ff, place(0.1, -0.1, -1.0)),
  ]);
}

export type BodyKind = 'bolt' | 'seeker' | 'mine' | 'comet';

const BUILDERS: Record<BodyKind, () => BufferGeometry> = {
  bolt: boltGeometry,
  seeker: seekerGeometry,
  mine: mineGeometry,
  comet: cometGeometry,
};

const bx = new Vector3();
const by = new Vector3();
const bz = new Vector3();
const basis = new Matrix4();

/** A fixed pool of instances of one body; count is rebuilt from scratch every frame. */
export class BodyPool {
  readonly mesh: InstancedMesh;
  private readonly geometry: BufferGeometry;
  private readonly material: MeshBasicMaterial;
  private used = 0;

  constructor(
    readonly kind: BodyKind,
    readonly capacity: number,
  ) {
    this.geometry = BUILDERS[kind]();
    this.material = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
    this.mesh = new InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.name = `fx-${kind}`;
  }

  get count(): number {
    return this.used;
  }

  begin(): void {
    this.used = 0;
  }

  /**
   * Adds an instance at a position with the given forward and up directions (unit, roughly
   * perpendicular) and a uniform scale. Returns false when the pool is full.
   */
  add(
    px: number,
    py: number,
    pz: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number,
    scale: number,
  ): boolean {
    if (this.used >= this.capacity) return false;
    bz.set(-fx, -fy, -fz);
    by.set(ux, uy, uz);
    bx.crossVectors(by, bz);
    if (bx.lengthSq() < 1e-8) return false;
    bx.normalize();
    by.crossVectors(bz, bx);
    basis.makeBasis(bx.multiplyScalar(scale), by.multiplyScalar(scale), bz.multiplyScalar(scale));
    basis.setPosition(px, py, pz);
    this.mesh.setMatrixAt(this.used++, basis);
    return true;
  }

  end(): void {
    this.mesh.count = this.used;
    this.mesh.visible = this.used > 0;
    if (this.used > 0) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
