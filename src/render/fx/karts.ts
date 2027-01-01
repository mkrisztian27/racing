/**
 * Effects that follow the karts' state frame by frame: drift marks and sparks, boost flames,
 * slipstream wisps, the warp tunnel, off-road dust, spin-out stars, shield glints, the rescue
 * beam, the local kart's rank arrow and "you are being targeted" rings — and, for the local kart, the screen-space speed lines and vignette.
 *
 * Everything is placed in the kart's own frame (pos, fwd, up, right = fwd × up).
 */
import { clamp01, cross, damp, lerp, normalize, vec3 } from '@/core/math';
import type { IWorld, KartState } from '@/core/sim';
import { Item, MAX_KARTS } from '@/core/types';
import type { FxContext } from './context';
import {
  BLUE,
  CYAN,
  DRIFT_TIER,
  DUST as DUST_RGB,
  GOLD,
  GREEN,
  ICE,
  MAGENTA,
  ORANGE,
  RED,
  WARM_WHITE,
  WHITE,
  itemColor,
  type Rgb,
} from './palette';
import { rand, randRange, randSigned } from './random';
import { SHAPE } from './sprites';
import { EMBER, FLAME, PUFF, SKID, SPARK, SPARKLE, TWINKLE, WIND } from './styles';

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

const ARROW_TIME = 1.3;
const TARGET_TIME = 1.2;
const HIT_FLASH_TIME = 0.28;
/** No more than this many particles per emitter per frame, however long the frame was. */
const MAX_PER_FRAME = 4;
const SHIELD_RGB = itemColor(Item.Shield);
/** Metres between the hoops of the warp tunnel. */
const HOOP_GAP = 7;
const KICK_TIME = 0.28;
const KICK_STAGGER = 0.1;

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

  /** Hoops of exhaust bursting off the back of a kart as a boost starts. */
  showKick(kart: number, size: number, count = 1): void {
    if (kart < 0 || kart >= MAX_KARTS) return;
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
    const tint = this.warpLevel > 0.05 ? MAGENTA : this.boostLevel > 0.02 ? boostTint : ICE;
    ctx.overlay.update(
      dt,
      aspect,
      tint,
      Math.min(1, this.boostLevel * 0.8 + this.warpLevel * 0.6),
      this.boostLevel * 0.9 + this.slipLevel * 0.4,
      this.warpLevel,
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

    if (k.driftDir !== 0 && k.grounded && speed > 3) {
      const tier = Math.min(3, Math.max(0, k.driftTier));
      const color = DRIFT_TIER[tier] ?? DRIFT_TIER[0]!;
      const rate = 34 * density;
      // Each dash overlaps the next (its ends fade), so the two marks read as lines at any rate.
      const dash = (Math.min(3, Math.max(0.5, speed / rate)) * 1.8) / SKID.stretch;
      for (let j = this.due(this.skidAcc, i, rate, dt); j > 0; j--) {
        for (let side = -1; side <= 1; side += 2) {
          sprites.spawn(
            SKID,
            P.x - F.x * 1.0 + R.x * 0.72 * side + U.x * 0.07,
            P.y - F.y * 1.0 + R.y * 0.72 * side + U.y * 0.07,
            P.z - F.z * 1.0 + R.z * 0.72 * side + U.z * 0.07,
            F.x * dash,
            F.y * dash,
            F.z * dash,
            color,
            0.8 + 0.2 * tier,
          );
        }
      }
      if (tier > 0) {
        // The charge shows as a ball of light at each rear wheel that grows with the tier, and
        // as sparks spat from the wheel on the outside of the slide: few and small at first,
        // a fountain by the third tier.
        const out = -k.driftDir;
        const flick = 0.8 + 0.2 * Math.sin(t * 50 + i);
        for (let side = -1; side <= 1; side += 2) {
          const lead = side === out ? 1 : 0.6;
          sprites.sprite(
            SHAPE.glow,
            P.x - F.x * 1.05 + R.x * 0.75 * side + U.x * 0.18,
            P.y - F.y * 1.05 + R.y * 0.75 * side + U.y * 0.18,
            P.z - F.z * 1.05 + R.z * 0.75 * side + U.z * 0.18,
            (0.7 + 0.55 * tier) * flick * lead,
            color,
            0.9,
          );
        }
        const sparkRate = (8 + 14 * tier * tier * 0.5) * density;
        for (let j = this.due(this.sparkAcc, i, sparkRate, dt); j > 0; j--) {
          const wheel = tier >= 2 && rand() < 0.35 ? -out : out;
          const lift = randRange(2, 4 + 1.5 * tier);
          const back = randRange(1, 5);
          const side = randRange(1, 3 + tier) * wheel;
          sprites.spawn(
            SPARK,
            P.x - F.x * 1.05 + R.x * 0.75 * wheel + U.x * 0.12,
            P.y - F.y * 1.05 + R.y * 0.75 * wheel + U.y * 0.12,
            P.z - F.z * 1.05 + R.z * 0.75 * wheel + U.z * 0.12,
            k.vel.x * 0.55 + U.x * lift - F.x * back + R.x * side,
            k.vel.y * 0.55 + U.y * lift - F.y * back + R.y * side,
            k.vel.z * 0.55 + U.z * lift - F.z * back + R.z * side,
            tier === 3 && rand() < 0.3 ? WHITE : color,
            0.75 + 0.25 * tier,
          );
          if (tier === 3 && rand() < 0.35) {
            sprites.spawn(
              TWINKLE,
              P.x - F.x * 1.2 + R.x * 0.75 * wheel + U.x * 0.5,
              P.y - F.y * 1.2 + R.y * 0.75 * wheel + U.y * 0.5,
              P.z - F.z * 1.2 + R.z * 0.75 * wheel + U.z * 0.5,
              k.vel.x * 0.8 + U.x * 2 + R.x * side,
              k.vel.y * 0.8 + U.y * 2 + R.y * side,
              k.vel.z * 0.8 + U.z * 2 + R.z * side,
              WHITE,
            );
          }
        }
      }
    }

    // Off the road: the rear wheels throw up puffs of dust.
    if (k.offroad && k.grounded && speed > 6 && k.respawnT <= 0) {
      for (let j = this.due(this.dustAcc, i, 16 * density, dt); j > 0; j--) {
        const side = rand() < 0.5 ? -0.7 : 0.7;
        sprites.spawn(
          PUFF,
          P.x - F.x * 1.1 + R.x * side + U.x * 0.2,
          P.y - F.y * 1.1 + R.y * side + U.y * 0.2,
          P.z - F.z * 1.1 + R.z * side + U.z * 0.2,
          k.vel.x * 0.25 + U.x * randRange(1, 3) + R.x * randSigned() * 2,
          k.vel.y * 0.25 + U.y * randRange(1, 3) + R.y * randSigned() * 2,
          k.vel.z * 0.25 + U.z * randRange(1, 3) + R.z * randSigned() * 2,
          DUST_RGB,
          randRange(0.8, 1.3),
        );
      }
    }

    const warping = k.warpT > 0;
    if (k.boostT > 0 || warping) {
      const tint = warping ? MAGENTA : (this.boostColor[i] ?? ORANGE);
      // The harder the boost, the bigger the flames.
      const power = clamp01((k.boostMul - 1) / 0.5) * 0.5 + 0.75;
      const flick = 0.82 + 0.18 * Math.sin(t * 53 + i * 1.7);
      const len = (1.5 + 0.7 * power) * flick * clamp01((k.boostT + k.warpT) / 0.25);
      // Two jets that stay on the exhausts: a coloured tongue around a white-hot core.
      for (let side = -1; side <= 1; side += 2) {
        const ox = P.x - F.x * 1.3 + R.x * 0.38 * side + U.x * 0.45;
        const oy = P.y - F.y * 1.3 + R.y * 0.38 * side + U.y * 0.45;
        const oz = P.z - F.z * 1.3 + R.z * 0.38 * side + U.z * 0.45;
        sprites.streak(
          ox - F.x * len * 0.5,
          oy - F.y * len * 0.5,
          oz - F.z * len * 0.5,
          -F.x * len,
          -F.y * len,
          -F.z * len,
          0.5 * power,
          tint,
          0.95,
        );
        sprites.streak(
          ox - F.x * len * 0.3,
          oy - F.y * len * 0.3,
          oz - F.z * len * 0.3,
          -F.x * len * 0.6,
          -F.y * len * 0.6,
          -F.z * len * 0.6,
          0.24 * power,
          WARM_WHITE,
          0.95,
        );
        sprites.sprite(SHAPE.glow, ox, oy, oz, 1.3 * power * flick, tint, 0.55 * ctx.budget.halo);
      }
      // Shock diamonds: hoops sliding back down the plume, shrinking as they go. They ride with
      // the kart, so the chase camera never flies through one.
      if (!ctx.reducedMotion && (i === this.local || density >= 0.75)) {
        for (let j = 0; j < 3; j++) {
          const f = (t * 4.5 + j / 3) % 1;
          const d = 1.45 + f * len * 1.2;
          ctx.rings.ring(
            P.x - F.x * d + U.x * 0.45,
            P.y - F.y * d + U.y * 0.45,
            P.z - F.z * d + U.z * 0.45,
            F.x,
            F.y,
            F.z,
            0.58 * power * (1 - f * 0.55),
            0.08,
            tint,
            (1 - f) * 0.6,
          );
        }
      }
      // Embers shaken loose from the plume.
      for (let j = this.due(this.flameAcc, i, 26 * density, dt); j > 0; j--) {
        const side = rand() < 0.5 ? -0.38 : 0.38;
        const pick = rand();
        sprites.spawn(
          pick < 0.6 ? FLAME : EMBER,
          P.x - F.x * 1.5 + R.x * side + U.x * 0.45,
          P.y - F.y * 1.5 + R.y * side + U.y * 0.45,
          P.z - F.z * 1.5 + R.z * side + U.z * 0.45,
          k.vel.x * 0.78 - F.x * 3 + R.x * randSigned() * 1.5 + U.x * randSigned(),
          k.vel.y * 0.78 - F.y * 3 + R.y * randSigned() * 1.5 + U.y * randSigned(),
          k.vel.z * 0.78 - F.z * 3 + R.z * randSigned() * 1.5 + U.z * randSigned(),
          pick < 0.4 ? tint : pick < 0.8 ? GOLD : WARM_WHITE,
          pick < 0.6 ? power : 0.5,
        );
      }
    }

    // The kick of a boost starting: hoops bursting off the exhausts (three for a Triple Turbo).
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
        const d = 1.4 + ease * 1.6;
        ctx.rings.ring(
          P.x - F.x * d + U.x * 0.5,
          P.y - F.y * d + U.y * 0.5,
          P.z - F.z * d + U.z * 0.5,
          F.x,
          F.y,
          F.z,
          size * (0.35 + 0.95 * ease),
          0.2 * (1 - age) + 0.04,
          j % 2 === 0 ? tint : WARM_WHITE,
          1 - age,
        );
      }
    }

    // Air streaming past: pale while a slipstream charges, magenta and dense in a warp.
    const slip = k.boostT > 0 ? 0 : clamp01(k.slipT / 1.2);
    const windRate = warping ? 60 : slip > 0.05 ? 34 * slip : 0;
    if (windRate > 0 && !ctx.reducedMotion) {
      const color = warping ? MAGENTA : ICE;
      const rush = warping ? 70 : 26;
      for (let j = this.due(this.windAcc, i, windRate * density, dt); j > 0; j--) {
        const ang = rand() * 6.2832;
        const radius = warping ? randRange(1.6, 3.4) : randRange(0.9, 2.0);
        const ahead = randRange(2, warping ? 16 : 9);
        const c = Math.cos(ang) * radius;
        const s = Math.abs(Math.sin(ang)) * radius + 0.3;
        sprites.spawn(
          WIND,
          P.x + F.x * ahead + R.x * c + U.x * s,
          P.y + F.y * ahead + R.y * c + U.y * s,
          P.z + F.z * ahead + R.z * c + U.z * s,
          k.vel.x * 0.5 - F.x * rush,
          k.vel.y * 0.5 - F.y * rush,
          k.vel.z * 0.5 - F.z * rush,
          color,
          warping ? 1.6 : 1,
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
        -F.x * len * flick,
        -F.y * len * flick,
        -F.z * len * flick,
        j === 4 ? 0.5 : 0.32,
        j % 2 === 0 ? MAGENTA : CYAN,
        0.8 * fade,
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
        0.22,
        j % 2 === 0 ? MAGENTA : CYAN,
        0.75 * near * fade,
      );
    }
  }

  private markers(ctx: FxContext, k: KartState, i: number, dt: number): void {
    const sprites = ctx.sprites;
    const t = this.time;

    if (k.spinT > 0) {
      // Dizzy stars: a ring of them circling above the victim, in the kart's own horizontal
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
          big ? 0.8 : 0.5,
          big ? GOLD : WARM_WHITE,
          1,
          0.3,
          t * 4 + j,
        );
      }
    }

    if (k.shieldT > 0) {
      // The bubble itself belongs to the kart model; this is the light sliding over it and the
      // pool of light it throws on the road.
      const fade = clamp01(k.shieldT / 0.6);
      const a = t * 2.4 + i;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const h = 1.45 + 0.35 * Math.sin(t * 1.7 + i);
      sprites.sprite(
        SHAPE.star,
        P.x + U.x * h + R.x * c * 1.05 + F.x * s * 1.25,
        P.y + U.y * h + R.y * c * 1.05 + F.y * s * 1.25,
        P.z + U.z * h + R.z * c * 1.05 + F.z * s * 1.25,
        0.55,
        WHITE,
        0.9 * fade,
        1,
        t * 1.5,
      );
      sprites.sprite(
        SHAPE.glow,
        P.x + U.x * (2.3 - h * 0.5) - R.x * c * 1.1 - F.x * s * 1.3,
        P.y + U.y * (2.3 - h * 0.5) - R.y * c * 1.1 - F.y * s * 1.3,
        P.z + U.z * (2.3 - h * 0.5) - R.z * c * 1.1 - F.z * s * 1.3,
        0.7,
        SHIELD_RGB,
        0.8 * fade,
      );
      ctx.rings.ring(P.x, P.y, P.z, U.x, U.y, U.z, 2.1, 0.12, SHIELD_RGB, 0.55 * fade, 0, 0, 0.1);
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
        3 + (1 - left) * 4,
        this.hitColor[i]!,
        left,
        1,
      );
      sprites.sprite(
        SHAPE.star,
        P.x + U.x * 0.8,
        P.y + U.y * 0.8,
        P.z + U.z * 0.8,
        2.2 + (1 - left) * 2.5,
        WHITE,
        left,
        1,
        0.4,
      );
    }

    if (k.respawnT > 0) {
      // Rescue beam: a column along the kart's up, whichever way that points, with hoops of
      // light climbing it and a landing ring turning on the road.
      const pulse = 0.75 + 0.25 * Math.sin(t * 18);
      const h = 16;
      sprites.streak(
        P.x + U.x * h * 0.5,
        P.y + U.y * h * 0.5,
        P.z + U.z * h * 0.5,
        U.x * h,
        U.y * h,
        U.z * h,
        2.8,
        CYAN,
        0.45 * pulse,
      );
      sprites.streak(
        P.x + U.x * h * 0.5,
        P.y + U.y * h * 0.5,
        P.z + U.z * h * 0.5,
        U.x * h,
        U.y * h,
        U.z * h,
        0.9,
        WHITE,
        0.7 * pulse,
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
          0.14,
          j === 1 ? WHITE : CYAN,
          (1 - rise) * 0.9,
        );
      }
      ctx.rings.ring(P.x, P.y, P.z, U.x, U.y, U.z, 1.9, 0.24, CYAN, 0.9, 8, t * 5, 0.12);
      if (rand() < dt * 26 * ctx.budget.density) {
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

    const arrow = this.arrowT[i]!;
    if (arrow > 0) {
      this.arrowT[i] = arrow - dt;
      if (i === this.local) {
        const age = 1 - arrow / ARROW_TIME;
        const gained = this.arrowUp[i] === 1;
        // Gained a place: the badge rises. Lost one: it sinks. It pops in and fades out.
        const lift = 2.5 + (gained ? age : -age) * 0.45;
        const pop = Math.min(1, age * 9);
        sprites.sprite(
          SHAPE.arrow,
          P.x + U.x * lift,
          P.y + U.y * lift,
          P.z + U.z * lift,
          0.62 * (0.6 + 0.4 * pop),
          gained ? GREEN : RED,
          Math.min(1, arrow * 4),
          0.15,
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
        0.28,
        color,
        Math.min(1, (1 - left) * 4 + 0.3),
        6,
        t * 6,
      );
    }
  }
}
