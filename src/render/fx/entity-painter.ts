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
import { BLUE, DEEP_RED, ENTITY, GOLD, HOT, ICE, ORANGE, PALE_VIOLET, VIOLET, WHITE, type Rgb } from './palette';
import { rand, randSigned } from './random';
import { SHAPE } from './sprites';
import { EMBER, SPARK, TRAIL } from './styles';

/** Visual timings. They mirror the item rules (design §6.2, §18.4) but only affect how things look. */
const MINE_ARM_TIME = 0.4;
const COMET_LOCK_TIME = 1;
const COMET_FALL_SPEED = 38;
const COMET_DRIFT_SPEED = 46;
/** Bodies are drawn bigger than their hit radius: they have to read from 15 m back on a phone. */
const MINE_SCALE = 1.4;
const SEEKER_SCALE = 1.35;
const BOLT_SCALE = 1.3;
const COMET_SCALE = 1.1;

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
/** Solid chunks thrown out of whatever has just broken. */
const MAX_DEBRIS = 24;
/** Chunks nearer the camera than this are drawn smaller, by the square of the distance. */
const NEAR_RANGE = 7;
const D_STRIDE = 15; // pos 3, vel 3, up 3, life, size, colour 3, flatness

/** Fills `side` with the unit vector to the right of the scratch `dir` on a surface with normal n. */
function rightOf(n: Vec3): void {
  side.x = dir.y * n.z - dir.z * n.y;
  side.y = dir.z * n.x - dir.x * n.z;
  side.z = dir.x * n.y - dir.y * n.x;
  const l = Math.hypot(side.x, side.y, side.z) || 1;
  side.x /= l;
  side.y /= l;
  side.z /= l;
}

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
  private eyeX = 0;
  private eyeY = 0;
  private eyeZ = 0;

  constructor(detail: Detail = 1) {
    this.bodies = {
      bolt: new BodyPool('bolt', 12, this.material, detail),
      seeker: new BodyPool('seeker', 8, this.material, detail),
      mine: new BodyPool('mine', 16, this.material, detail),
      comet: new BodyPool('comet', 2, this.material, detail),
      rock: new BodyPool('rock', MAX_DEBRIS, this.material, detail),
    };
  }

  /** Where the camera is: chunks that fly up to it shrink instead of filling the picture. */
  setEye(x: number, y: number, z: number): void {
    this.eyeX = x;
    this.eyeY = y;
    this.eyeZ = z;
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

  /**
   * Throws `count` solid chunks out of a point on a surface whose normal is `up`.
   *   size   metres across, varied per chunk      speed  how hard they are thrown
   *   flat   1 = a cut gem, below 1 = a flat plate (bubble skin)
   *   inherit  velocity added to every chunk (the kart the thing was riding on)
   */
  throwChunks(
    at: Vec3,
    up: Vec3,
    count: number,
    color: Rgb,
    size: number,
    speed: number,
    flat = 1,
    inherit: Vec3 | null = null,
  ): void {
    for (let j = 0; j < Math.min(count, MAX_DEBRIS); j++) {
      const o = this.debrisCursor * D_STRIDE;
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
      const d = this.debris;
      const lift = speed * (0.55 + rand() * 0.6);
      let vx = randSigned() * speed * 0.7;
      let vy = randSigned() * speed * 0.7;
      let vz = randSigned() * speed * 0.7;
      // Keep the sideways scatter in the surface, then add the lift along its normal.
      const into = vx * up.x + vy * up.y + vz * up.z;
      vx += up.x * (lift - into);
      vy += up.y * (lift - into);
      vz += up.z * (lift - into);
      if (inherit) {
        vx += inherit.x;
        vy += inherit.y;
        vz += inherit.z;
      }
      d[o] = at.x + up.x * 0.4;
      d[o + 1] = at.y + up.y * 0.4;
      d[o + 2] = at.z + up.z * 0.4;
      d[o + 3] = vx;
      d[o + 4] = vy;
      d[o + 5] = vz;
      d[o + 6] = up.x;
      d[o + 7] = up.y;
      d[o + 8] = up.z;
      d[o + 9] = 0.7 + rand() * 0.45;
      d[o + 10] = size * (0.6 + rand() * 0.8);
      d[o + 11] = color.r;
      d[o + 12] = color.g;
      d[o + 13] = color.b;
      d[o + 14] = flat;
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
      // They tumble, and shrink away rather than fade. Within 6 m of the camera they shrink with
      // the distance, and are gone before they reach the lens.
      const near = Math.hypot(d[o]! - this.eyeX, d[o + 1]! - this.eyeY, d[o + 2]! - this.eyeZ);
      if (near < 1.2) continue;
      const shrink = Math.min(1, life * 2.2) * Math.min(1, (near * near) / (NEAR_RANGE * NEAR_RANGE));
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
        1,
        0,
        d[o + 14]!,
        life * 9 + j,
        d[o + 11]!,
        d[o + 12]!,
        d[o + 13]!,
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
    const height = 1.15;
    this.hover(e, n, height);
    if (e.bounces !== v.bounces) {
      // It has just come off a wall: squash flat, flash, and spit sparks back across the road.
      v.bounces = e.bounces;
      v.squashT = BOUNCE_SQUASH;
      const count = ctx.budget.density < 0.6 ? 3 : 6;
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
      ctx.rings.spawn(ground.x, ground.y, ground.z, n.x, n.y, n.z, 0.5, 2.6, 0.6, 0.2, 0.25, color, 0.95);
    }
    v.squashT = Math.max(0, v.squashT - dt);
    const squash = v.squashT / BOUNCE_SQUASH;
    const flicker = 0.8 + 0.2 * Math.sin(this.time * 47 + v.id);
    const size = BOLT_SCALE * popIn(v.shown * 8);
    const spin = this.time * 9 + v.id;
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
      size,
      0.85 + 0.3 * flicker,
      squash * 0.7,
      1 + 0.05 * Math.sin(this.time * 33 + v.id) - 0.45 * squash,
      spin,
    );
    // The plasma's halo, kept smaller than the gap to the road so the road never cuts it.
    sprites.sprite(
      SHAPE.glow,
      pos.x + dir.x * 0.75 * size,
      pos.y + dir.y * 0.75 * size,
      pos.z + dir.z * 0.75 * size,
      height * 1.9 * flicker,
      color,
      0.7 * ctx.budget.halo,
    );
    // Crackle: two short arcs that jump round the hoop at the tail.
    rightOf(n);
    const hop = Math.floor(this.time * 18);
    for (let j = 0; j < 2; j++) {
      const a = ((hop * 2.399 + j * 3.3 + v.id) % 6.2832) + this.time * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const reach = 0.72 * size;
      const len = 1.15 * size;
      sprites.zap(
        pos.x - dir.x * 0.66 * size + (side.x * c + n.x * s) * reach,
        pos.y - dir.y * 0.66 * size + (side.y * c + n.y * s) * reach,
        pos.z - dir.z * 0.66 * size + (side.z * c + n.z * s) * reach,
        (-side.x * s + n.x * c) * len,
        (-side.y * s + n.y * c) * len,
        (-side.z * s + n.z * c) * len,
        0.55 * size,
        j === 0 ? WHITE : color,
        0.95,
        hop + j * 7,
      );
    }
    // Its light on the road: a pool that is gone well before the edge of its quad.
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, 2.4, 2.4, color, 0.55 * flicker, 0, 0, -1);
    this.trail(ctx, v, speed, dt, 1.0 * size, color, 1.0);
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
    const halo = ctx.budget.halo;
    this.hover(e, n, 1.25);
    const bob = Math.sin(this.time * 6 + v.id) * 0.12;
    pos.x += n.x * bob;
    pos.y += n.y * bob;
    pos.z += n.z * bob;
    const grow = popIn(v.shown * 6);
    const size = SEEKER_SCALE * grow;

    // The eye blinks faster as it closes on its target.
    let urgency = 0;
    const target = e.target >= 0 ? world.karts[e.target] : undefined;
    if (target) urgency = 1 - clamp01(distance(pos, target.pos) / 60);
    const blink = Math.sin(e.age * (14 + 50 * urgency)) > 0 ? 1 : 0;

    // The nose hunts from side to side, and the body rolls slowly and banks into its turns.
    rightOf(n);
    const wag = ctx.reducedMotion ? 0 : Math.sin(this.time * 5.1 + v.id) * 0.07;
    const nod = ctx.reducedMotion ? 0 : Math.sin(this.time * 3.7 + v.id * 2) * 0.05;
    dir.x += side.x * wag + n.x * nod;
    dir.y += side.y * wag + n.y * nod;
    dir.z += side.z * wag + n.z * nod;
    const dl = Math.hypot(dir.x, dir.y, dir.z);
    dir.x /= dl;
    dir.y /= dl;
    dir.z /= dl;
    const bank = Math.max(-0.7, Math.min(0.7, -e.vd * 0.07)) + Math.sin(this.time * 1.3 + v.id) * 0.22;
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
      size,
      0.85 + 0.4 * blink,
      0,
      1 + 0.03 * Math.sin(this.time * 21 + v.id),
      bank,
    );

    // The banked right of the body.
    const c = Math.cos(bank);
    const s = Math.sin(bank);
    rightOf(n);
    const bx = side.x * c + n.x * s;
    const by = side.y * c + n.y * s;
    const bz = side.z * c + n.z * s;

    // Pupil glow: the stare, readable from a long way back.
    sprites.sprite(
      SHAPE.glow,
      pos.x + dir.x * 0.9 * size,
      pos.y + dir.y * 0.9 * size,
      pos.z + dir.z * 0.9 * size,
      (1.2 + blink * 0.7) * size,
      GOLD,
      (0.4 + blink * 0.25) * halo,
    );

    // Exhaust: one teardrop from the main nozzle, no longer than the body, and a small one
    // from each pod, all in the one accent colour.
    const flick = 0.82 + 0.18 * Math.sin(this.time * 61 + v.id * 3);
    for (let p = -1; p <= 1; p++) {
      const off = p * 0.58 * size;
      const back = (p === 0 ? 0.78 : 0.5) * size;
      const len = (p === 0 ? 1.45 : 0.7) * flick * size;
      sprites.shape(
        SHAPE.flame,
        pos.x + bx * off - dir.x * (back + len * 0.5),
        pos.y + by * off - dir.y * (back + len * 0.5),
        pos.z + bz * off - dir.z * (back + len * 0.5),
        -dir.x * len,
        -dir.y * len,
        -dir.z * len,
        (p === 0 ? 0.62 : 0.34) * size,
        GOLD,
        1,
        1,
        v.id + p,
      );
    }
    this.trail(ctx, v, speed, dt, 2.1 * size, DEEP_RED, 1.15);
  }

  private drawMine(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, r: Vec3): void {
    const sprites = ctx.sprites;
    const color = ENTITY.mine;
    const halo = ctx.budget.halo;
    const armed = e.age >= MINE_ARM_TIME;
    const height = 1.55;
    this.hover(e, n, height);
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
    // Dropped: pops in. Just before it arms it gathers itself, then flashes white. Armed: the
    // core throbs like a heartbeat, in time with the beacon.
    const sinceArmed = e.age - MINE_ARM_TIME;
    const armFlash = armed ? Math.max(0, 1 - sinceArmed / 0.22) : 0;
    const beat = armed ? Math.pow(0.5 + 0.5 * Math.sin(e.age * 9), 3) : 0;
    const gather = armed ? 0 : Math.sin(clamp01((e.age - MINE_ARM_TIME + 0.18) / 0.18) * Math.PI) * -0.06;
    const scale = MINE_SCALE * popIn(v.shown * 5) * (1 + 0.06 * beat + 0.14 * armFlash + gather);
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
      armed ? 0.7 + 0.7 * beat : 0.45,
      armFlash * 0.8,
    );

    sprites.sprite(
      SHAPE.glow,
      pos.x,
      pos.y,
      pos.z,
      Math.min(height * 1.9, 2.8 + beat * 0.6),
      color,
      (armed ? 0.45 + 0.25 * beat : 0.25) * halo,
    );
    // The beacon: a lamp on the mast and, once live, a column of light two metres tall that
    // pulses with it, so a mine can be picked out from far down the road.
    const top = 1.0 * scale;
    const blinkRate = armed ? 5 : 1.5;
    const on = e.age * blinkRate - Math.floor(e.age * blinkRate) < 0.5;
    if (on)
      sprites.sprite(
        SHAPE.glow,
        pos.x + lean.x * top,
        pos.y + lean.y * top,
        pos.z + lean.z * top,
        1.1,
        armed ? HOT : WHITE,
        1,
      );
    if (armed) {
      const tall = 2.2 + 0.5 * beat;
      sprites.shape(
        SHAPE.column,
        pos.x + lean.x * (top + tall * 0.5),
        pos.y + lean.y * (top + tall * 0.5),
        pos.z + lean.z * (top + tall * 0.5),
        n.x * tall,
        n.y * tall,
        n.z * tall,
        0.42,
        color,
        0.45 + 0.5 * beat,
        1,
        v.id,
      );
    }
    // What the projector throws on the road: the danger radius.
    const reach = e.radius > 0 ? e.radius : 1.3;
    if (armed) {
      const ring = ctx.rings;
      ring.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * 1.08,
        0.4,
        color,
        0.7 + 0.3 * beat,
        8,
        this.time * 1.5,
        0.14 + 0.12 * beat,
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
        0.22,
        PALE_VIOLET,
        (1 - ping) * 0.7,
      );
    } else {
      // Not live yet: a ring closing in as it arms.
      const k = clamp01(e.age / MINE_ARM_TIME);
      ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach * (2 - k), 0.3, color, 0.3 + 0.5 * k);
    }
  }

  private drawComet(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, dt: number): void {
    if (e.phase >= 2) return; // impact: the blast is a one-shot effect
    const sprites = ctx.sprites;
    const rings = ctx.rings;
    const color = ENTITY.comet;
    const halo = ctx.budget.halo;
    const reach = e.radius > 0 ? e.radius : 5.5;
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
        0.8,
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
      rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach * 0.14, 0.4, WHITE, 0.9, 0, 0, 0.5);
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
        0.45,
        WHITE,
        0.95,
      );
    }

    // The comet comes down at a slant from AHEAD along the track, so whoever it is meant for
    // sees it growing in the sky in front of them.
    const up = left * COMET_FALL_SPEED + 1.6;
    const ahead = left * COMET_DRIFT_SPEED;
    pos.x = ground.x + n.x * up + t.x * ahead;
    pos.y = ground.y + n.y * up + t.y * ahead;
    pos.z = ground.z + n.z * up + t.z * ahead;
    dir.x = -t.x * COMET_DRIFT_SPEED - n.x * COMET_FALL_SPEED;
    dir.y = -t.y * COMET_DRIFT_SPEED - n.y * COMET_FALL_SPEED;
    dir.z = -t.z * COMET_DRIFT_SPEED - n.z * COMET_FALL_SPEED;
    const len = Math.hypot(dir.x, dir.y, dir.z);
    dir.x /= len;
    dir.y /= len;
    dir.z /= len;
    const shimmer = 0.9 + 0.1 * Math.sin(this.time * 40 + v.id);
    // It rolls about its line of fall.
    this.bodies.comet.add(
      pos.x,
      pos.y,
      pos.z,
      dir.x,
      dir.y,
      dir.z,
      n.x,
      n.y,
      n.z,
      COMET_SCALE,
      shimmer,
      0,
      1.04,
      this.time * 2.2,
    );
    sprites.sprite(
      SHAPE.glow,
      pos.x + dir.x * 0.8,
      pos.y + dir.y * 0.8,
      pos.z + dir.z * 0.8,
      7.5,
      color,
      0.5 * halo,
    );
    // The model carries its own two-stage tail; this is the soft plume round it.
    const tail = 16;
    sprites.streak(
      pos.x - dir.x * tail * 0.5,
      pos.y - dir.y * tail * 0.5,
      pos.z - dir.z * tail * 0.5,
      dir.x * tail,
      dir.y * tail,
      dir.z * tail,
      3.4 * shimmer,
      color,
      0.45,
    );
    // The last second: a streak of light down the sky along its line of fall.
    if (left < 1) {
      const streak = 70;
      const a = clamp01((1 - left) * 4);
      sprites.shape(
        SHAPE.column,
        pos.x - dir.x * (streak * 0.5 + 6),
        pos.y - dir.y * (streak * 0.5 + 6),
        pos.z - dir.z * (streak * 0.5 + 6),
        dir.x * streak,
        dir.y * streak,
        dir.z * streak,
        1.3,
        ICE,
        0.7 * a,
        1,
        v.id,
      );
    }
    if (rand() < dt * 30 * ctx.budget.density) {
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
    // Where the wave touches the road: one fat band with a violet echo just behind it.
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, radius, 0.7, color, fade, 0, 0, 0.04);
    ctx.rings.ring(
      ground.x,
      ground.y,
      ground.z,
      n.x,
      n.y,
      n.z,
      radius * 0.86,
      0.35,
      VIOLET,
      fade * 0.8,
      24,
      this.time * 3,
    );
    // The wave itself: a low wall of energy racing outward, built from panels standing on the
    // road round the circle, each turned to face the camera.
    const panels = ctx.budget.density < 0.6 ? 12 : 20;
    const width = ((6.2832 * radius) / panels) * 1.25 + 0.3;
    const tall = ctx.reducedMotion ? 0.6 : 0.75;
    for (let j = 0; j < panels; j++) {
      const a = (j / panels) * 6.2832 + v.id;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      ctx.sprites.shape(
        SHAPE.wall,
        ground.x + t.x * ca + r.x * sa + n.x * tall * 0.5,
        ground.y + t.y * ca + r.y * sa + n.y * tall * 0.5,
        ground.z + t.z * ca + r.z * sa + n.z * tall * 0.5,
        n.x * tall,
        n.y * tall,
        n.z * tall,
        width,
        color,
        fade,
        1,
        j * 3,
      );
    }
    // A few fat forked arcs standing on the wave.
    const arcs = ctx.reducedMotion ? 0 : ctx.budget.density < 0.6 ? 3 : 5;
    const hop = Math.floor(this.time * 14);
    for (let j = 0; j < arcs; j++) {
      const a = v.id + hop * 1.7 + (j / arcs) * 6.2832;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      const h = 2.2 + ((hop + j * 5) % 4) * 0.4;
      ctx.sprites.zap(
        ground.x + t.x * ca + r.x * sa + n.x * h * 0.5,
        ground.y + t.y * ca + r.y * sa + n.y * h * 0.5,
        ground.z + t.z * ca + r.z * sa + n.z * h * 0.5,
        n.x * h,
        n.y * h,
        n.z * h,
        1.5,
        j % 2 === 0 ? color : WHITE,
        fade,
        hop + j * 11,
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
