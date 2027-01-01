/**
 * A tiny fixed pool of shards per kart: drift sparks (colour = charge tier) and stall smoke.
 * Each shard is an eight-faced gem whose corners are rewritten in place every frame, in the kart's
 * own space, so the pool costs one draw call, and nothing is allocated after construction.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Mesh,
  Sphere,
  Vector3,
  type Material,
} from 'three';
import type { Quality } from '@/core/types';
import type { V3 } from './builder';

const POOL: Record<Quality, number> = { low: 10, medium: 14, high: 20 };
const VERTS = 6;
/** Corner order: +x -x +y -y +z -z; these triangles join them into the eight faces. */
const FACES = [0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5];

/**
 * Spark colours by drift tier (design §6.1: cyan, yellow, magenta). Index 0 is the pale dust of a
 * drift that has not charged yet.
 */
export const DRIFT_TIER_COLORS: readonly string[] = ['#b9c6e8', '#2fe6ff', '#ffe033', '#ff3df2'];

const SMOKE = new Color('#5b6078');

export class ShardPool {
  readonly mesh: Mesh;
  readonly capacity: number;
  private readonly geometry: BufferGeometry;
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  // Per shard: position, velocity, life left, life at birth, size, kind (0 spark, 1 smoke), colour.
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly pz: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly vz: Float32Array;
  private readonly life: Float32Array;
  private readonly span: Float32Array;
  private readonly size: Float32Array;
  private readonly kind: Uint8Array;
  private readonly tint: Float32Array;
  private readonly tiers: Color[];
  private next = 0;
  private alive = 0;
  private emitDebt = 0;
  private seed: number;

  constructor(quality: Quality, material: Material, seed: number) {
    const n = POOL[quality];
    this.capacity = n;
    this.seed = (seed * 2654435761) >>> 0 || 1;
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vz = new Float32Array(n);
    this.life = new Float32Array(n);
    this.span = new Float32Array(n);
    this.size = new Float32Array(n);
    this.kind = new Uint8Array(n);
    this.tint = new Float32Array(n * 3);
    this.tiers = DRIFT_TIER_COLORS.map((hex) => new Color(hex));

    this.position = new BufferAttribute(new Float32Array(n * VERTS * 3), 3);
    this.position.setUsage(DynamicDrawUsage);
    this.color = new BufferAttribute(new Float32Array(n * VERTS * 4), 4);
    this.color.setUsage(DynamicDrawUsage);
    const index = new Uint16Array(n * FACES.length);
    for (let i = 0; i < n; i++) {
      for (let f = 0; f < FACES.length; f++) index[i * FACES.length + f] = i * VERTS + (FACES[f] ?? 0);
    }
    this.geometry = new BufferGeometry();
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('aColor', this.color);
    this.geometry.setIndex(new BufferAttribute(index, 1));
    // The shards stay near the kart; a fixed sphere saves recomputing bounds from moving corners.
    this.geometry.boundingSphere = new Sphere(new Vector3(0, 1, 1), 5);
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.visible = false;
  }

  get triangles(): number {
    return this.capacity * 8;
  }

  private random(): number {
    // xorshift: cheap, repeatable, and good enough for sparks.
    let s = this.seed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.seed = s >>> 0;
    return this.seed / 4294967296;
  }

  private spawn(
    kind: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    color: Color,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.px[i] = x;
    this.py[i] = y;
    this.pz[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.life[i] = life;
    this.span[i] = life;
    this.size[i] = size;
    this.kind[i] = kind;
    this.tint[i * 3] = color.r;
    this.tint[i * 3 + 1] = color.g;
    this.tint[i * 3 + 2] = color.b;
  }

  /**
   * Advances the pool. `driftDir`/`tier` feed sparks from the rear corner on the outside of the
   * slide (`spark` is the right-hand corner), `smoking` feeds smoke from `engine`.
   */
  update(dt: number, driftDir: number, tier: number, smoking: boolean, spark: V3, engine: V3): void {
    const rate = driftDir !== 0 ? 10 + tier * 9 : smoking ? 7 : 0;
    this.emitDebt = rate > 0 ? Math.min(this.emitDebt + rate * dt, 3) : 0;
    while (this.emitDebt >= 1) {
      this.emitDebt -= 1;
      if (driftDir !== 0) {
        // The kart slides with its tail swung out, so the outside rear corner drags.
        const side = this.random() < 0.8 ? -driftDir : driftDir;
        const color = this.tiers[tier] ?? SMOKE;
        this.spawn(
          0,
          spark[0] * side,
          spark[1],
          spark[2],
          side * (0.6 + this.random() * 1.6),
          1.4 + this.random() * 2.2 + tier * 0.4,
          2.5 + this.random() * 3,
          0.28 + this.random() * 0.22,
          0.05 + tier * 0.018,
          color,
        );
      } else {
        this.spawn(
          1,
          engine[0] + (this.random() - 0.5) * 0.5,
          engine[1],
          engine[2],
          (this.random() - 0.5) * 0.5,
          0.9 + this.random() * 0.6,
          0.3,
          0.9 + this.random() * 0.4,
          0.1,
          SMOKE,
        );
      }
    }

    const pos = this.position.array as Float32Array;
    const col = this.color.array as Float32Array;
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      let life = this.life[i] ?? 0;
      let hx = 0;
      let hy = 0;
      let hz = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      if (life > 0) {
        life = Math.max(0, life - dt);
        this.life[i] = life;
        alive++;
        const smoke = this.kind[i] === 1;
        if (!smoke) this.vy[i] = (this.vy[i] ?? 0) - 9 * dt;
        this.px[i] = (this.px[i] ?? 0) + (this.vx[i] ?? 0) * dt;
        this.py[i] = Math.max(0.03, (this.py[i] ?? 0) + (this.vy[i] ?? 0) * dt);
        this.pz[i] = (this.pz[i] ?? 0) + (this.vz[i] ?? 0) * dt;
        const t = life / (this.span[i] ?? 1);
        const size = this.size[i] ?? 0;
        if (smoke) {
          // Puffs swell and thin out as they rise.
          hx = hy = hz = size * (1 + (1 - t) * 2.2);
          a = 0.55 * t;
          r = (this.tint[i * 3] ?? 0) * a;
          g = (this.tint[i * 3 + 1] ?? 0) * a;
          b = (this.tint[i * 3 + 2] ?? 0) * a;
        } else {
          // Sparks are streaks along their flight (mostly backwards), shrinking as they die.
          hx = hy = size * (0.4 + 0.6 * t);
          hz = size * 3.2;
          const k = 0.5 + 1.1 * t;
          r = (this.tint[i * 3] ?? 0) * k;
          g = (this.tint[i * 3 + 1] ?? 0) * k;
          b = (this.tint[i * 3 + 2] ?? 0) * k;
        }
      }
      const x = this.px[i] ?? 0;
      const y = this.py[i] ?? 0;
      const z = this.pz[i] ?? 0;
      const o = i * VERTS * 3;
      pos[o] = x + hx;
      pos[o + 1] = y;
      pos[o + 2] = z;
      pos[o + 3] = x - hx;
      pos[o + 4] = y;
      pos[o + 5] = z;
      pos[o + 6] = x;
      pos[o + 7] = y + hy;
      pos[o + 8] = z;
      pos[o + 9] = x;
      pos[o + 10] = y - hy;
      pos[o + 11] = z;
      pos[o + 12] = x;
      pos[o + 13] = y;
      pos[o + 14] = z + hz;
      pos[o + 15] = x;
      pos[o + 16] = y;
      pos[o + 17] = z - hz;
      const c = i * VERTS * 4;
      for (let v = 0; v < VERTS; v++) {
        col[c + v * 4] = r;
        col[c + v * 4 + 1] = g;
        col[c + v * 4 + 2] = b;
        col[c + v * 4 + 3] = a;
      }
    }
    const show = alive > 0;
    // Buffers only need uploading while something is alive (and once more to clear the last shard).
    if (show || this.alive > 0) {
      this.position.needsUpdate = true;
      this.color.needsUpdate = true;
    }
    this.alive = alive;
    this.mesh.visible = show;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}
