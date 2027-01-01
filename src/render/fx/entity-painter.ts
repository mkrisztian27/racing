/**
 * How each kind of entity is drawn for one frame: a body from the instanced pools plus glows,
 * trails and road markings from the shared batches, all standing on the entity's track frame.
 */
import { clamp01, distance, vec3, type Vec3 } from '@/core/math';
import type { EntityKind, EntityState, IWorld } from '@/core/sim';
import { makeFrame } from '@/core/track';
import type { FxContext } from './context';
import { BodyPool, type BodyKind } from './models';
import { BLUE, ENTITY, HOT, ICE, WHITE, type Rgb } from './palette';
import { rand, randSigned } from './random';
import { SHAPE } from './sprites';
import { EMBER, TRAIL } from './styles';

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

export class EntityPainter {
  readonly bodies: Record<BodyKind, BodyPool> = {
    bolt: new BodyPool('bolt', 16),
    seeker: new BodyPool('seeker', 8),
    mine: new BodyPool('mine', 24),
    comet: new BodyPool('comet', 2),
  };
  /** Seconds of animation time, advanced by the layer once per frame. */
  time = 0;

  begin(dt: number): void {
    this.time += dt;
    this.bodies.bolt.begin();
    this.bodies.seeker.begin();
    this.bodies.mine.begin();
    this.bodies.comet.begin();
  }

  end(): void {
    this.bodies.bolt.end();
    this.bodies.seeker.end();
    this.bodies.mine.end();
    this.bodies.comet.end();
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
        this.drawComet(ctx, e, n, f.t, dt);
        break;
      case 'pulse':
        this.drawPulse(ctx, e, n);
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
    this.hover(e, n, 0.7);
    const grow = Math.min(1, v.shown * 10);
    this.bodies.bolt.add(pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, n.x, n.y, n.z, 0.9 * grow);
    const flicker = 0.75 + 0.25 * Math.sin(this.time * 47 + v.id);
    sprites.sprite(SHAPE.glow, pos.x, pos.y, pos.z, 4.2 * flicker, color, 0.8);
    // Crackle: a few short arcs that jump to a new place every frame.
    const arcs = ctx.budget.density < 0.6 ? 2 : 3;
    for (let j = 0; j < arcs; j++) {
      const ox = randSigned() * 0.5;
      const oy = randSigned() * 0.5;
      const oz = randSigned() * 0.5;
      sprites.streak(
        pos.x + ox,
        pos.y + oy,
        pos.z + oz,
        randSigned() * 1.3,
        randSigned() * 1.3,
        randSigned() * 1.3,
        0.13,
        WHITE,
        0.9,
      );
    }
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, 1.1, 0.5, color, 0.3, 0, 0, 0.35);
    this.trail(ctx, v, speed, dt, 0.9, color, 1);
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
    this.hover(e, n, 1.0);
    const bob = Math.sin(this.time * 6 + v.id) * 0.12;
    pos.x += n.x * bob;
    pos.y += n.y * bob;
    pos.z += n.z * bob;
    const grow = Math.min(1, v.shown * 8);
    this.bodies.seeker.add(pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, n.x, n.y, n.z, grow);

    // The eye blinks faster as it closes on its target.
    let urgency = 0;
    const target = e.target >= 0 ? world.karts[e.target] : undefined;
    if (target) urgency = 1 - clamp01(distance(pos, target.pos) / 60);
    const blink = Math.sin(e.age * (14 + 50 * urgency)) > 0 ? 1 : 0;
    const ex = pos.x + dir.x * 0.8;
    const ey = pos.y + dir.y * 0.8;
    const ez = pos.z + dir.z * 0.8;
    sprites.sprite(SHAPE.glow, ex, ey, ez, 1.6 + blink * 2.2, color, 0.6 + blink * 0.4);
    sprites.sprite(SHAPE.disc, ex, ey, ez, 0.5, blink ? WHITE : HOT, 1, 1);

    // Thruster pods either side of the body: right = dir × up.
    side.x = dir.y * n.z - dir.z * n.y;
    side.y = dir.z * n.x - dir.x * n.z;
    side.z = dir.x * n.y - dir.y * n.x;
    for (let s = -1; s <= 1; s += 2) {
      sprites.sprite(
        SHAPE.glow,
        pos.x - dir.x * 0.6 + side.x * 0.72 * s,
        pos.y - dir.y * 0.6 + side.y * 0.72 * s,
        pos.z - dir.z * 0.6 + side.z * 0.72 * s,
        0.9,
        HOT,
        0.9,
      );
    }
    this.trail(ctx, v, speed, dt, 0.8, color, 0.8);
  }

  private drawMine(ctx: FxContext, e: EntityState, v: EntityVisual, n: Vec3, t: Vec3, r: Vec3): void {
    const color = ENTITY.mine;
    this.hover(e, n, 0.8);
    const armed = e.age >= MINE_ARM_TIME;
    // Slow spin about the surface normal; a quick throb once armed.
    const ang = this.time * 1.3 + v.id;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const throb = 1 + Math.sin(e.age * (armed ? 14 : 5)) * (armed ? 0.09 : 0.04);
    const grow = Math.min(1, v.shown * 6);
    this.bodies.mine.add(
      pos.x,
      pos.y,
      pos.z,
      t.x * c + r.x * s,
      t.y * c + r.y * s,
      t.z * c + r.z * s,
      n.x,
      n.y,
      n.z,
      throb * grow,
    );

    const blinkRate = armed ? 5 : 1.5;
    const on = e.age * blinkRate - Math.floor(e.age * blinkRate) < 0.5;
    ctx.sprites.sprite(SHAPE.glow, pos.x, pos.y, pos.z, on ? 2.6 : 1.8, color, on ? 0.7 : 0.3);
    if (on)
      ctx.sprites.sprite(
        SHAPE.disc,
        pos.x + n.x * 1.0,
        pos.y + n.y * 1.0,
        pos.z + n.z * 1.0,
        0.3,
        armed ? HOT : WHITE,
        1,
        1,
      );
    // The danger radius, drawn on the road once it is live.
    const reach = e.radius > 0 ? e.radius : 1.3;
    if (armed)
      ctx.rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach,
        0.14,
        color,
        on ? 0.85 : 0.45,
        10,
        this.time * 1.5,
      );
  }

  private drawComet(ctx: FxContext, e: EntityState, n: Vec3, t: Vec3, dt: number): void {
    if (e.phase >= 2) return; // impact: the blast is a one-shot effect
    const sprites = ctx.sprites;
    const rings = ctx.rings;
    const color = ENTITY.comet;
    const reach = e.radius > 0 ? e.radius : 9;
    const left = Math.max(0, e.ttl - e.age);
    const locked = e.phase >= 1;

    if (!locked) {
      // Tracking: a wide dashed ring that tightens onto the blast radius as the lock approaches.
      const k = clamp01(e.age / Math.max(0.1, e.ttl - COMET_LOCK_TIME));
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        reach * (2.3 - 1.3 * k),
        0.9,
        color,
        1,
        12,
        this.time * 2.5,
        0.08,
      );
      rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach * 0.16, 0.25, ICE, 0.8);
    } else {
      // Locked: solid, flashing, with an inner ring closing on the centre as the comet arrives.
      const flash = Math.sin(this.time * 38) > 0 ? 1 : 0.55;
      rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, reach, 1.1, HOT, flash, 0, 0, 0.3 * flash);
      rings.ring(
        ground.x,
        ground.y,
        ground.z,
        n.x,
        n.y,
        n.z,
        Math.max(0.3, reach * clamp01(left / COMET_LOCK_TIME)),
        0.3,
        WHITE,
        0.9,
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
    this.bodies.comet.add(pos.x, pos.y, pos.z, dir.x, dir.y, dir.z, t.x, t.y, t.z, 1);
    sprites.sprite(SHAPE.glow, pos.x, pos.y, pos.z, 9, color, 0.7);
    sprites.sprite(SHAPE.glow, pos.x, pos.y, pos.z, 4.5, WHITE, 0.8);
    const tail = 22;
    sprites.streak(
      pos.x - dir.x * tail * 0.5,
      pos.y - dir.y * tail * 0.5,
      pos.z - dir.z * tail * 0.5,
      dir.x * tail,
      dir.y * tail,
      dir.z * tail,
      3.2,
      color,
      0.55,
    );
    sprites.streak(
      pos.x - dir.x * tail * 0.3,
      pos.y - dir.y * tail * 0.3,
      pos.z - dir.z * tail * 0.3,
      dir.x * tail * 0.6,
      dir.y * tail * 0.6,
      dir.z * tail * 0.6,
      1.3,
      ICE,
      0.7,
    );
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

  private drawPulse(ctx: FxContext, e: EntityState, n: Vec3): void {
    const color = ENTITY.pulse;
    const reach = e.radius > 0 ? e.radius : 20;
    const k = clamp01(e.age / Math.max(e.ttl, 0.05));
    // The contract puts the live ring radius in `phase`; fall back to age when it is not set.
    const radius = e.phase > 0.01 ? e.phase : reach * k;
    const fade = 1 - 0.7 * k;
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, radius, 0.9, color, fade);
    ctx.rings.ring(ground.x, ground.y, ground.z, n.x, n.y, n.z, radius * 0.72, 0.3, WHITE, fade * 0.6);
  }

  dispose(): void {
    this.bodies.bolt.dispose();
    this.bodies.seeker.dispose();
    this.bodies.mine.dispose();
    this.bodies.comet.dispose();
  }
}
