/**
 * Effects that follow the karts' state frame by frame: drift marks and sparks, boost flames,
 * slipstream strands, the warp tunnel, off-road dust, spin-out sparkles, the shield bubble, the
 * rescue beam, the prize that pops up after a pickup, the local kart's rank arrow and "you are
 * being targeted" rings — and, for the local kart, the screen-space speed lines and corner tint.
 *
 * Everything is placed in the kart's own frame (pos, fwd, up, right = fwd × up), on the
 * nozzles and rear corners the kart models publish.
 */
import { clamp01, cross, damp, lerp, normalize, vec3 } from '@/core/math';
import type { IWorld, KartState } from '@/core/sim';
import { PILOTS } from '@/core/catalog';
import { Item, MAX_KARTS } from '@/core/types';
import { getKartLayout, type ChassisLayout } from '@/render/karts';
import type { FxContext } from './context';
import {
  BLUE,
  CYAN,
  DRIFT_TIER,
  GOLD,
  GREEN,
  ICE,
  MAGENTA,
  ORANGE,
  RED,
  WHITE,
  itemColor,
  type Rgb,
} from './palette';
import { rand, randRange, randSigned } from './random';
import { SHAPE } from './sprites';
import { DRIFT_SPARK, EMBER, FLAME, PUFF, RING_POP, SKID, SPARKLE, TWINKLE, WIND } from './styles';

/** Where the effects attach on a kart: the published layout plus what the thrusters are. */
interface Attach extends ChassisLayout {
  /** Sideways offset of each thruster (0 = one thruster on the centre line) and its radius. */
  nozzleX: number;
  nozzleR: number;
}

// The thrusters of the three chassis (render/karts/chassis.ts builds them at these offsets).
const THRUSTERS = { light: [0, 0.25], medium: [0.34, 0.22], heavy: [0.4, 0.3] } as const;
const ATTACH = new Map<string, Attach>();

function layoutOf(k: KartState): Attach {
  const pilot = k.setup.pilot;
  let a = ATTACH.get(pilot);
  if (!a) {
    const [nozzleX, nozzleR] = THRUSTERS[PILOTS[pilot].weight];
    a = { ...getKartLayout(pilot), nozzleX, nozzleR };
    ATTACH.set(pilot, a);
  }
  return a;
}

const at = vec3();
const P = vec3();
const F = vec3();
const U = vec3();
const R = vec3();

/** Fills the scratch pose (P, F, U, R) with the kart's pose between the last two ticks. */
function pose(k: KartState, alpha: number): void {
  lerp(P, k.prevPos, k.pos, alpha);
  normalize(F, lerp(F, k.prevFwd, k.fwd, alpha));
  normalize(U, lerp(U, k.prevUp, k.up, alpha));
  cross(R, F, U);
  normalize(R, R);
}

const ARROW_TIME = 0.8;
/** The rank chevron is 0.6 of a kart's width across (the sprite's quad is a little larger than the chevron). */
const ARROW_SIZE = 1.25;
/** A flame is never longer than 0.8 of a kart. */
const MAX_FLAME = 1.9;
const POP_TIME = 0.08;
const PRIZE_TIME = 0.55;
const TARGET_TIME = 1.2;
const HIT_FLASH_TIME = 0.28;
/** No more than this many particles per emitter per frame, however long the frame was. */
const MAX_PER_FRAME = 4;
const SHIELD_RGB = itemColor(Item.Shield);
/** Metres between the hoops of the warp tunnel. */
const HOOP_GAP = 7;
const KICK_TIME = 0.25;
const KICK_STAGGER = 0.09;

export class KartEffects {
  private readonly arrowT = new Float32Array(MAX_KARTS);
  private readonly arrowUp = new Uint8Array(MAX_KARTS);
  private readonly targetT = new Float32Array(MAX_KARTS);
  private readonly targetComet = new Uint8Array(MAX_KARTS);
  private readonly hitT = new Float32Array(MAX_KARTS);
  private readonly hitColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(WHITE);
  private readonly boostColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(ORANGE);
  private readonly turboColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(ORANGE);
  private readonly skidAcc = new Float32Array(MAX_KARTS);
  private readonly sparkAcc = new Float32Array(MAX_KARTS);
  private readonly flameAcc = new Float32Array(MAX_KARTS);
  private readonly windAcc = new Float32Array(MAX_KARTS);
  private readonly dustAcc = new Float32Array(MAX_KARTS);
  private readonly kickT = new Float32Array(MAX_KARTS);
  private readonly kickSize = new Float32Array(MAX_KARTS);
  private readonly kickCount = new Uint8Array(MAX_KARTS);
  private readonly turboTriple = new Uint8Array(MAX_KARTS);
  private readonly shieldAge = new Float32Array(MAX_KARTS).fill(-1);
  private readonly popT = new Float32Array(MAX_KARTS);
  private readonly prizeT = new Float32Array(MAX_KARTS);
  private readonly prizeColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(WHITE);
  private boostLevel = 0;
  private warpLevel = 0;
  private slipLevel = 0;
  private local = 0;
  private time = 0;

  /**
   * Shows a small arrow over the local kart when it gains (up) or loses (down) a place. Other
   * karts get none: eight karts trading places would fill the view with badges.
   */
  showRankArrow(kart: number, gained: boolean): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.arrowT[kart] = ARROW_TIME;
    this.arrowUp[kart] = gained ? 1 : 0;
  }

  showTargeted(kart: number, byComet: boolean): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.targetT[kart] = TARGET_TIME;
    this.targetComet[kart] = byComet ? 1 : 0;
  }

  showHit(kart: number, color: Rgb): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.hitT[kart] = HIT_FLASH_TIME;
    this.hitColor[kart] = color;
  }

  /** Colour of a kart's current boost: its flames, its wake and (for the local kart) the speed lines. */
  setBoostTint(kart: number, color: Rgb): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.boostColor[kart] = color;
  }

  /** Remembers which turbo item a kart has just burnt, for the boost that follows. */
  setTurbo(kart: number, color: Rgb, triple: boolean): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.turboColor[kart] = color;
    this.turboTriple[kart] = triple ? 1 : 0;
  }

  /** True once, after a Triple Turbo was burnt. */
  takeTriple(kart: number): boolean {
    const triple = this.turboTriple[kart] === 1;
    this.turboTriple[kart] = 0;
    return triple;
  }

  /** The bubble round a kart swells for a blink, then bursts. */
  showShieldPop(kart: number): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.popT[kart] = POP_TIME;
  }

  /** A glowing token of the item a kart has just won pops up above it. */
  showPrize(kart: number, color: Rgb): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    this.prizeT[kart] = PRIZE_TIME;
    this.prizeColor[kart] = color;
  }

  /** Rings of exhaust shot off the back of a kart as a boost starts: never more than two. */
  showKick(kart: number, size: number, count = 1): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
    count = Math.min(2, count);
    this.kickCount[kart] = count;
    this.kickSize[kart] = size;
    this.kickT[kart] = KICK_TIME + KICK_STAGGER * (count - 1);
  }

  turboTint(kart: number): Rgb {
    return this.turboColor[kart] ?? ORANGE;
  }

  reset(): void {
    this.arrowT.fill(0);
    this.targetT.fill(0);
    this.hitT.fill(0);
    this.skidAcc.fill(0);
    this.sparkAcc.fill(0);
    this.flameAcc.fill(0);
    this.windAcc.fill(0);
    this.dustAcc.fill(0);
    this.kickT.fill(0);
    this.turboTriple.fill(0);
    this.shieldAge.fill(-1);
    this.popT.fill(0);
    this.prizeT.fill(0);
    this.boostLevel = this.warpLevel = this.slipLevel = 0;
  }

  update(ctx: FxContext, world: IWorld, localKart: number, alpha: number, dt: number, aspect: number): void {
    this.time += dt;
    this.local = localKart;
    const karts = world.karts;
    const n = Math.min(karts.length, MAX_KARTS);
    for (let i = 0; i < n; i++) {
      const k = karts[i]!;
      const local = i === localKart;
      pose(k, alpha);
      ctx.sprites.setUp(U.x, U.y, U.z);
      if (local || ctx.budget.othersTrails) this.trails(ctx, k, i, dt);
      this.markers(ctx, k, i, dt);
    }

    const me = karts[localKart];
    const boosting = !!me && me.boostT > 0;
    const warping = !!me && me.warpT > 0;
    const slip = me && !boosting ? clamp01(me.slipT / 1.2) : 0;
    this.boostLevel = damp(this.boostLevel, boosting ? 1 : 0, boosting ? 14 : 4, dt);
    this.warpLevel = damp(this.warpLevel, warping ? 1 : 0, warping ? 12 : 5, dt);
    this.slipLevel = damp(this.slipLevel, slip, 6, dt);
    const boostTint = this.boostColor[localKart] ?? ORANGE;
    const tint = this.warpLevel > 0.05 ? MAGENTA : this.boostLevel > 0.02 ? boostTint : CYAN;
    // Full-screen layers share one allowance: with more than two going at once (boost, warp,
    // slipstream, a flash) each is turned down, so the middle of the screen is never whited out.
    const layers =
      (this.boostLevel > 0.1 ? 1 : 0) +
      (this.warpLevel > 0.1 ? 1 : 0) +
      (this.slipLevel > 0.1 ? 1 : 0) +
      (ctx.overlay.flashLevel > 0.05 ? 1 : 0);
    const share = layers > 2 ? 2 / layers : 1;
    ctx.overlay.update(
      dt,
      aspect,
      tint,
      Math.min(1, this.boostLevel * 0.85 + this.warpLevel * 0.5 + this.slipLevel * 0.25) * share,
      this.boostLevel * 0.9 * share,
      this.warpLevel * share,
    );
  }

  /** How many to emit this frame for a rate per second, carrying the remainder in `acc[i]`. */
  private due(acc: Float32Array, i: number, rate: number, dt: number): number {
    const total = acc[i]! + rate * dt;
    const whole = Math.floor(total);
    acc[i] = total - whole;
    return Math.min(whole, MAX_PER_FRAME);
  }

  private trails(ctx: FxContext, k: KartState, i: number, dt: number): void {
    const sprites = ctx.sprites;
    const density = ctx.budget.density;
    const speed = Math.abs(k.speed);
    const t = this.time;
    const L = layoutOf(k);
    // The rear corners, where the drift sparks and the dust come from.
    const cx = L.spark[0];
    const cy = L.spark[1];
    const cz = L.spark[2];

    if (k.driftDir !== 0 && k.grounded && speed > 3) {
      const tier = Math.min(3, Math.max(0, k.driftTier));
      const color = DRIFT_TIER[tier] ?? DRIFT_TIER[0]!;
      // Two short glowing marks: each dash overlaps the next, and is gone a few metres back.
      // Before the first charge they are only scuffs in the colour of the ground.
      const rate = 30 * density;
      const dash = (Math.min(3, Math.max(0.5, speed / rate)) * 3.2) / SKID.stretch / Math.max(speed, 1);
      for (let j = this.due(this.skidAcc, i, rate, dt); j > 0; j--) {
        for (let side = -1; side <= 1; side += 2) {
          sprites.spawn(
            SKID,
            P.x - F.x * cz + R.x * cx * side + U.x * 0.07,
            P.y - F.y * cz + R.y * cx * side + U.y * 0.07,
            P.z - F.z * cz + R.z * cx * side + U.z * 0.07,
            k.vel.x * dash,
            k.vel.y * dash,
            k.vel.z * dash,
            tier === 0 ? ctx.dust : color,
            tier === 0 ? 0.45 : 0.8 + 0.15 * tier,
          );
        }
      }
      if (tier > 0) {
        // The charge: a sparkle turning slowly at each rear wheel, bigger with every tier, and a
        // tight fan of fat sparks thrown up and out from the two wheels. The tier shows in the
        // colour and the size, not in the number of particles.
        const out = -k.driftDir;
        const pulse = 0.9 + 0.1 * Math.sin(t * 24 + i);
        for (let side = -1; side <= 1; side += 2) {
          const lead = side === out ? 1 : 0.7;
          sprites.sprite(
            SHAPE.star,
            P.x - F.x * cz + R.x * cx * side + U.x * (cy + 0.1),
            P.y - F.y * cz + R.y * cx * side + U.y * (cy + 0.1),
            P.z - F.z * cz + R.z * cx * side + U.z * (cy + 0.1),
            (0.55 + 0.25 * tier) * pulse * lead,
            color,
            1,
            1,
            t * 1.6 * side + i,
          );
        }
        const sparkRate = (7 + 4 * tier) * density;
        for (let j = this.due(this.sparkAcc, i, sparkRate, dt); j > 0; j--) {
          const wheel = rand() < 0.3 ? -out : out;
          const lift = randRange(2.5, 4.5);
          const back = randRange(1, 3);
          const side = randRange(2, 3.5) * wheel;
          sprites.spawn(
            DRIFT_SPARK,
            P.x - F.x * cz + R.x * cx * wheel + U.x * cy,
            P.y - F.y * cz + R.y * cx * wheel + U.y * cy,
            P.z - F.z * cz + R.z * cx * wheel + U.z * cy,
            k.vel.x * 0.6 + U.x * lift - F.x * back + R.x * side,
            k.vel.y * 0.6 + U.y * lift - F.y * back + R.y * side,
            k.vel.z * 0.6 + U.z * lift - F.z * back + R.z * side,
            color,
            0.85 + 0.15 * tier,
          );
        }
      }
    }

    // Off the road: the rear wheels kick up toon puffs in the colour of the ground.
    if (k.offroad && k.grounded && speed > 6 && k.respawnT <= 0) {
      for (let j = this.due(this.dustAcc, i, 14 * density, dt); j > 0; j--) {
        const side = rand() < 0.5 ? -cx : cx;
        sprites.spawn(
          PUFF,
          P.x - F.x * cz + R.x * side + U.x * 0.25,
          P.y - F.y * cz + R.y * side + U.y * 0.25,
          P.z - F.z * cz + R.z * side + U.z * 0.25,
          k.vel.x * 0.3 + U.x * randRange(1, 2.5) + R.x * randSigned() * 2,
          k.vel.y * 0.3 + U.y * randRange(1, 2.5) + R.y * randSigned() * 2,
          k.vel.z * 0.3 + U.z * randRange(1, 2.5) + R.z * randSigned() * 2,
          ctx.dust,
          randRange(0.6, 1.1),
        );
      }
    }

    const warping = k.warpT > 0;
    const nozzles = L.nozzleX === 0 ? 1 : 2;
    if (k.boostT > 0 || warping) {
      const tint = warping ? MAGENTA : (this.boostColor[i] ?? ORANGE);
      // The harder the boost, the longer the flame; never longer than 0.8 of the kart, never
      // wider than the nozzle it comes from, so the driver and the body stay in view.
      const power = clamp01((k.boostMul - 1) / 0.5);
      const flick = 0.86 + 0.14 * Math.sin(t * 53 + i * 1.7);
      const fadeIn = clamp01((k.boostT + k.warpT) / 0.25);
      const len = Math.min(MAX_FLAME, (1.15 + 0.75 * power) * flick * fadeIn);
      const width = L.nozzleR * 2.7;
      for (let q = 0; q < nozzles; q++) {
        const side = nozzles === 1 ? 0 : q === 0 ? -1 : 1;
        const ox = P.x - F.x * L.nozzle[2] + R.x * L.nozzleX * side + U.x * L.nozzle[1];
        const oy = P.y - F.y * L.nozzle[2] + R.y * L.nozzleX * side + U.y * L.nozzle[1];
        const oz = P.z - F.z * L.nozzle[2] + R.z * L.nozzleX * side + U.z * L.nozzle[1];
        sprites.shape(
          SHAPE.flame,
          ox - F.x * len * 0.5,
          oy - F.y * len * 0.5,
          oz - F.z * len * 0.5,
          -F.x * len,
          -F.y * len,
          -F.z * len,
          width,
          tint,
          fadeIn,
          1,
          i * 3 + q,
        );
      }
      // A few embers shaken loose from the flame.
      for (let j = this.due(this.flameAcc, i, 12 * density, dt); j > 0; j--) {
        const side = nozzles === 1 ? 0 : rand() < 0.5 ? -1 : 1;
        sprites.spawn(
          rand() < 0.5 ? FLAME : EMBER,
          P.x - F.x * (L.nozzle[2] + len * 0.7) + R.x * L.nozzleX * side + U.x * L.nozzle[1],
          P.y - F.y * (L.nozzle[2] + len * 0.7) + R.y * L.nozzleX * side + U.y * L.nozzle[1],
          P.z - F.z * (L.nozzle[2] + len * 0.7) + R.z * L.nozzleX * side + U.z * L.nozzle[1],
          k.vel.x * 0.8 - F.x * 3 + R.x * randSigned() + U.x * randSigned(),
          k.vel.y * 0.8 - F.y * 3 + R.y * randSigned() + U.y * randSigned(),
          k.vel.z * 0.8 - F.z * 3 + R.z * randSigned() + U.z * randSigned(),
          tint,
          0.8,
        );
      }
    }

    // The kick of a boost starting: one or two fat rings, standing across the exhaust axis,
    // shot backward off the tail and gone in a quarter of a second.
    const kick = this.kickT[i]!;
    if (kick > 0) {
      this.kickT[i] = kick - dt;
      const size = this.kickSize[i]!;
      const count = this.kickCount[i]!;
      const elapsed = KICK_TIME + KICK_STAGGER * (count - 1) - kick;
      const tint = this.boostColor[i] ?? ORANGE;
      for (let j = 0; j < count; j++) {
        const age = (elapsed - j * KICK_STAGGER) / KICK_TIME;
        if (age < 0 || age > 1) continue;
        const ease = 1 - (1 - age) * (1 - age);
        const d = L.nozzle[2] + 0.25 + ease * 2.2;
        ctx.rings.ring(
          P.x - F.x * d + U.x * L.nozzle[1],
          P.y - F.y * d + U.y * L.nozzle[1],
          P.z - F.z * d + U.z * L.nozzle[1],
          F.x,
          F.y,
          F.z,
          size * (0.3 + 0.55 * ease),
          0.2 * (1 - age) + 0.07,
          tint,
          1 - age * age,
        );
      }
    }

    // Slipstream: a few thin strands of air that curl round the kart as they stream past it.
    // Warp: the same, magenta and dense.
    const slip = k.boostT > 0 ? 0 : clamp01(k.slipT / 1.2);
    const windRate = warping ? 50 : slip > 0.05 ? 30 * slip : 0;
    if (windRate > 0 && !ctx.reducedMotion) {
      const color = warping ? MAGENTA : CYAN;
      const rush = warping ? 70 : 24;
      for (let j = this.due(this.windAcc, i, windRate * density, dt); j > 0; j--) {
        const ang = rand() * 6.2832;
        const radius = warping ? randRange(1.6, 3.4) : randRange(1.0, 1.5);
        const ahead = randRange(1.5, warping ? 16 : 4);
        const c = Math.cos(ang);
        const s = Math.abs(Math.sin(ang));
        const swirl = warping ? 0 : 5;
        sprites.spawn(
          WIND,
          P.x + F.x * ahead + R.x * c * radius + U.x * (s * radius + 0.3),
          P.y + F.y * ahead + R.y * c * radius + U.y * (s * radius + 0.3),
          P.z + F.z * ahead + R.z * c * radius + U.z * (s * radius + 0.3),
          k.vel.x * 0.5 - F.x * rush + (U.x * c - R.x * s) * swirl,
          k.vel.y * 0.5 - F.y * rush + (U.y * c - R.y * s) * swirl,
          k.vel.z * 0.5 - F.z * rush + (U.z * c - R.z * s) * swirl,
          color,
          warping ? 1.6 : 1.5,
        );
      }
    }

    if (warping) this.warpTunnel(ctx, k, i);
  }

  /** Warp Drive: the kart drawn out into streaks, flying through hoops of light. */
  private warpTunnel(ctx: FxContext, k: KartState, i: number): void {
    const sprites = ctx.sprites;
    const fade = clamp01(k.warpT / 0.4);
    // Streaks off the four corners and the roof, as if the kart were smeared along its path.
    const len = 7;
    for (let j = 0; j < 5; j++) {
      const sx = j === 4 ? 0 : j % 2 === 0 ? -0.7 : 0.7;
      const sy = j === 4 ? 1.1 : j < 2 ? 0.3 : 0.8;
      const flick = 0.75 + 0.25 * Math.sin(this.time * 37 + j * 2.1 + i);
      sprites.streak(
        P.x - F.x * (0.6 + len * 0.5) + R.x * sx + U.x * sy,
        P.y - F.y * (0.6 + len * 0.5) + R.y * sx + U.y * sy,
        P.z - F.z * (0.6 + len * 0.5) + R.z * sx + U.z * sy,
        F.x * len * flick,
        F.y * len * flick,
        F.z * len * flick,
        j === 4 ? 0.5 : 0.34,
        j % 2 === 0 ? MAGENTA : CYAN,
        0.85 * fade,
      );
    }
    if (ctx.reducedMotion) return;
    // The tunnel: hoops standing across the path, sweeping back past the kart.
    const slide = (this.time * 55) % HOOP_GAP;
    for (let j = 0; j < 5; j++) {
      const d = (j - 1) * HOOP_GAP + HOOP_GAP - slide;
      // Bright as a hoop passes the kart, gone by the time it is far ahead or behind.
      const near = 1 - Math.min(1, Math.abs(d - 6) / 22);
      ctx.rings.ring(
        P.x + F.x * d + U.x * 0.9,
        P.y + F.y * d + U.y * 0.9,
        P.z + F.z * d + U.z * 0.9,
        F.x,
        F.y,
        F.z,
        3.0,
        0.3,
        j % 2 === 0 ? MAGENTA : CYAN,
        0.8 * near * fade,
      );
    }
  }

  /**
   * The Bubble Shield as the eye sees it: the outline of a squashed ball round the kart, drawn as
   * one shaded quad that faces the camera and is sized to the ball's silhouette from there.
   */
  private bubble(ctx: FxContext, k: KartState, scale: number, alpha: number, seed: number): void {
    const L = layoutOf(k);
    const a = (L.halfWidth * 1.6 + 0.1) * scale;
    const b = 1.02 * scale;
    const c = (L.halfLength * 1.28 + 0.05) * scale;
    const cx = P.x + U.x * 0.82;
    const cy = P.y + U.y * 0.82;
    const cz = P.z + U.z * 0.82;
    // w: from the bubble toward the eye.  s: across the screen.  v: up the screen.
    let wx = ctx.eye.x - cx;
    let wy = ctx.eye.y - cy;
    let wz = ctx.eye.z - cz;
    const wl = Math.hypot(wx, wy, wz) || 1;
    wx /= wl;
    wy /= wl;
    wz /= wl;
    let sx = U.y * wz - U.z * wy;
    let sy = U.z * wx - U.x * wz;
    let sz = U.x * wy - U.y * wx;
    const sl = Math.hypot(sx, sy, sz);
    if (sl < 1e-4) {
      // Looking straight down the kart's up axis: any direction across will do.
      sx = R.x;
      sy = R.y;
      sz = R.z;
    } else {
      sx /= sl;
      sy /= sl;
      sz /= sl;
    }
    const vx = wy * sz - wz * sy;
    const vy = wz * sx - wx * sz;
    const vz = wx * sy - wy * sx;
    const across = Math.hypot(
      a * (sx * R.x + sy * R.y + sz * R.z),
      b * (sx * U.x + sy * U.y + sz * U.z),
      c * (sx * F.x + sy * F.y + sz * F.z),
    );
    const tall = Math.hypot(
      a * (vx * R.x + vy * R.y + vz * R.z),
      b * (vx * U.x + vy * U.y + vz * U.z),
      c * (vx * F.x + vy * F.y + vz * F.z),
    );
    ctx.sprites.shape(
      SHAPE.bubble,
      cx,
      cy,
      cz,
      vx * tall * 2,
      vy * tall * 2,
      vz * tall * 2,
      across * 2,
      SHIELD_RGB,
      alpha,
      1,
      seed,
    );
  }

  private markers(ctx: FxContext, k: KartState, i: number, dt: number): void {
    const sprites = ctx.sprites;
    const t = this.time;

    if (k.spinT > 0) {
      // Dizzy sparkles: a ring of them circling above the victim, in the kart's own horizontal
      // plane, big and small in turn, each bobbing on its own beat.
      for (let j = 0; j < 4; j++) {
        const ang = t * 7 + j * 1.5708;
        const c = Math.cos(ang) * 0.9;
        const s = Math.sin(ang) * 0.9;
        const bob = 2.15 + Math.sin(t * 9 + j * 1.9) * 0.12;
        const big = j % 2 === 0;
        sprites.sprite(
          SHAPE.star,
          P.x + U.x * bob + R.x * c + F.x * s,
          P.y + U.y * bob + R.y * c + F.y * s,
          P.z + U.z * bob + R.z * c + F.z * s,
          big ? 0.85 : 0.55,
          big ? GOLD : ORANGE,
          1,
          0.3,
          t * 2 + j,
        );
      }
    }

    // Bubble Shield: snaps shut with a wobble, breathes while it is held, and when it takes a
    // hit swells for a blink and bursts into curved plates.
    const shielded = k.shieldT > 0;
    if (shielded) {
      if (this.shieldAge[i]! < 0) this.shieldAge[i] = 0;
      const age = (this.shieldAge[i] = this.shieldAge[i]! + dt);
      const settle = ctx.reducedMotion ? 0 : Math.exp(-age * 7) * Math.sin(age * 28) * 0.12;
      const breathe = 1 + 0.03 * Math.sin(t * 2.4 + i);
      const appear = Math.min(1, age / 0.12);
      // Its last second: it flickers, so the player knows it is about to go.
      const fading = k.shieldT < 1 && Math.sin(t * 26) < -0.2 ? 0.45 : 1;
      this.bubble(ctx, k, (0.6 + 0.4 * appear) * breathe + settle, fading, i);
      ctx.rings.ring(P.x, P.y, P.z, U.x, U.y, U.z, 2.0, 0.38, SHIELD_RGB, 0.75 * fading, 0, 0, 0.1);
    } else {
      this.shieldAge[i] = -1;
    }
    const pop = this.popT[i]!;
    if (pop > 0) {
      const left = pop - dt;
      this.popT[i] = left;
      if (left > 0) {
        this.bubble(ctx, k, 1 + 0.3 * (1 - left / POP_TIME), 1, i);
      } else {
        // The skin flies apart: nine curved plates, one thick ring running out along the road.
        at.x = P.x + U.x * 0.85;
        at.y = P.y + U.y * 0.85;
        at.z = P.z + U.z * 0.85;
        ctx.chunks.throwChunks(at, U, ctx.budget.density < 0.6 ? 6 : 9, SHIELD_RGB, 0.5, 8, 0.28, k.vel);
        ctx.rings.spawn(P.x, P.y, P.z, U.x, U.y, U.z, 1.8, 4.4, 0.7, 0.25, 0.4, SHIELD_RGB, 0.95);
        sprites.spawn(RING_POP, at.x, at.y, at.z, k.vel.x, k.vel.y, k.vel.z, SHIELD_RGB, 1.6);
        for (let j = 0; j < 6; j++) {
          sprites.spawn(
            TWINKLE,
            at.x,
            at.y,
            at.z,
            k.vel.x + randSigned() * 6 + U.x * 3,
            k.vel.y + randSigned() * 6 + U.y * 3,
            k.vel.z + randSigned() * 6 + U.z * 3,
            j % 2 === 0 ? WHITE : SHIELD_RGB,
          );
        }
      }
    }

    const hit = this.hitT[i]!;
    if (hit > 0) {
      this.hitT[i] = hit - dt;
      const left = hit / HIT_FLASH_TIME;
      sprites.sprite(
        SHAPE.glow,
        P.x + U.x * 0.8,
        P.y + U.y * 0.8,
        P.z + U.z * 0.8,
        2.6 + (1 - left) * 3,
        this.hitColor[i]!,
        left * 0.45,
        1,
      );
      sprites.sprite(
        SHAPE.star,
        P.x + U.x * 0.9,
        P.y + U.y * 0.9,
        P.z + U.z * 0.9,
        2.4 + (1 - left) * 2.2,
        this.hitColor[i]!,
        left,
        1,
        0.5,
      );
    }

    if (k.respawnT > 0) {
      // Rescue beam: a column along the kart's up, whichever way that points, with hoops of
      // light climbing it and a landing ring turning on the road.
      const pulse = 0.8 + 0.2 * Math.sin(t * 18);
      const h = 16;
      sprites.shape(
        SHAPE.column,
        P.x + U.x * h * 0.5,
        P.y + U.y * h * 0.5,
        P.z + U.z * h * 0.5,
        U.x * h,
        U.y * h,
        U.z * h,
        2.6,
        CYAN,
        0.75 * pulse,
        1,
        i,
      );
      for (let j = 0; j < 3; j++) {
        const rise = ctx.reducedMotion ? (j + 0.5) / 3 : (t * 0.9 + j / 3) % 1;
        ctx.rings.ring(
          P.x + U.x * rise * 6,
          P.y + U.y * rise * 6,
          P.z + U.z * rise * 6,
          U.x,
          U.y,
          U.z,
          1.5 - rise * 0.5,
          0.26,
          j === 1 ? ICE : CYAN,
          (1 - rise) * 0.9,
        );
      }
      ctx.rings.ring(P.x, P.y, P.z, U.x, U.y, U.z, 1.9, 0.4, CYAN, 0.9, 8, t * 5, 0.12);
      if (rand() < dt * 20 * ctx.budget.density) {
        sprites.spawn(
          SPARKLE,
          P.x + R.x * randSigned() * 0.9 + F.x * randSigned() * 0.9,
          P.y + R.y * randSigned() * 0.9 + F.y * randSigned() * 0.9,
          P.z + R.z * randSigned() * 0.9 + F.z * randSigned() * 0.9,
          U.x * 6,
          U.y * 6,
          U.z * 6,
          rand() < 0.5 ? CYAN : WHITE,
        );
      }
    }

    // The item that has just been won pops up over the kart: out of nothing, past full size,
    // back to it, then away.
    const prize = this.prizeT[i]!;
    if (prize > 0) {
      this.prizeT[i] = prize - dt;
      const age = 1 - prize / PRIZE_TIME;
      const grow = age < 0.3 ? (age / 0.3) * 1.2 : age < 0.5 ? 1.2 - ((age - 0.3) / 0.2) * 0.2 : 1;
      const leave = Math.min(1, prize / 0.1);
      const lift = layoutOf(k).iconY + 0.35 + 0.25 * Math.sin(age * 3.1416);
      const color = this.prizeColor[i]!;
      const x = P.x + U.x * lift;
      const y = P.y + U.y * lift;
      const z = P.z + U.z * lift;
      sprites.sprite(SHAPE.glow, x, y, z, 2.1 * grow * leave, color, 0.7);
      sprites.sprite(SHAPE.shard, x, y, z, 1.05 * grow * leave, color, 1, 0.6, Math.sin(t * 6) * 0.25);
      sprites.sprite(SHAPE.star, x + R.x * 0.45, y + R.y * 0.45, z + R.z * 0.45, 0.4 * grow * leave, WHITE, 1, 1, t * 3);
    }

    const arrow = this.arrowT[i]!;
    if (arrow > 0) {
      this.arrowT[i] = arrow - dt;
      if (i === this.local) {
        const age = 1 - arrow / ARROW_TIME;
        const gained = this.arrowUp[i] === 1;
        // A chunky chevron that pops in past full size and bounces over the kart: up for a
        // place gained, down for one lost.
        const pop = age < 0.18 ? (age / 0.18) * 1.25 : age < 0.3 ? 1.25 - ((age - 0.18) / 0.12) * 0.25 : 1;
        const bounce = ctx.reducedMotion ? 0 : Math.abs(Math.sin(age * 9.4)) * 0.3 * (1 - age);
        const lift = layoutOf(k).iconY + 0.75 + (gained ? bounce : -bounce * 0.5);
        sprites.sprite(
          SHAPE.arrow,
          P.x + U.x * lift,
          P.y + U.y * lift,
          P.z + U.z * lift,
          ARROW_SIZE * pop,
          gained ? GREEN : RED,
          Math.min(1, arrow * 6),
          0.25,
          gained ? 0 : Math.PI,
        );
      }
    }

    const target = this.targetT[i]!;
    if (target > 0) {
      this.targetT[i] = target - dt;
      const left = target / TARGET_TIME;
      const color = this.targetComet[i] === 1 ? BLUE : RED;
      ctx.rings.ring(
        P.x,
        P.y,
        P.z,
        U.x,
        U.y,
        U.z,
        1.8 + left * 3.2,
        0.45,
        color,
        Math.min(1, (1 - left) * 4 + 0.3),
        6,
        t * 6,
      );
    }
  }
}
