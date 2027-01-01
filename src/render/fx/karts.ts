/**
 * Effects that follow the karts' state frame by frame: drift marks and sparks, boost flames,
 * slipstream and warp streaks, spin-out stars, the rescue beam, rank arrows and "you are being
 * targeted" rings — and, for the local kart, the screen-space speed lines and vignette.
 *
 * Everything is placed in the kart's own frame (pos, fwd, up, right = fwd × up).
 */
import { clamp01, cross, damp, lerp, normalize, vec3 } from '@/core/math';
import type { IWorld, KartState } from '@/core/sim';
import { MAX_KARTS } from '@/core/types';
import type { FxContext } from './context';
import { BLUE, CYAN, DRIFT_TIER, GOLD, GREEN, ICE, MAGENTA, ORANGE, RED, WHITE, type Rgb } from './palette';
import { rand, randRange, randSigned } from './random';
import { SHAPE } from './sprites';
import { FLAME, SKID, SPARK, SPARKLE, WIND } from './styles';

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

export class KartEffects {
  private readonly arrowT = new Float32Array(MAX_KARTS);
  private readonly arrowUp = new Uint8Array(MAX_KARTS);
  private readonly targetT = new Float32Array(MAX_KARTS);
  private readonly targetComet = new Uint8Array(MAX_KARTS);
  private readonly hitT = new Float32Array(MAX_KARTS);
  private readonly hitColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(WHITE);
  private readonly skidAcc = new Float32Array(MAX_KARTS);
  private readonly sparkAcc = new Float32Array(MAX_KARTS);
  private readonly flameAcc = new Float32Array(MAX_KARTS);
  private readonly windAcc = new Float32Array(MAX_KARTS);
  private boostLevel = 0;
  private warpLevel = 0;
  private slipLevel = 0;
  private boostTint: Rgb = ORANGE;
  private time = 0;

  /** Shows a small arrow over a kart that just gained (up) or lost (down) a place. */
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

  /** Colour of the speed lines for the local kart's current boost. */
  setBoostTint(color: Rgb): void {
    this.boostTint = color;
  }

  reset(): void {
    this.arrowT.fill(0);
    this.targetT.fill(0);
    this.hitT.fill(0);
    this.skidAcc.fill(0);
    this.sparkAcc.fill(0);
    this.flameAcc.fill(0);
    this.windAcc.fill(0);
    this.boostLevel = this.warpLevel = this.slipLevel = 0;
  }

  update(ctx: FxContext, world: IWorld, localKart: number, alpha: number, dt: number, aspect: number): void {
    this.time += dt;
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
    const tint = this.warpLevel > 0.05 ? MAGENTA : this.boostLevel > 0.02 ? this.boostTint : ICE;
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

    if (k.driftDir !== 0 && k.grounded && speed > 3) {
      const color = DRIFT_TIER[k.driftTier] ?? DRIFT_TIER[0]!;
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
          );
        }
      }
      if (k.driftTier > 0) {
        // Sparks spit from the wheel on the outside of the slide.
        const out = -k.driftDir;
        for (let j = this.due(this.sparkAcc, i, (14 + 10 * k.driftTier) * density, dt); j > 0; j--) {
          const lift = randRange(2, 5.5);
          const back = randRange(1, 5);
          const side = randRange(1, 4) * out;
          sprites.spawn(
            SPARK,
            P.x - F.x * 1.05 + R.x * 0.75 * out + U.x * 0.12,
            P.y - F.y * 1.05 + R.y * 0.75 * out + U.y * 0.12,
            P.z - F.z * 1.05 + R.z * 0.75 * out + U.z * 0.12,
            k.vel.x * 0.55 + U.x * lift - F.x * back + R.x * side,
            k.vel.y * 0.55 + U.y * lift - F.y * back + R.y * side,
            k.vel.z * 0.55 + U.z * lift - F.z * back + R.z * side,
            color,
          );
        }
      }
    }

    const warping = k.warpT > 0;
    if (k.boostT > 0 || warping) {
      for (let j = this.due(this.flameAcc, i, 46 * density, dt); j > 0; j--) {
        const side = rand() < 0.5 ? -0.38 : 0.38;
        const color = warping ? MAGENTA : rand() < 0.5 ? ORANGE : GOLD;
        sprites.spawn(
          FLAME,
          P.x - F.x * 1.35 + R.x * side + U.x * 0.45,
          P.y - F.y * 1.35 + R.y * side + U.y * 0.45,
          P.z - F.z * 1.35 + R.z * side + U.z * 0.45,
          k.vel.x * 0.6 - F.x * 5 + R.x * randSigned(),
          k.vel.y * 0.6 - F.y * 5 + R.y * randSigned(),
          k.vel.z * 0.6 - F.z * 5 + R.z * randSigned(),
          color,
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
  }

  private markers(ctx: FxContext, k: KartState, i: number, dt: number): void {
    const sprites = ctx.sprites;
    const t = this.time;

    if (k.spinT > 0) {
      // Three stars circling above the victim's head, in the kart's own horizontal plane.
      for (let j = 0; j < 3; j++) {
        const ang = t * 7 + j * 2.0944;
        const c = Math.cos(ang) * 0.85;
        const s = Math.sin(ang) * 0.85;
        sprites.sprite(
          SHAPE.star,
          P.x + U.x * 2.15 + R.x * c + F.x * s,
          P.y + U.y * 2.15 + R.y * c + F.y * s,
          P.z + U.z * 2.15 + R.z * c + F.z * s,
          0.75,
          GOLD,
          1,
          0.3,
          t * 4 + j,
        );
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
      // Rescue beam: a column along the kart's up, whichever way that points.
      const pulse = 0.75 + 0.25 * Math.sin(t * 18);
      const h = 16;
      sprites.streak(
        P.x + U.x * h * 0.5,
        P.y + U.y * h * 0.5,
        P.z + U.z * h * 0.5,
        U.x * h,
        U.y * h,
        U.z * h,
        2.6,
        CYAN,
        0.5 * pulse,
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
      ctx.rings.ring(P.x, P.y, P.z, U.x, U.y, U.z, 1.7, 0.22, CYAN, 0.9, 8, t * 5);
      if (rand() < dt * 26 * ctx.budget.density) {
        sprites.spawn(
          SPARKLE,
          P.x + R.x * randSigned() * 0.9 + F.x * randSigned() * 0.9,
          P.y + R.y * randSigned() * 0.9 + F.y * randSigned() * 0.9,
          P.z + R.z * randSigned() * 0.9 + F.z * randSigned() * 0.9,
          U.x * 6,
          U.y * 6,
          U.z * 6,
          CYAN,
        );
      }
    }

    const arrow = this.arrowT[i]!;
    if (arrow > 0) {
      this.arrowT[i] = arrow - dt;
      const age = 1 - arrow / ARROW_TIME;
      const gained = this.arrowUp[i] === 1;
      // Gained a place: the arrow rises. Lost one: it sinks.
      const lift = 2.4 + (gained ? age : -age) * 0.4;
      sprites.sprite(
        SHAPE.arrow,
        P.x + U.x * lift,
        P.y + U.y * lift,
        P.z + U.z * lift,
        0.45,
        gained ? GREEN : RED,
        Math.min(1, arrow * 4),
        0.15,
        gained ? 0 : Math.PI,
      );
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
