/**
 * A tiny fixed pool of shards per kart: drift sparks (colour = charge tier) and stall smoke.
 * Each shard is an eight-faced gem whose corners are rewritten in place every frame, in the kart's
 * own space, so the pool costs one draw call, and nothing is allocated after construction.
 *
 * Sparks are light, not confetti: each is a streak stretched along its own flight, white-hot at
 * the head and fading through the tier's colour to nothing at the tail. They come off both rear
 * pods (mostly the outside one), and the first two shards of the pool are the flashes on the road
 * where the pods scrape.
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

const POOL: Record<Quality, number> = { low: 8, medium: 10, high: 14 };
/** The first shards are the two ground flashes under the rear pods. */
const FLASHES = 2;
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
    const i = FLASHES + this.next;
    this.next = (this.next + 1) % (this.capacity - FLASHES);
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
  update(
    dt: number,
    driftDir: number,
    tier: number,
    smoking: boolean,
    spark: V3,
    engine: V3,
    calm = false,
  ): void {
    const rate = driftDir !== 0 ? 9 + tier * 4 : smoking ? 6 : 0;
    // The flashes live exactly as long as the slide.
    for (let f = 0; f < FLASHES; f++) {
      const side = f === 0 ? 1 : -1;
      const on = driftDir !== 0 && dt > 0;
      this.life[f] = on ? 1 : 0;
      if (!on) continue;
      const color = this.tiers[tier] ?? SMOKE;
      this.kind[f] = 2;
      this.px[f] = spark[0] * side;
      this.py[f] = 0.05;
      this.pz[f] = spark[2];
      // The outside pod scrapes hardest.
      const outside = side === -driftDir ? 1 : 0.55;
      this.size[f] = (0.11 + tier * 0.035) * outside * (calm ? 1 : 0.7 + this.random() * 0.6);
      this.tint[f * 3] = color.r;
      this.tint[f * 3 + 1] = color.g;
      this.tint[f * 3 + 2] = color.b;
    }
    this.emitDebt = rate > 0 ? Math.min(this.emitDebt + rate * dt, 3) : 0;
    while (this.emitDebt >= 1) {
      this.emitDebt -= 1;
      if (driftDir !== 0) {
        // The kart slides with its tail swung out, so the outside rear corner drags.
        const side = this.random() < 0.7 ? -driftDir : driftDir;
        const color = this.tiers[tier] ?? SMOKE;
        this.spawn(
          0,
          spark[0] * side,
          spark[1],
          spark[2],
          side * (0.5 + this.random() * 1.8),
          1.8 + this.random() * 2.4 + tier * 0.4,
          3 + this.random() * 3.5,
          0.24 + this.random() * 0.2,
          0.05 + tier * 0.012,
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
      const o = i * VERTS * 3;
      const c = i * VERTS * 4;
      if (life <= 0) {
        // Dead: fold the gem into a point with no light.
        for (let v = 0; v < VERTS * 3; v++) pos[o + v] = 0;
        for (let v = 0; v < VERTS * 4; v++) col[c + v] = 0;
        continue;
      }
      alive++;
      const kind = this.kind[i] ?? 0;
      const tr = this.tint[i * 3] ?? 0;
      const tg = this.tint[i * 3 + 1] ?? 0;
      const tb = this.tint[i * 3 + 2] ?? 0;
      const size = this.size[i] ?? 0;
      // Three axes of the gem (a, b across; f along), and light at the waist, head and tail.
      let ax = 1;
      let ay = 0;
      let az = 0;
      let bx = 0;
      let by = 1;
      let bz = 0;
      let fx = 0;
      let fy = 0;
      let fz = 1;
      let wide = size;
      let tall = size;
      let ahead = size;
      let behind = size;
      let waist = 1;
      let head = 1;
      let tail = 1;
      let a = 0;
      if (kind === 2) {
        // A flash lying on the road: a flat star of the tier's colour that fades out to its points.
        wide = size * 1.2;
        tall = size * 0.12;
        ahead = size * 0.7;
        behind = size * 2.2;
        waist = 0;
        head = 0;
        tail = 0;
      } else {
        life = Math.max(0, life - dt);
        this.life[i] = life;
        const smoke = kind === 1;
        if (!smoke) this.vy[i] = (this.vy[i] ?? 0) - 9 * dt;
        const vx = this.vx[i] ?? 0;
        const vy = this.vy[i] ?? 0;
        const vz = this.vz[i] ?? 0;
        this.px[i] = (this.px[i] ?? 0) + vx * dt;
        this.py[i] = Math.max(0.03, (this.py[i] ?? 0) + vy * dt);
        this.pz[i] = (this.pz[i] ?? 0) + vz * dt;
        const t = life / (this.span[i] ?? 1);
        if (smoke) {
          // Puffs swell and thin out as they rise.
          wide = tall = ahead = behind = size * (1 + (1 - t) * 2.2);
          a = 0.55 * t;
          waist = head = tail = a;
        } else {
          // A streak along the flight: a hot head, a tail that trails to nothing.
          const v = Math.hypot(vx, vy, vz) || 1;
          fx = vx / v;
          fy = vy / v;
          fz = vz / v;
          const flat = Math.hypot(fx, fz);
          if (flat > 1e-3) {
            ax = fz / flat;
            ay = 0;
            az = -fx / flat;
          }
          bx = ay * fz - az * fy;
          by = az * fx - ax * fz;
          bz = ax * fy - ay * fx;
          wide = tall = size * (0.2 + 0.22 * t);
          ahead = size * 1.2;
          behind = size * (3 + v * 1.1);
          const k = 0.35 + 0.65 * t;
          waist = 1.05 * k;
          head = 1.5 * k;
          tail = 0;
        }
      }
      const x = this.px[i] ?? 0;
      const y = this.py[i] ?? 0;
      const z = this.pz[i] ?? 0;
      pos[o] = x + ax * wide;
      pos[o + 1] = y + ay * wide;
      pos[o + 2] = z + az * wide;
      pos[o + 3] = x - ax * wide;
      pos[o + 4] = y - ay * wide;
      pos[o + 5] = z - az * wide;
      pos[o + 6] = x + bx * tall;
      pos[o + 7] = y + by * tall;
      pos[o + 8] = z + bz * tall;
      pos[o + 9] = x - bx * tall;
      pos[o + 10] = y - by * tall;
      pos[o + 11] = z - bz * tall;
      pos[o + 12] = x + fx * ahead;
      pos[o + 13] = y + fy * ahead;
      pos[o + 14] = z + fz * ahead;
      pos[o + 15] = x - fx * behind;
      pos[o + 16] = y - fy * behind;
      pos[o + 17] = z - fz * behind;
      for (let v = 0; v < VERTS; v++) {
        const core = kind === 2 && (v === 2 || v === 3);
        const k = core ? 0.85 : v < 4 ? waist : v === 4 ? head : tail;
        // The head of a spark and the heart of a flash burn towards white.
        const white = kind === 1 ? 0 : core ? 0.2 : v === 4 ? 0.75 : kind === 2 ? 0 : 0.08;
        col[c + v * 4] = (tr + (1 - tr) * white) * k;
        col[c + v * 4 + 1] = (tg + (1 - tg) * white) * k;
        col[c + v * 4 + 2] = (tb + (1 - tb) * white) * k;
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
