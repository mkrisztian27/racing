/**
 * How each kind of entity is drawn for one frame: a body from the instanced pools plus glows,
 * trails and road markings from the shared batches, all standing on the entity's track frame.
 * Nothing is still: bodies pop in, bob, roll, squash on a bounce and pulse when they are live.
 */
import type { ShaderMaterial } from 'three';
import { clamp01, distance, vec3, type Vec3 } from '@/core/math';
import type { EntityKind, EntityState, IWorld } from '@/core/sim';
import { makeFrame } from '@/core/track';
import type { FxContext } from './context';
import { BodyPool, createBodyMaterial, type BodyKind, type Detail } from './models';
import { BLUE, ENTITY, GOLD, HOT, ICE, ORANGE, WHITE, YELLOW, type Rgb } from './palette';
import { rand, randSigned } from './random';
import { SHAPE } from './sprites';
import { EMBER, SPARK, TRAIL } from './styles';

/** Visual timings. They mirror the item rules (design §6.2, §18.4) but only affect how things look. */
const MINE_ARM_TIME = 0.4;
const COMET_LOCK_TIME = 0.55;
const COMET_FALL_SPEED = 55;
const COMET_DRIFT_SPEED = 20;

/** What the effects remember about one entity between frames. */
export interface EntityVisual {
  id: number;
  kind: EntityKind;
  /** Seconds this visual has existed (for the pop-in). */
  shown: number;
  seen: boolean;
  trailAcc: number;
  /** Wall bounces already shown, and the squash still playing from the last one (seconds). */
  bounces: number;
  squashT: number;
  /** Surface normal where it was last drawn — the "up" for whatever it does when it dies. */
  nx: number;
  ny: number;
  nz: number;
}

const frame = makeFrame();
const pos = vec3();
const dir = vec3();
const side = vec3();
const ground = vec3();
const lean = vec3();

const BOUNCE_SQUASH = 0.18;
/** Chunks of rock thrown out by a comet impact. */
const MAX_DEBRIS = 10;
const D_STRIDE = 11; // pos 3, vel 3, up 3, life, size

/** Eases 0..1 past 1 and back: the toy "pop" of something appearing. */
function popIn(x: number): number {
  const g = Math.min(1, Math.max(0, x)) - 1;
  return 1 + 2.70158 * g * g * g + 1.70158 * g * g;
}

export class EntityPainter {
  readonly material: ShaderMaterial = createBodyMaterial();
  readonly bodies: Record<BodyKind, BodyPool>;
  /** Seconds of animation time, advanced by the layer once per frame. */
  time = 0;
  private readonly debris = new Float32Array(MAX_DEBRIS * D_STRIDE);
  private debrisCursor = 0;

  constructor(detail: Detail = 1) {
    this.bodies = {
      bolt: new BodyPool('bolt', 12, this.material, detail),
      seeker: new BodyPool('seeker', 8, this.material, detail),
      mine: new BodyPool('mine', 16, this.material, detail),
      comet: new BodyPool('comet', 2, this.material, detail),
      rock: new BodyPool('rock', MAX_DEBRIS, this.material, detail),
    };
  }

  begin(dt: number): void {
    this.time += dt;
    this.bodies.bolt.begin();
    this.bodies.seeker.begin();
    this.bodies.mine.begin();
    this.bodies.comet.begin();
    this.bodies.rock.begin();
    this.stepDebris(dt);
  }

  end(): void {
    this.bodies.bolt.end();
    this.bodies.seeker.end();
    this.bodies.mine.end();
    this.bodies.comet.end();
    this.bodies.rock.end();
  }

  /** Throws `count` rocks out of a comet impact at `at`, on a surface whose normal is `up`. */
  throwDebris(at: Vec3, up: Vec3, count: number): void {
    for (let j = 0; j < Math.min(count, MAX_DEBRIS); j++) {
      const o = this.debrisCursor * D_STRIDE;
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
      const d = this.debris;
      const lift = 9 + rand() * 9;
      let vx = randSigned() * 11;
      let vy = randSigned() * 11;
      let vz = randSigned() * 11;
      // Keep the sideways scatter in the surface, then add the lift along its normal.
      const into = vx * up.x + vy * up.y + vz * up.z;
      vx += up.x * (lift - into);
      vy += up.y * (lift - into);
      vz += up.z * (lift - into);
      d[o] = at.x + up.x * 0.6;
      d[o + 1] = at.y + up.y * 0.6;
      d[o + 2] = at.z + up.z * 0.6;
      d[o + 3] = vx;
      d[o + 4] = vy;
      d[o + 5] = vz;
      d[o + 6] = up.x;
      d[o + 7] = up.y;
      d[o + 8] = up.z;
      d[o + 9] = 0.9 + rand() * 0.5;
      d[o + 10] = 0.28 + rand() * 0.3;
    }
  }

  clearDebris(): void {
    this.debris.fill(0);
  }

  private stepDebris(dt: number): void {
    const d = this.debris;
    for (let j = 0; j < MAX_DEBRIS; j++) {
      const o = j * D_STRIDE;
      let life = d[o + 9]!;
      if (life <= 0) continue;
      life -= dt;
      d[o + 9] = life;
      if (life <= 0) continue;
      // Gravity pulls along the surface's own down.
      d[o + 3] = d[o + 3]! - d[o + 6]! * 26 * dt;
      d[o + 4] = d[o + 4]! - d[o + 7]! * 26 * dt;
      d[o + 5] = d[o + 5]! - d[o + 8]! * 26 * dt;
      d[o] = d[o]! + d[o + 3]! * dt;
      d[o + 1] = d[o + 1]! + d[o + 4]! * dt;
      d[o + 2] = d[o + 2]! + d[o + 5]! * dt;
      const speed = Math.hypot(d[o + 3]!, d[o + 4]!, d[o + 5]!) || 1;
      const shrink = Math.min(1, life * 3);
      this.bodies.rock.add(
        d[o]!,
        d[o + 1]!,
        d[o + 2]!,
        d[o + 3]! / speed,
        d[o + 4]! / speed,
        d[o + 5]! / speed,
        d[o + 6]!,
        d[o + 7]!,
        d[o + 8]!,
        d[o + 10]! * shrink,
        1.2,
        0,
        1,
        life * 9 + j,
      );
    }
  }

  /** Draws one entity at the pose between its last two ticks. */
  draw(ctx: FxContext, world: IWorld, e: EntityState, v: EntityVisual, alpha: number, dt: number): void {
    const f = world.track.frameAt(e.at.ribbon, e.at.s, frame);
    const n = f.n;
    v.nx = n.x;
    v.ny = n.y;
    v.nz = n.z;
    pos.x = e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha;
    pos.y = e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha;
    pos.z = e.prevPos.z + (e.pos.z - e.prevPos.z) * alpha;
    // The point on the road under the entity.
    ground.x = pos.x - n.x * e.at.h;
    ground.y = pos.y - n.y * e.at.h;
    ground.z = pos.z - n.z * e.at.h;
    // Travel direction in the surface: along-track and across-track speeds in the frame.
    dir.x = f.t.x * e.vs + f.r.x * e.vd;
    dir.y = f.t.y * e.vs + f.r.y * e.vd;
    dir.z = f.t.z * e.vs + f.r.z * e.vd;
    const speed = Math.hypot(dir.x, dir.y, dir.z);
    if (speed > 0.01) {
      dir.x /= speed;
      dir.y /= speed;
      dir.z /= speed;
    } else {
      dir.x = f.t.x;
      dir.y = f.t.y;
      dir.z = f.t.z;
    }
    ctx.sprites.setUp(n.x, n.y, n.z);

    switch (e.kind) {
      case 'bolt':
        this.drawBolt(ctx, e, v, n, speed, dt);
        break;
      case 'seeker':
        this.drawSeeker(ctx, world, e, v, n, speed, dt);
        break;
      case 'mine':
        this.drawMine(ctx, e, v, n, f.t, f.r);
        break;
      case 'comet':
        this.drawComet(ctx, e, v, n, f.t, dt);
        break;
      case 'pulse':
        this.drawPulse(ctx, e, v, n, f.t, f.r);
        break;
    }
  }

  /** Lifts the scratch position so a body floats at least `height` above the road. */
  private hover(e: EntityState, n: Vec3, height: number): void {
    const lift = Math.max(0, height - e.at.h);
    pos.x += n.x * lift;
    pos.y += n.y * lift;
    pos.z += n.z * lift;
  }

  /** Leaves trail segments behind a moving body, spaced along the distance covered this frame. */
  private trail(
    ctx: FxContext,
    v: EntityVisual,
    speed: number,
    dt: number,
    back: number,
    color: Rgb,
    scale: number,
  ): void {
    const rate = 60 * ctx.budget.density;
    const total = v.trailAcc + rate * dt;
    const count = Math.min(4, Math.floor(total));
    v.trailAcc = total - Math.floor(total);
    if (count <= 0) return;
    // Segments overlap (their ends fade), so the trail has no holes at any rate.
    const creep = (Math.max(1, speed / rate) * 1.8) / TRAIL.stretch;
    for (let j = 0; j < count; j++) {
      const behind = back + (speed * dt * j) / count;
      ctx.sprites.spawn(
        TRAIL,
        pos.x - dir.x * behind,
        pos.y - dir.y * behind,
        pos.z - dir.z * behind,
        dir.x * creep,
        dir.y * creep,
        dir.z * creep,
        color,
        scale,
      );
    }
  }

  private drawBolt(
    ctx: FxContext,
    e: EntityState,
    v: EntityVisual,
    n: Vec3,
    speed: number,
    dt: number,
  ): void {
    const sprites = ctx.sprites;
    const color = ENTITY.bolt;
    this.hover(e, n, 0.8);
    if (e.bounces !== v.bounces) {
      // It has just come off a wall: squash flat, flash, and spit sparks back across the road.
      v.bounces = e.bounces;
      v.squashT = BOUNCE_SQUASH;
      const count = ctx.budget.density < 0.6 ? 4 : 8;
      for (let j = 0; j < count; j++) {
        sprites.spawn(
          SPARK,
          pos.x,
          pos.y,
          pos.z,
          dir.x * 6 + randSigned() * 7 + n.x * 4,
          dir.y * 6 + randSigned() * 7 + n.y * 4,
          dir.z * 6 + randSigned() * 7 + n.z * 4,
          rand() < 0.4 ? WHITE : color,
        );
      }
      ctx.rings.spawn(ground.x, ground.y, ground.z, n.x, n.y, n.z, 0.4, 2.2, 0.35, 0.05, 0.25, color, 0.9);
    }
    v.squashT = Math.max(0, v.squashT - dt);
    const squash = v.squashT / BOUNCE_SQUASH;
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 47 + v.id);
    const stretch = 1.1 + 0.08 * Math.sin(this.time * 33 + v.id) - 0.5 * squash;
    this.bodies.bolt.add(
      pos.x,
      pos.y,
      pos.z,
      dir.x,
      dir.y,
      dir.z,
      n.x,
      n.y,
      n.z,
      0.95 * popIn(v.shown * 8),
      0.8 + 0.4 * flicker,
      squash * 0.7,
      stretch,
      this.time * 10 + v.id,
    );
    sprites.sprite(SHAPE.glow, pos.x, pos.y, pos.z, 4.6 * flicker, color, 0.75 * ctx.budget.halo);
    // Crackle: a few jagged arcs that jump to a new place every frame.
    const arcs = ctx.budget.density < 0.6 ? 2 : 3;
    for (let j = 0; j < arcs; j++) {
      const ax = randSigned();
      const ay = randSigned();
      const az = randSigned();
      const len = (1.5 + rand() * 1.2) / (Math.hypot(ax, ay, az) || 1);
      sprites.zap(
        pos.x + ax * len * 0.3,
        pos.y + ay * len * 0.3,
        pos.z + az * len * 0.3,
        ax * len,
        ay * len,
        az * len,
        0.8,
        j === 0 ? WHITE : color,
        0.95,
        Math.floor(rand() * 40),
      );
    }
    // Its light on the road.
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, 2.6, 2.6, color, 0.5 * flicker, 0, 0, -1);
    this.trail(ctx, v, speed, dt, 0.9, color, 1.1);
  }

  private drawSeeker(
    ctx: FxContext,
    world: IWorld,
    e: EntityState,
    v: EntityVisual,
    n: Vec3,
    speed: number,
    dt: number,
  ): void {
    const sprites = ctx.sprites;
    const color = ENTITY.seeker;
    const halo = ctx.budget.halo;
    this.hover(e, n, 1.05);
    const bob = Math.sin(this.time * 6 + v.id) * 0.12;
    pos.x += n.x * bob;
    pos.y += n.y * bob;
    pos.z += n.z * bob;
    const grow = popIn(v.shown * 6);

    // The eye blinks faster as it closes on its target.
    let urgency = 0;
    const target = e.target >= 0 ? world.karts[e.target] : undefined;
    if (target) urgency = 1 - clamp01(distance(pos, target.pos) / 60);
    const blink = Math.sin(e.age * (14 + 50 * urgency)) > 0 ? 1 : 0;

    // It banks into its turns and waggles like something hunting.
    const bank = Math.max(-0.7, Math.min(0.7, -e.vd * 0.07)) + Math.sin(this.time * 4.3 + v.id) * 0.1;
    this.bodies.seeker.add(
      pos.x,
      pos.y,
      pos.z,
      dir.x,
      dir.y,
      dir.z,
      n.x,
      n.y,
      n.z,
      1.05 * grow,
      0.8 + 0.45 * blink,
      0,
      1 + 0.04 * Math.sin(this.time * 21 + v.id),
      bank,
    );

    // The banked right and up of the body: right = dir × up.
    const c = Math.cos(bank);
    const s = Math.sin(bank);
    const rx = dir.y * n.z - dir.z * n.y;
    const ry = dir.z * n.x - dir.x * n.z;
    const rz = dir.x * n.y - dir.y * n.x;
    side.x = rx * c + n.x * s;
    side.y = ry * c + n.y * s;
    side.z = rz * c + n.z * s;

    // Eye glow: the halo that makes the stare readable from a long way back.
    const ex = pos.x + dir.x * 0.95;
    const ey = pos.y + dir.y * 0.95;
    const ez = pos.z + dir.z * 0.95;
    sprites.sprite(
      SHAPE.glow,
      ex,
      ey,
      ez,
      1.3 + blink * 0.9,
      blink ? YELLOW : ORANGE,
      (0.45 + blink * 0.25) * halo,
    );

    // Exhaust flames: two from the pods, a longer one from the main nozzle.
    const flick = 0.8 + 0.2 * Math.sin(this.time * 61 + v.id * 3);
    for (let p = -1; p <= 1; p++) {
      const off = p * 0.63;
      const back = p === 0 ? 0.85 : 0.55;
      const len = (p === 0 ? 1.5 : 0.95) * flick * grow;
      sprites.streak(
        pos.x + side.x * off - dir.x * (back + len * 0.5),
        pos.y + side.y * off - dir.y * (back + len * 0.5),
        pos.z + side.z * off - dir.z * (back + len * 0.5),
        -dir.x * len,
        -dir.y * len,
        -dir.z * len,
        p === 0 ? 0.5 : 0.32,
        p === 0 ? GOLD : ORANGE,
        0.95,
      );
    }
    this.trail(ctx, v, speed, dt, 1.6, color, 0.85);
  }

  private drawMine(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, r: Vec3): void {
    const sprites = ctx.sprites;
    const color = ENTITY.mine;
    const halo = ctx.budget.halo;
    const armed = e.age >= MINE_ARM_TIME;
    this.hover(e, n, 1.15);
    const bob = Math.sin(this.time * 2.3 + v.id) * 0.1;
    pos.x += n.x * bob;
    pos.y += n.y * bob;
    pos.z += n.z * bob;
    // Slow spin about the surface normal, with a lazy wobble of the axis like a top.
    const ang = this.time * 0.9 + v.id;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const wob = this.time * 1.7 + v.id * 2;
    const tilt = 0.1;
    lean.x = n.x + (t.x * Math.cos(wob) + r.x * Math.sin(wob)) * tilt;
    lean.y = n.y + (t.y * Math.cos(wob) + r.y * Math.sin(wob)) * tilt;
    lean.z = n.z + (t.z * Math.cos(wob) + r.z * Math.sin(wob)) * tilt;
    // Dropped: pops in. Arming: a white flash. Armed: the core throbs like a heartbeat.
    const sinceArmed = e.age - MINE_ARM_TIME;
    const armFlash = armed ? Math.max(0, 1 - sinceArmed / 0.22) : 0;
    const beat = armed ? Math.pow(0.5 + 0.5 * Math.sin(e.age * 9), 3) : 0;
    const scale = popIn(v.shown * 5) * (1 + 0.07 * beat + 0.18 * armFlash);
    this.bodies.mine.add(
      pos.x,
      pos.y,
      pos.z,
      t.x * c + r.x * s,
      t.y * c + r.y * s,
      t.z * c + r.z * s,
      lean.x,
      lean.y,
      lean.z,
      scale,
      armed ? 0.75 + 0.6 * beat : 0.45,
      armFlash * 0.8,
    );

    sprites.sprite(
      SHAPE.glow,
      pos.x,
      pos.y,
      pos.z,
      3.4 + beat * 0.8,
      color,
      (armed ? 0.5 + 0.25 * beat : 0.3) * halo,
    );
    // Beacon on the mast: slow while arming, quick and red once live.
    const blinkRate = armed ? 5 : 1.5;
    const on = e.age * blinkRate - Math.floor(e.age * blinkRate) < 0.5;
    if (on)
      sprites.sprite(
        SHAPE.glow,
        pos.x + lean.x * 0.96 * scale,
        pos.y + lean.y * 0.96 * scale,
        pos.z + lean.z * 0.96 * scale,
        0.9,
        armed ? HOT : WHITE,
        1,
      );
    // The projector beam under it, and what it throws on the road: the danger radius.
    const reach = e.radius > 0 ? e.radius : 1.3;
    const h = Math.max(
      0.2,
      (pos.x - ground.x) * n.x + (pos.y - ground.y) * n.y + (pos.z - ground.z) * n.z - 0.6,
    );
    sprites.streak(
      ground.x + n.x * h * 0.5,
      ground.y + n.y * h * 0.5,
      ground.z + n.z * h * 0.5,
      n.x * h,
      n.y * h,
      n.z * h,
      1.1,
      color,
      armed ? 0.3 : 0.15,
    );
    if (armed) {
      const ring = ctx.rings;
      ring.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach,
        0.16,
        color,
        0.6 + 0.4 * beat,
        10,
        this.time * 1.5,
        0.16 + 0.12 * beat,
      );
      // A sonar ping that keeps sweeping outward.
      const ping = (e.age * 0.9) % 1;
      ring.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * (0.3 + 1.1 * ping),
        0.1,
        WHITE,
        (1 - ping) * 0.7,
      );
    } else {
      // Not live yet: a thin ring closing in as it arms.
      const k = clamp01(e.age / MINE_ARM_TIME);
      ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach * (2 - k), 0.1, color, 0.3 + 0.5 * k);
    }
  }

  private drawComet(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, dt: number): void {
    if (e.phase >= 2) return; // impact: the blast is a one-shot effect
    const sprites = ctx.sprites;
    const rings = ctx.rings;
    const color = ENTITY.comet;
    const halo = ctx.budget.halo;
    const reach = e.radius > 0 ? e.radius : 9;
    const left = Math.max(0, e.ttl - e.age);
    const locked = e.phase >= 1;

    if (!locked) {
      // Tracking: a reticle — spinning dashes closing onto the blast radius, four brackets
      // turning the other way, and a bead in the middle.
      const k = clamp01(e.age / Math.max(0.1, e.ttl - COMET_LOCK_TIME));
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * (2.3 - 1.3 * k),
        0.7,
        color,
        1,
        12,
        this.time * 2.5,
        0.07,
      );
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * (1.1 - 0.5 * k),
        1.0,
        ICE,
        0.9,
        4,
        -this.time * 1.8,
      );
      rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach * 0.14, 0.3, WHITE, 0.9, 0, 0, 0.5);
    } else {
      // Locked: solid, red-hot, flashing, with an inner ring closing on the centre as it arrives.
      const flash = Math.sin(this.time * 38) > 0 ? 1 : 0.55;
      rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach, 1.1, HOT, flash, 0, 0, 0.3 * flash);
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * 0.62,
        0.9,
        ORANGE,
        flash,
        4,
        this.time * 4,
      );
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        Math.max(0.3, reach * clamp01(left / COMET_LOCK_TIME)),
        0.35,
        WHITE,
        0.95,
      );
    }

    // The comet comes down the surface normal, slanting in from behind along the track.
    const up = left * COMET_FALL_SPEED + 1.6;
    const behind = left * COMET_DRIFT_SPEED;
    pos.x = ground.x + n.x * up - t.x * behind;
    pos.y = ground.y + n.y * up - t.y * behind;
    pos.z = ground.z + n.z * up - t.z * behind;
    dir.x = t.x * COMET_DRIFT_SPEED - n.x * COMET_FALL_SPEED;
    dir.y = t.y * COMET_DRIFT_SPEED - n.y * COMET_FALL_SPEED;
    dir.z = t.z * COMET_DRIFT_SPEED - n.z * COMET_FALL_SPEED;
    const len = Math.hypot(dir.x, dir.y, dir.z);
    dir.x /= len;
    dir.y /= len;
    dir.z /= len;
    const shimmer = 0.9 + 0.1 * Math.sin(this.time * 40 + v.id);
    // It tumbles about its line of fall.
    this.bodies.comet.add(
      pos.x,
      pos.y,
      pos.z,
      dir.x,
      dir.y,
      dir.z,
      t.x,
      t.y,
      t.z,
      1,
      shimmer,
      0,
      1.06,
      this.time * 2.6,
    );
    sprites.sprite(
      SHAPE.glow,
      pos.x + dir.x * 0.8,
      pos.y + dir.y * 0.8,
      pos.z + dir.z * 0.8,
      8.5,
      color,
      0.6 * halo,
    );
    sprites.sprite(
      SHAPE.glow,
      pos.x + dir.x * 1.2,
      pos.y + dir.y * 1.2,
      pos.z + dir.z * 1.2,
      4,
      WHITE,
      0.55 * halo,
    );
    // Tail: a broad blue plume, a pale core, and two thin streamers that flutter.
    const tail = 22;
    sprites.streak(
      pos.x - dir.x * tail * 0.5,
      pos.y - dir.y * tail * 0.5,
      pos.z - dir.z * tail * 0.5,
      dir.x * tail,
      dir.y * tail,
      dir.z * tail,
      3.4 * shimmer,
      color,
      0.5,
    );
    sprites.streak(
      pos.x - dir.x * tail * 0.3,
      pos.y - dir.y * tail * 0.3,
      pos.z - dir.z * tail * 0.3,
      dir.x * tail * 0.6,
      dir.y * tail * 0.6,
      dir.z * tail * 0.6,
      1.4,
      ICE,
      0.7,
    );
    for (let j = -1; j <= 1; j += 2) {
      const sway = Math.sin(this.time * 9 + j) * 0.5 + j * 1.1;
      sprites.streak(
        pos.x - dir.x * tail * 0.42 + t.x * sway,
        pos.y - dir.y * tail * 0.42 + t.y * sway,
        pos.z - dir.z * tail * 0.42 + t.z * sway,
        dir.x * tail * 0.7,
        dir.y * tail * 0.7,
        dir.z * tail * 0.7,
        0.5,
        WHITE,
        0.35,
      );
    }
    if (rand() < dt * 40 * ctx.budget.density) {
      sprites.spawn(
        EMBER,
        pos.x - dir.x * 2,
        pos.y - dir.y * 2,
        pos.z - dir.z * 2,
        randSigned() * 4 - dir.x * 6,
        randSigned() * 4 - dir.y * 6,
        randSigned() * 4 - dir.z * 6,
        rand() < 0.5 ? BLUE : ICE,
        1.8,
      );
    }
  }

  private drawPulse(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, r: Vec3): void {
    const color = ENTITY.pulse;
    const reach = e.radius > 0 ? e.radius : 20;
    const k = clamp01(e.age / Math.max(e.ttl, 0.05));
    // The contract puts the live ring radius in `phase`; fall back to age when it is not set.
    const radius = e.phase > 0.01 ? e.phase : reach * k;
    const fade = 1 - 0.6 * k * k;
    const wobble = ctx.reducedMotion ? 0 : 0.35 + radius * 0.02;
    // The wavefront: a fat rippling band, a white lip just inside it, and a faint echo behind.
    ctx.rings.ring(
      ground.x,
      ground.y,
      ground.z,
      n.x,
      n.y,
      n.z,
      radius,
      1.1,
      color,
      fade,
      0,
      this.time * 6,
      0.05,
      wobble,
    );
    ctx.rings.ring(
      ground.x,
      ground.y,
      ground.z,
      n.x,
      n.y,
      n.z,
      radius * 0.8,
      0.3,
      WHITE,
      fade * 0.7,
      0,
      -this.time * 4,
      0,
      wobble * 0.6,
    );
    ctx.rings.ring(
      ground.x,
      ground.y,
      ground.z,
      n.x,
      n.y,
      n.z,
      radius * 0.55,
      0.25,
      WHITE,
      fade * 0.4,
      18,
      this.time * 3,
    );
    // Arcs standing on the wavefront, so the wave has height as well as reach.
    const arcs = ctx.reducedMotion ? 0 : ctx.budget.density < 0.6 ? 5 : 9;
    const turn = v.id + this.time * 2;
    for (let j = 0; j < arcs; j++) {
      const a = turn + (j / arcs) * 6.2832;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      const h = 1.4 + rand() * 1.4;
      ctx.sprites.zap(
        ground.x + t.x * ca + r.x * sa + n.x * h * 0.5,
        ground.y + t.y * ca + r.y * sa + n.y * h * 0.5,
        ground.z + t.z * ca + r.z * sa + n.z * h * 0.5,
        n.x * h,
        n.y * h,
        n.z * h,
        0.9,
        j % 2 === 0 ? color : WHITE,
        fade,
        Math.floor(rand() * 40),
      );
    }
  }

  dispose(): void {
    this.bodies.bolt.dispose();
    this.bodies.seeker.dispose();
    this.bodies.mine.dispose();
    this.bodies.comet.dispose();
    this.bodies.rock.dispose();
    this.material.dispose();
  }
}
