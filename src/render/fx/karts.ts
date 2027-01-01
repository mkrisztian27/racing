/**
 * Effects that follow the karts' state frame by frame: drift marks and sparks, the embers and
 * the kick of a boost, slipstream strands, the warp tunnel, off-road dust, spin-out sparkles, the
 * burst of a shield, the rescue beam, the prize that pops up after the player's own pickup, the
 * local kart's rank arrow and "you are being targeted" rings — and, for the local kart, the
 * screen-space speed lines and corner tint.
 *
 * Who draws what on a kart. The kart model (render/karts) owns everything that is part of the
 * machine: the thruster flames (one per nozzle, longer on a boost), the tail lamps, the shield
 * bubble and the held item turning over the pilot. This layer owns what comes OFF the kart: drift
 * sparks and marks, embers, rings on the road, bursts. Nothing is drawn by both, so nothing
 * doubles up into a white blob behind the player's kart.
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
import { BOOST_SPARK, DRIFT_SPARK, PUFF, RING_POP, SKID, SPARKLE, TWINKLE, WIND, WIND_LOW } from './styles';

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
/** The rank chevron is a third of a kart's width across (the sprite's quad is a little larger than the chevron). */
const ARROW_SIZE = 0.8;
const POP_TIME = 0.08;
/** Top speed of each race class, m/s, before the pilot's own factor (the simulation's tuning). */
const CLASS_TOP: Record<string, number> = { cruise: 24, race: 29, hyper: 34 };
/** Speed lines begin at this share of the kart's top speed and are full at 100%. */
const LINES_FROM = 0.9;
/** Item boxes farther than this from the camera get no halo on Low. */
const BOX_HALO_RANGE = 90;
const PRIZE_TIME = 0.55;
const TARGET_TIME = 1.2;
const HIT_FLASH_TIME = 0.28;
/** No more than this many particles per emitter per frame, however long the frame was. */
const MAX_PER_FRAME = 4;
const SHIELD_RGB = itemColor(Item.Shield);
/** The halo colours of the item boxes on Low: the colours of their glass. */
const BOX_HALO: readonly Rgb[] = [CYAN, MAGENTA];
/** Slipstream air: a pale cyan (#7fe9ff). */
const WIND_TINT: Rgb = { r: 0.212, g: 0.815, b: 1 };
/** Metres between the hoops of the warp tunnel. */
const HOOP_GAP = 7;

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
  private readonly turboTriple = new Uint8Array(MAX_KARTS);
  private readonly shieldAge = new Float32Array(MAX_KARTS).fill(-1);
  private readonly popT = new Float32Array(MAX_KARTS);
  private readonly prizeT = new Float32Array(MAX_KARTS);
  private readonly prizeColor: Rgb[] = new Array<Rgb>(MAX_KARTS).fill(WHITE);
  private boostLevel = 0;
  private speedLevel = 0;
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
    this.turboTriple.fill(0);
    this.shieldAge.fill(-1);
    this.popT.fill(0);
    this.prizeT.fill(0);
    this.boostLevel = this.speedLevel = this.warpLevel = this.slipLevel = 0;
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
      this.drift(ctx, k, i, dt, local || ctx.budget.othersTrails);
      if (local || ctx.budget.othersTrails) this.trails(ctx, k, i, dt);
      this.markers(ctx, k, i, dt);
    }
    if (ctx.budget.lowGlow) this.boxHalos(ctx, world);

    const me = karts[localKart];
    const boosting = !!me && me.boostT > 0;
    const warping = !!me && me.warpT > 0;
    const slip = me && !boosting ? clamp01(me.slipT / 1.2) : 0;
    this.boostLevel = damp(this.boostLevel, boosting ? 1 : 0, boosting ? 14 : 4, dt);
    // Flat out without a boost: a few lines from 90% of the kart's own top speed, never below.
    const top = me ? (CLASS_TOP[world.setup?.speed] ?? CLASS_TOP.race!) * (me.mods?.topSpeed ?? 1) : 1;
    const flatOut = me && me.respawnT <= 0 ? clamp01((Math.abs(me.speed) / top - LINES_FROM) / (1 - LINES_FROM)) : 0;
    this.speedLevel = damp(this.speedLevel, flatOut, 5, dt);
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
      Math.min(1, this.boostLevel * 0.7 + this.warpLevel * 0.5 + this.slipLevel * 0.25) * share,
      Math.max(this.boostLevel, this.speedLevel * 0.45) * share,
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

  /**
   * Drift sparks, for every kart: a small bright sparkle at BOTH rear corners whose colour is the
   * charge (blue, then yellow, then pink), a few fat sparks off the outside corner and a short
   * glowing mark on the road. `full` false (rivals on Low) keeps the two sparkles only.
   */
  private drift(ctx: FxContext, k: KartState, i: number, dt: number, full: boolean): void {
    const speed = Math.abs(k.speed);
    if (k.driftDir === 0 || !k.grounded || speed <= 3 || k.respawnT > 0) return;
    const sprites = ctx.sprites;
    const density = ctx.budget.density;
    const t = this.time;
    const L = layoutOf(k);
    const cx = L.spark[0];
    const cy = L.spark[1];
    const cz = L.spark[2];
    const tier = Math.min(3, Math.max(0, k.driftTier));
    const color = DRIFT_TIER[tier] ?? DRIFT_TIER[0]!;
    if (full) {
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
            tier === 0 ? 0.4 : 0.55 + 0.1 * tier,
          );
        }
      }
    }
    if (tier === 0) return;
    // The charge: a sparkle at each rear corner, a little bigger with every tier. The tier shows
    // in the colour first; nothing here is larger than a wheel.
    const out = -k.driftDir;
    const pulse = ctx.reducedMotion ? 1 : 0.88 + 0.12 * Math.sin(t * 24 + i);
    for (let side = -1; side <= 1; side += 2) {
      const lead = side === out ? 1 : 0.82;
      const x = P.x - F.x * cz + R.x * cx * side + U.x * (cy + 0.08);
      const y = P.y - F.y * cz + R.y * cx * side + U.y * (cy + 0.08);
      const z = P.z - F.z * cz + R.z * cx * side + U.z * (cy + 0.08);
      // No glow pass on Low: a soft pool of the tier's colour under the sparkle stands in for it.
      if (ctx.budget.lowGlow) sprites.sprite(SHAPE.glow, x, y, z, 0.95 + 0.15 * tier, color, 0.55);
      sprites.sprite(SHAPE.star, x, y, z, (0.4 + 0.1 * tier) * pulse * lead, color, 1, 1, ctx.reducedMotion ? 0 : t * 1.6 * side + i);
    }
    if (!full) return;
    const sparkRate = (8 + 4 * tier) * density;
    for (let j = this.due(this.sparkAcc, i, sparkRate, dt); j > 0; j--) {
      const wheel = rand() < 0.3 ? -out : out;
      const lift = randRange(2.2, 4);
      const back = randRange(1, 3);
      const side = randRange(1.6, 3) * wheel;
      sprites.spawn(
        DRIFT_SPARK,
        P.x - F.x * cz + R.x * cx * wheel + U.x * cy,
        P.y - F.y * cz + R.y * cx * wheel + U.y * cy,
        P.z - F.z * cz + R.z * cx * wheel + U.z * cy,
        k.vel.x * 0.6 + U.x * lift - F.x * back + R.x * side,
        k.vel.y * 0.6 + U.y * lift - F.y * back + R.y * side,
        k.vel.z * 0.6 + U.z * lift - F.z * back + R.z * side,
        color,
        0.6 + 0.1 * tier,
      );
    }
  }

  /** Low has no glow pass: every item box in view gets one soft pool of light instead. */
  private boxHalos(ctx: FxContext, world: IWorld): void {
    const boxes = world.track.itemBoxes;
    const timers = world.boxTimers;
    if (!boxes || !timers) return;
    const eye = ctx.eye;
    for (let b = 0; b < boxes.length; b++) {
      if (timers[b]! > 0) continue;
      const box = boxes[b]!;
      world.track.toWorld(box.ribbon, box.s, box.d, 1.15, at);
      const far = Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z);
      if (far > BOX_HALO_RANGE) continue;
      ctx.sprites.sprite(SHAPE.glow, at.x, at.y, at.z, 2.6, BOX_HALO[b % BOX_HALO.length]!, 0.5 * Math.min(1, (BOX_HALO_RANGE - far) / 20));
    }
  }

  private trails(ctx: FxContext, k: KartState, i: number, dt: number): void {
    const sprites = ctx.sprites;
    const density = ctx.budget.density;
    const speed = Math.abs(k.speed);
    const L = layoutOf(k);
    // The rear corners, where the dust comes from.
    const cx = L.spark[0];
    const cz = L.spark[2];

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
      // The flame itself belongs to the kart model. What this layer adds is what leaves it: small
      // soft sparks shaken loose behind the tip, and the flame's light lying on the road.
      const tint = warping ? MAGENTA : (this.boostColor[i] ?? ORANGE);
      const reach = 1.1 + 0.9 * clamp01((k.boostMul - 1) / 0.5);
      const drop = Math.max(0.12, L.nozzle[1] - reach * 0.2);
      for (let j = this.due(this.flameAcc, i, 26 * density, dt); j > 0; j--) {
        const side = nozzles === 1 ? 0 : rand() < 0.5 ? -1 : 1;
        sprites.spawn(
          BOOST_SPARK,
          P.x - F.x * (L.nozzle[2] + reach) + R.x * L.nozzleX * side + U.x * drop,
          P.y - F.y * (L.nozzle[2] + reach) + R.y * L.nozzleX * side + U.y * drop,
          P.z - F.z * (L.nozzle[2] + reach) + R.z * L.nozzleX * side + U.z * drop,
          k.vel.x * 0.7 - F.x * 4 + R.x * randSigned() * 1.2 + U.x * randSigned() * 0.8,
          k.vel.y * 0.7 - F.y * 4 + R.y * randSigned() * 1.2 + U.y * randSigned() * 0.8,
          k.vel.z * 0.7 - F.z * 4 + R.z * randSigned() * 1.2 + U.z * randSigned() * 0.8,
          tint,
          randRange(0.7, 1.15),
        );
      }
      // A soft pool of the flame's colour on the road under it, while the kart is near the road.
      const h = k.at.h;
      if (h > -0.5 && h < 1.5 && k.respawnT <= 0) {
        const fade = clamp01(k.boostT / 0.25) * (1 - clamp01(h / 1.5));
        const back = L.nozzle[2] + 0.9;
        ctx.rings.ring(
          P.x - F.x * back - U.x * Math.max(0, h),
          P.y - F.y * back - U.y * Math.max(0, h),
          P.z - F.z * back - U.z * Math.max(0, h),
          U.x,
          U.y,
          U.z,
          0.6 + 0.3 * nozzles,
          0.1,
          tint,
          (warping ? 0.35 : 0.35 * fade),
          0,
          0,
          -1,
        );
      }
    }

    // Slipstream (the player's own kart only): hairs of air streaming past on either side of the
    // kart, never across it. Warp: the same for every kart, magenta, longer and denser.
    const slip = k.boostT > 0 || i !== this.local ? 0 : clamp01(k.slipT / 1.2);
    const windRate = warping ? 50 : slip > 0.05 ? (ctx.budget.lowGlow ? 67 : 60) * slip : 0;
    if (windRate > 0 && !ctx.reducedMotion) {
      const color = warping ? MAGENTA : WIND_TINT;
      const style = ctx.budget.lowGlow ? WIND_LOW : WIND;
      // World speed of the streak (its length is this times the style's stretch); the kart leaves
      // it behind at its own speed on top.
      const rush = warping ? 26 : 12;
      for (let j = this.due(this.windAcc, i, windRate * density, dt); j > 0; j--) {
        // Left or right of the kart, from road height to just over the pilot's head, and at least
        // 0.9 m out from the centre line: nothing crosses the body or the nozzles.
        const ang = randSigned() * 1.0;
        const radius = warping ? randRange(1.9, 3.2) : randRange(1.8, 2.4);
        const ahead = randRange(3, warping ? 14 : 7);
        const c = Math.cos(ang) * (rand() < 0.5 ? -1 : 1);
        const s = Math.abs(Math.sin(ang));
        sprites.spawn(
          style,
          P.x + F.x * ahead + R.x * c * radius + U.x * (s * radius + 0.35),
          P.y + F.y * ahead + R.y * c * radius + U.y * (s * radius + 0.35),
          P.z + F.z * ahead + R.z * c * radius + U.z * (s * radius + 0.35),
          -F.x * rush,
          -F.y * rush,
          -F.z * rush,
          color,
          warping ? 1.3 : 1,
        );
      }
    }

    if (warping) this.warpTunnel(ctx, k, i);
  }

  /** Warp Drive: the kart drawn out into streaks, flying through hoops of light. */
  private warpTunnel(ctx: FxContext, k: KartState, i: number): void {
    const sprites = ctx.sprites;
    const fade = clamp01(k.warpT / 0.4);
    // Streaks off the rear corners and the roof, as if the kart were smeared along its path. They
    // start BEHIND the kart's rear face and are thin, so the body keeps its own colours.
    const L = layoutOf(k);
    const len = 6;
    const from = L.halfLength + 0.2;
    for (let j = 0; j < 5; j++) {
      const sx = j === 4 ? 0 : (j % 2 === 0 ? -1 : 1) * (L.halfWidth + 0.05);
      const sy = j === 4 ? 1.25 : j < 2 ? 0.3 : 0.85;
      const flick = ctx.reducedMotion ? 0.9 : 0.75 + 0.25 * Math.sin(this.time * 37 + j * 2.1 + i);
      const l = len * flick;
      sprites.streak(
        P.x - F.x * (from + l * 0.5) + R.x * sx + U.x * sy,
        P.y - F.y * (from + l * 0.5) + R.y * sx + U.y * sy,
        P.z - F.z * (from + l * 0.5) + R.z * sx + U.z * sy,
        F.x * l,
        F.y * l,
        F.z * l,
        j === 4 ? 0.25 : 0.2,
        j % 2 === 0 ? MAGENTA : CYAN,
        0.7 * fade,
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
          big ? 0.5 : 0.34,
          big ? GOLD : ORANGE,
          1,
          0.3,
          t * 2 + j,
        );
      }
    }

    // Bubble Shield: the bubble is the kart model's. This layer only bursts it: when it takes a
    // hit it flies apart into curved plates, with one ring running out along the road.
    const pop = this.popT[i]!;
    if (pop > 0) {
      const left = pop - dt;
      this.popT[i] = left;
      if (left <= 0) {
        at.x = P.x + U.x * 0.85;
        at.y = P.y + U.y * 0.85;
        at.z = P.z + U.z * 0.85;
        ctx.chunks.throwChunks(at, U, ctx.budget.density < 0.6 ? 5 : 7, SHIELD_RGB, 0.3, 7, 0.28, k.vel);
        ctx.rings.spawn(P.x, P.y, P.z, U.x, U.y, U.z, 1.2, 2.6, 0.3, 0.1, 0.35, SHIELD_RGB, 0.85);
        sprites.spawn(RING_POP, at.x, at.y, at.z, k.vel.x, k.vel.y, k.vel.z, SHIELD_RGB, 0.7);
        for (let j = 0; j < 5; j++) {
          sprites.spawn(
            TWINKLE,
            at.x,
            at.y,
            at.z,
            k.vel.x + randSigned() * 5 + U.x * 3,
            k.vel.y + randSigned() * 5 + U.y * 3,
            k.vel.z + randSigned() * 5 + U.z * 3,
            SHIELD_RGB,
            0.8,
          );
        }
      }
    }

    const hit = this.hitT[i]!;
    if (hit > 0) {
      this.hitT[i] = hit - dt;
      const left = hit / HIT_FLASH_TIME;
      // A pop of the attacker's colour ABOVE the kart and a sparkle in it: the kart itself, which
      // is spinning or squashed by now, stays in full view under them.
      const lift = layoutOf(k).iconY + 0.15;
      sprites.sprite(SHAPE.glow, P.x + U.x * lift, P.y + U.y * lift, P.z + U.z * lift, 1.1 + (1 - left) * 0.8, this.hitColor[i]!, left * 0.4, 1);
      sprites.sprite(
        SHAPE.star,
        P.x + U.x * lift,
        P.y + U.y * lift,
        P.z + U.z * lift,
        0.8 + (1 - left) * 0.7,
        this.hitColor[i]!,
        left,
        0.6,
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

    // The item the player has just won pops up over their kart: out of nothing, past full size,
    // back to it, then away. Rivals get none: eight of them would be a fairground.
    const prize = this.prizeT[i]!;
    if (prize > 0) this.prizeT[i] = prize - dt;
    if (prize > 0 && i === this.local) {
      const age = 1 - prize / PRIZE_TIME;
      const grow = age < 0.3 ? (age / 0.3) * 1.2 : age < 0.5 ? 1.2 - ((age - 0.3) / 0.2) * 0.2 : 1;
      const leave = Math.min(1, prize / 0.1);
      const lift = layoutOf(k).iconY + 0.35 + 0.25 * Math.sin(age * 3.1416);
      const color = this.prizeColor[i]!;
      const x = P.x + U.x * lift;
      const y = P.y + U.y * lift;
      const z = P.z + U.z * lift;
      sprites.sprite(SHAPE.glow, x, y, z, 1.1 * grow * leave, color, 0.5);
      sprites.sprite(SHAPE.shard, x, y, z, 0.6 * grow * leave, color, 1, 0.6, Math.sin(t * 6) * 0.25);
      sprites.sprite(SHAPE.star, x + R.x * 0.28, y + R.y * 0.28, z + R.z * 0.28, 0.24 * grow * leave, color, 1, 1, t * 3);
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
        1.5 + left * 1.6,
        0.22,
        color,
        Math.min(1, (1 - left) * 4 + 0.3),
        6,
        t * 6,
      );
    }
  }
}
