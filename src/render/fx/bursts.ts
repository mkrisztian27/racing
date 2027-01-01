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
import { CONFETTI, DOME, DUST, FLASH, PUFF, PUFF_SMALL, SHARD, SPARK, SPARKLE, STAR, STREAMER } from './styles';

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

/**
 * Particles sliding outward along the surface in a circle, plus a ring drawn on it. None are
 * thrown within about 70 degrees of `skip` (a unit direction), if given.
 */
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
  skip: Vec3 | null = null,
): void {
  // A ring round a kart is a thin line that runs out and fades; only a big blast (a comet) gets
  // a broad band. A fat ring this close to the chase camera lay across half the screen.
  const big = radius > 4;
  ctx.rings.spawn(
    pos.x,
    pos.y,
    pos.z,
    up.x,
    up.y,
    up.z,
    radius * 0.3,
    radius,
    big ? 0.7 : 0.14,
    big ? 0.25 : 0.06,
    big ? 0.42 : 0.35,
    ringColor,
    big ? 0.9 : 0.75,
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
    // Nothing is thrown toward `skip` (the chase camera, for the player's own kart).
    if (skip && dx * skip.x + dy * skip.y + dz * skip.z > 0.35) continue;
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

/**
 * A confetti cannon: paper, curled ribbons and small stars fired from `pos` in an arc toward
 * `toward` (unit), each piece a different size, tumbling as it flutters back down along -up.
 */
export function confetti(ctx: FxContext, pos: Vec3, up: Vec3, count: number, toward: Vec3): void {
  planeBasis(up);
  const n = amount(ctx, count);
  ctx.sprites.setUp(up.x, up.y, up.z);
  for (let i = 0; i < n; i++) {
    const fan = randSigned() * 0.7;
    const rise = randRange(6, 12);
    const out = randRange(2, 9);
    const sx = ax * fan * 6 + bx * randSigned() * 3;
    const sy = ay * fan * 6 + by * randSigned() * 3;
    const sz = az * fan * 6 + bz * randSigned() * 3;
    const color = CONFETTI_COLORS[(rand() * CONFETTI_COLORS.length) | 0]!;
    const pick = i % 20;
    const kind = pick < 12 ? CONFETTI : pick < 17 ? STREAMER : STAR;
    ctx.sprites.spawn(
      kind,
      pos.x + up.x * 0.8,
      pos.y + up.y * 0.8,
      pos.z + up.z * 0.8,
      toward.x * out + up.x * rise + sx,
      toward.y * out + up.y * rise + sy,
      toward.z * out + up.z * rise + sz,
      color,
      kind === STAR ? randRange(0.35, 0.6) : randRange(0.5, 1.5),
    );
  }
}

/** Sparkles that leave a point in a ring and spiral up its normal. */
export function spiral(
  ctx: FxContext,
  pos: Vec3,
  up: Vec3,
  count: number,
  color: Rgb,
  inherit: Vec3 | null = null,
): void {
  planeBasis(up);
  const n = amount(ctx, count);
  ctx.sprites.setUp(up.x, up.y, up.z);
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * 6.2832;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    // Outward and round: each sparkle sets off along the ring's tangent as well as away from it.
    const ox = ax * c + bx * s;
    const oy = ay * c + by * s;
    const oz = az * c + bz * s;
    const tx = -ax * s + bx * c;
    const ty = -ay * s + by * c;
    const tz = -az * s + bz * c;
    const rise = 3 + (i % 3) * 1.5;
    ctx.sprites.spawn(
      SPARKLE,
      pos.x + ox * 0.5,
      pos.y + oy * 0.5,
      pos.z + oz * 0.5,
      ox * 2 + tx * 4 + up.x * rise + (inherit ? inherit.x : 0),
      oy * 2 + ty * 4 + up.y * rise + (inherit ? inherit.y : 0),
      oz * 2 + tz * 4 + up.z * rise + (inherit ? inherit.z : 0),
      i % 3 === 0 ? WHITE : color,
      i % 2 === 0 ? 1.2 : 0.8,
    );
  }
}

/** Small gem shards: the crumbs of something that just broke. */
export function shards(
  ctx: FxContext,
  pos: Vec3,
  up: Vec3,
  count: number,
  speed: number,
  color: Rgb,
  inherit: Vec3 | null = null,
): void {
  spray(ctx, SHARD, pos, up, count, speed, color, up, 0.6, inherit, 0.55);
}

/**
 * A blast that reads from far down the road: a dome of hot light for a blink, one fat ring
 * running out along the surface, solid chunks thrown clear, a few sparks and toon smoke.
 * `size` 1 is a bolt earthing itself, 1.5 a mine, 3 a comet.
 */
export function explosion(ctx: FxContext, pos: Vec3, up: Vec3, size: number, color: Rgb): void {
  ctx.sprites.setUp(up.x, up.y, up.z);
  const lift = 0.5 * size;
  const cx = pos.x + up.x * lift;
  const cy = pos.y + up.y * lift;
  const cz = pos.z + up.z * lift;
  // The dome is the blast's own colour with a small pale heart: a white one this size blooms
  // into a blob that hides whoever was hit.
  ctx.sprites.spawn(DOME, cx, cy, cz, 0, 0, 0, color, size * 1.7);
  ctx.sprites.spawn(DOME, cx, cy, cz, 0, 0, 0, WHITE, size * 0.5);
  ctx.sprites.spawn(FLASH, cx, cy, cz, 0, 0, 0, color, size * 1.2);
  sparks(ctx, pos, up, 7 * size, 10 + 4 * size, color, up, 0.5);
  spray(ctx, PUFF_SMALL, pos, up, 2 + size, 2.5 + size, SMOKE_RGB, up, 1, null, 0.8 + size * 0.15);
  ctx.chunks.throwChunks(pos, up, Math.round(4 * ctx.budget.density + 2), color, 0.14 * size + 0.1, 7 + 2 * size);
  ctx.rings.spawn(
    pos.x,
    pos.y,
    pos.z,
    up.x,
    up.y,
    up.z,
    0.5 * size,
    Math.min(3.5, 1.4 + 1.7 * size),
    0.16,
    0.07,
    0.35,
    color,
    0.9,
  );
}
