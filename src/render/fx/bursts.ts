/**
 * Reusable one-shot recipes built from the sprite and ring pools. Every recipe takes the local
 * "up" (kart.up or the track frame's normal) and builds its own basis from it: nothing here
 * knows which way the world's Y axis points.
 */
import type { Vec3 } from '@/core/math';
import { amount, type FxContext } from './context';
import { CONFETTI as CONFETTI_COLORS, SMOKE as SMOKE_RGB, WHITE, type Rgb } from './palette';
import { rand, randRange, randSigned } from './random';
import type { ParticleStyle } from './sprites';
import { CONFETTI, DUST, EMBER, FLASH, SHARD, SMOKE, SPARK, STAR, STREAMER } from './styles';

// Scratch: two unit vectors spanning the plane perpendicular to the last `up` given to planeBasis().
let ax = 1;
let ay = 0;
let az = 0;
let bx = 0;
let by = 0;
let bz = 1;

/** Builds (a, b) perpendicular to `up` and to each other. */
function planeBasis(up: Vec3): void {
  // Cross with whichever world axis is least parallel to `up`; any choice works, this one is stable.
  const ux = Math.abs(up.x);
  const uy = Math.abs(up.y);
  const uz = Math.abs(up.z);
  let rx = 0;
  let ry = 0;
  let rz = 0;
  if (ux <= uy && ux <= uz) rx = 1;
  else if (uy <= uz) ry = 1;
  else rz = 1;
  ax = up.y * rz - up.z * ry;
  ay = up.z * rx - up.x * rz;
  az = up.x * ry - up.y * rx;
  const len = Math.hypot(ax, ay, az) || 1;
  ax /= len;
  ay /= len;
  az /= len;
  bx = up.y * az - up.z * ay;
  by = up.z * ax - up.x * az;
  bz = up.x * ay - up.y * ax;
}

/**
 * Particles thrown outward from a point, kept on the upper side of the surface.
 * `dir` (optional, unit) biases the spray; `inherit` (optional) is added to every velocity so a
 * burst born on a moving kart travels with it.
 */
export function spray(
  ctx: FxContext,
  style: ParticleStyle,
  pos: Vec3,
  up: Vec3,
  count: number,
  speed: number,
  color: Rgb,
  dir: Vec3 | null = null,
  bias = 0,
  inherit: Vec3 | null = null,
  scale = 1,
): void {
  const n = amount(ctx, count);
  ctx.sprites.setUp(up.x, up.y, up.z);
  for (let i = 0; i < n; i++) {
    let vx = randSigned();
    let vy = randSigned();
    let vz = randSigned();
    if (dir) {
      vx += dir.x * bias;
      vy += dir.y * bias;
      vz += dir.z * bias;
    }
    const len = Math.hypot(vx, vy, vz) || 1;
    const sp = (speed * randRange(0.35, 1)) / len;
    vx *= sp;
    vy *= sp;
    vz *= sp;
    const into = vx * up.x + vy * up.y + vz * up.z;
    if (into < 0) {
      vx -= 2 * into * up.x;
      vy -= 2 * into * up.y;
      vz -= 2 * into * up.z;
    }
    if (inherit) {
      vx += inherit.x;
      vy += inherit.y;
      vz += inherit.z;
    }
    ctx.sprites.spawn(style, pos.x, pos.y, pos.z, vx, vy, vz, color, scale);
  }
}

/** Sparks: the default spray. */
export function sparks(
  ctx: FxContext,
  pos: Vec3,
  up: Vec3,
  count: number,
  speed: number,
  color: Rgb,
  dir: Vec3 | null = null,
  bias = 0,
  inherit: Vec3 | null = null,
): void {
  spray(ctx, SPARK, pos, up, count, speed, color, dir, bias, inherit);
}

/** A single swelling pop of light. */
export function flash(ctx: FxContext, pos: Vec3, up: Vec3, size: number, color: Rgb): void {
  ctx.sprites.setUp(up.x, up.y, up.z);
  ctx.sprites.spawn(FLASH, pos.x + up.x * 0.5, pos.y + up.y * 0.5, pos.z + up.z * 0.5, 0, 0, 0, color, size);
}

/** Particles sliding outward along the surface in a circle, plus a ring drawn on it. */
export function groundRing(
  ctx: FxContext,
  style: ParticleStyle,
  pos: Vec3,
  up: Vec3,
  radius: number,
  count: number,
  speed: number,
  color: Rgb,
  ringColor: Rgb = color,
): void {
  ctx.rings.spawn(
    pos.x,
    pos.y,
    pos.z,
    up.x,
    up.y,
    up.z,
    radius * 0.25,
    radius,
    0.55,
    0.12,
    0.45,
    ringColor,
    0.85,
  );
  planeBasis(up);
  const n = amount(ctx, count);
  const start = rand() * 6.2832;
  ctx.sprites.setUp(up.x, up.y, up.z);
  for (let i = 0; i < n; i++) {
    const ang = start + (i / n) * 6.2832;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const dx = ax * c + bx * s;
    const dy = ay * c + by * s;
    const dz = az * c + bz * s;
    const sp = speed * randRange(0.7, 1.1);
    ctx.sprites.spawn(
      style,
      pos.x + dx * 0.4 + up.x * 0.25,
      pos.y + dy * 0.4 + up.y * 0.25,
      pos.z + dz * 0.4 + up.z * 0.25,
      dx * sp,
      dy * sp,
      dz * sp,
      color,
    );
  }
}

/** Dust kicked up by a landing. */
export function dustRing(
  ctx: FxContext,
  pos: Vec3,
  up: Vec3,
  radius: number,
  count: number,
  color: Rgb,
): void {
  groundRing(ctx, DUST, pos, up, radius, count, radius * 2.4, color);
}

/** Confetti thrown up around a point; it flutters back down along -up. */
export function confetti(ctx: FxContext, pos: Vec3, up: Vec3, count: number, reach: number): void {
  planeBasis(up);
  const n = amount(ctx, count);
  ctx.sprites.setUp(up.x, up.y, up.z);
  for (let i = 0; i < n; i++) {
    const ang = rand() * 6.2832;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const dx = ax * c + bx * s;
    const dy = ay * c + by * s;
    const dz = az * c + bz * s;
    const out = rand() * reach;
    const lift = randRange(1, 3.5);
    const side = randRange(1, 5);
    const rise = randRange(5, 11);
    const color = CONFETTI_COLORS[(rand() * CONFETTI_COLORS.length) | 0]!;
    // Mostly paper squares, with streamers and the odd star among them.
    const kind = i % 7 === 3 ? STREAMER : i % 11 === 5 ? STAR : CONFETTI;
    ctx.sprites.spawn(
      kind,
      pos.x + dx * out + up.x * lift,
      pos.y + dy * out + up.y * lift,
      pos.z + dz * out + up.z * lift,
      dx * side + up.x * rise,
      dy * side + up.y * rise,
      dz * side + up.z * rise,
      color,
      kind === STAR ? 0.55 : randRange(0.8, 1.3),
    );
  }
}

/** Pieces of something that just broke (shield, item box). */
export function shards(
  ctx: FxContext,
  pos: Vec3,
  up: Vec3,
  count: number,
  speed: number,
  color: Rgb,
  inherit: Vec3 | null = null,
): void {
  spray(ctx, SHARD, pos, up, count, speed, color, up, 0.6, inherit);
}

/** Flash, sparks, embers, smoke and a ring: `size` 1 is a bolt fizzling, 3 is a comet. */
export function explosion(ctx: FxContext, pos: Vec3, up: Vec3, size: number, color: Rgb): void {
  flash(ctx, pos, up, size * 1.6, WHITE);
  flash(ctx, pos, up, size * 2.4, color);
  sparks(ctx, pos, up, 14 * size, 11 + 5 * size, color, up, 0.5);
  spray(ctx, EMBER, pos, up, 8 * size, 5 + 2 * size, color, up, 0.8, null, 0.8 + size * 0.3);
  spray(ctx, SMOKE, pos, up, 3 * size, 2.5 + size, SMOKE_RGB, up, 1, null, 0.6 + size * 0.4);
  ctx.rings.spawn(
    pos.x,
    pos.y,
    pos.z,
    up.x,
    up.y,
    up.z,
    0.4 * size,
    2.6 * size,
    0.5 * size,
    0.1,
    0.4,
    color,
    0.9,
  );
}
