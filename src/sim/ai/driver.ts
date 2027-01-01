/**
 * One computer driver, one tick: follows the racing line by pure pursuit, keeps to the speed
 * profile, drifts the corners that pay, and steers round whatever awareness.ts reports.
 *
 * Everything is measured in the kart's own frame (fwd, up, right = fwd × up) and the track's
 * frame, never against world axes, so the same code drives inside the ring.
 */
import type { InputState } from '@/core/input';
import { approach, clamp, clamp01, dot, vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import { SURF_LAUNCH, makeFrame } from '@/core/track';
import { rescueKart } from '../actions';
import { BOOST, DRIFT, DT, TOP_SPEED } from '../tuning';
import { AI, CPU, MISTAKE, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';
import { planAround, rubberBand, type Plan } from './awareness';
import { bakedTrack, sampleAt, sampleIndex, signedDistance, type BakedTrack } from './line';
import type { AiMemory } from './memory';
import { speedProfiles, type SpeedProfile } from './profile';
import { pathPoint, type PathPoint } from './route';
import { shouldUseItem } from './use-items';

const frame = makeFrame();
const point: PathPoint = { ribbon: 0, s: 0 };
const target = vec3();
const plan: Plan = { shift: 0, rate: 0, speedCap: Infinity, busy: false };
const itemView = { skill: 0, straightAhead: false, heldFor: 0 };

/** Distances ahead at which the speed profile is checked, so braking also works across junctions. */
const SPEED_PROBES = [0, 10, 22, 36, 52, 70];

/** The turn rate the kart can reach at this speed, rad/s (design §18.3). */
export function yawLimit(speed: number, top: number, turn: number): number {
  const v = Math.max(speed, 0.5);
  return Math.min(v / AI.yawLowSpeed, AI.yawMax * (1 - AI.yawFalloff * Math.min(1, v / top))) * turn;
}

function chooseShortcut(k: KartState, mem: AiMemory, baked: BakedTrack, level: CpuProfile): void {
  if (baked.ribbons.length < 2) return;
  if (k.at.ribbon !== 0) {
    mem.branch = 0;
    return;
  }
  const L = baked.ribbons[0]!.length;
  for (let r = 1; r < baked.ribbons.length; r++) {
    const b = baked.ribbons[r]!;
    const toEntry = signedDistance(k.at.s, b.entryS, L);
    if (toEntry > 8 && toEntry < 80) {
      if (mem.decidedFor !== r) {
        mem.decidedFor = r;
        mem.branch = mem.rng.chance(level.shortcut) ? r : 0;
      }
      // Anyone takes it with a boost running: that is what makes the rough entry worth it.
      if (mem.branch === 0 && toEntry < 40 && k.boostT > 0.7) mem.branch = r;
    } else if (mem.decidedFor === r && (toEntry < -60 || toEntry > 120)) {
      mem.decidedFor = 0;
      if (mem.branch === r) mem.branch = 0;
    }
  }
}

function updateMistake(world: World, mem: AiMemory, level: CpuProfile): void {
  const now = world.time;
  if (mem.mistake !== 'none' && now >= mem.mistakeUntil) mem.mistake = 'none';
  if (level.mistakes <= 0) return;
  if (mem.nextMistakeAt === 0)
    mem.nextMistakeAt = Math.max(now, 4) + (MISTAKE.interval / level.mistakes) * mem.rng.range(0.3, 1.4);
  if (now < mem.nextMistakeAt) return;
  mem.mistake = mem.rng.pick(
    level.drift
      ? (['lateBrake', 'wide', 'lift', 'lateDrift'] as const)
      : (['lateBrake', 'wide', 'lift'] as const),
  );
  mem.mistakeSide = mem.rng.chance(0.5) ? 1 : -1;
  mem.mistakeUntil = now + MISTAKE.duration * mem.rng.range(0.7, 1.3);
  mem.nextMistakeAt = now + (MISTAKE.interval / level.mistakes) * mem.rng.range(0.6, 1.4);
}

const planned = { now: 0, min: 0 };

/**
 * Target speed from the profile: `now` is the most the kart may do and still make every probe
 * ahead, `min` the slowest point of the next few dozen metres.
 */
function plannedSpeed(
  baked: BakedTrack,
  profiles: SpeedProfile[],
  k: KartState,
  mem: AiMemory,
  drifting: boolean,
): void {
  let allowed = Infinity;
  let min = Infinity;
  for (const ahead of SPEED_PROBES) {
    if (ahead === 0) {
      point.ribbon = k.at.ribbon;
      point.s = k.at.s;
    } else {
      pathPoint(baked, k.at.ribbon, k.at.s, ahead, mem.branch, point);
    }
    const p = profiles[point.ribbon]!;
    const v = sampleAt(drifting ? p.drift : p.grip, baked.ribbons[point.ribbon]!, point.s);
    if (ahead <= 40) min = Math.min(min, v);
    allowed = Math.min(allowed, Math.sqrt(v * v + 2 * AI.brakeDecel * ahead));
  }
  planned.now = allowed;
  planned.min = min;
}

function driftZoneAt(baked: BakedTrack, k: KartState, mem: AiMemory, ahead: number): -1 | 0 | 1 {
  pathPoint(baked, k.at.ribbon, k.at.s, ahead, mem.branch, point);
  const rb = baked.ribbons[point.ribbon]!;
  return rb.drift[sampleIndex(rb, point.s)]! as -1 | 0 | 1;
}

/** Handles being stuck. Returns true when it has taken over the controls this tick. */
function recover(world: World, k: KartState, mem: AiMemory, steerToLine: number, out: InputState): boolean {
  if (k.spinT > 0 || k.respawnT > 0 || k.stallT > 0 || world.time < 1.5) {
    mem.slowT = 0;
    mem.reverseT = 0;
    return false;
  }
  if (mem.reverseT > 0) {
    mem.reverseT -= DT;
    out.throttle = 0;
    out.brake = 1;
    // Backing up, the nose swings the opposite way to the stick.
    out.steer = -mem.reverseSteer;
    out.drift = false;
    // A short grace afterwards so pulling away does not count as stuck again.
    if (mem.reverseT <= 0) mem.slowT = -1;
    return true;
  }
  if (Math.abs(k.speed) < AI.stuckSpeed && k.grounded) {
    mem.slowT += DT;
    if (mem.slowT > AI.stuckTime) {
      mem.slowT = 0;
      mem.stuckCount++;
      if (mem.stuckCount > AI.stuckRescueAfter) {
        mem.stuckCount = 0;
        rescueKart(world, k);
      } else {
        mem.reverseT = AI.reverseTime;
        mem.reverseSteer = steerToLine >= 0 ? 1 : -1;
      }
    }
  } else {
    if (mem.slowT > 0) mem.slowT = 0;
    else if (mem.slowT < 0) mem.slowT = Math.min(0, mem.slowT + DT);
    if (k.speed > 12) mem.stuckCount = 0;
  }
  return false;
}

function useItems(
  world: World,
  k: KartState,
  mem: AiMemory,
  level: CpuProfile,
  straightAhead: boolean,
  out: InputState,
): void {
  const now = world.time;
  if (k.item !== mem.itemSeen || k.itemCount !== mem.itemCountSeen) {
    mem.itemSeen = k.item;
    mem.itemCountSeen = k.itemCount;
    mem.itemSince = now;
    mem.itemReactT = -1;
  }
  if (mem.itemPressTicks > 0) {
    mem.itemPressTicks--;
    out.item = true;
    return;
  }
  if (now < mem.itemPauseUntil) return;
  itemView.skill = level.itemSkill;
  itemView.straightAhead = straightAhead;
  itemView.heldFor = now - mem.itemSince;
  const want = shouldUseItem(world, k, itemView);
  if (mem.itemReactT < 0) {
    if (want)
      mem.itemReactT = level.reaction * mem.rng.range(1, 1.6) + (1 - level.itemSkill) * mem.rng.range(0, 1);
    return;
  }
  mem.itemReactT -= DT;
  if (mem.itemReactT > 0) return;
  mem.itemReactT = -1;
  // The moment may have passed while the driver was reacting.
  if (!want) return;
  mem.itemPressTicks = 4;
  mem.itemPauseUntil = now + 0.45;
  out.item = true;
}

export function drive(world: World, k: KartState, mem: AiMemory, out: InputState): void {
  out.steer = 0;
  out.throttle = 0;
  out.brake = 0;
  out.drift = false;
  out.item = false;
  out.lookBack = false;

  // On the grid: wait for the chosen moment, then hold the accelerator through GO.
  if (world.time < mem.launchAt) return;
  if (world.phase === 'countdown') {
    out.throttle = 1;
    return;
  }

  const level = CPU[world.setup.cpu];
  const track = world.track;
  const baked = bakedTrack(track);
  const vmax = TOP_SPEED[world.setup.speed];
  const top = vmax * k.mods.topSpeed;
  const profiles = speedProfiles(track, vmax);
  const speed = Math.max(0, k.speed);
  const now = world.time;

  chooseShortcut(k, mem, baked, level);
  updateMistake(world, mem, level);
  const mistake = k.finished ? 'none' : mem.mistake;

  // ---- line: where across the road to be ----
  const baseShift = mistake === 'wide' ? MISTAKE.wide * mem.mistakeSide : 0;
  planAround(world, k, mem, baked, speed, baseShift, plan);
  mem.offset = approach(mem.offset, plan.shift, plan.rate * DT);

  // ---- steering: pure pursuit toward a point on the line ahead ----
  const look = AI.lookBase + AI.lookTime * speed;
  pathPoint(baked, k.at.ribbon, k.at.s, look, mem.branch, point);
  const rb = baked.ribbons[point.ribbon]!;
  const lineD = sampleAt(rb.d, rb, point.s);
  const wantD = clamp(lineD + mem.offset, sampleAt(rb.lo, rb, point.s), sampleAt(rb.hi, rb, point.s));
  track.toWorld(point.ribbon, point.s, wantD, 0, target);
  const tx = target.x - k.pos.x;
  const ty = target.y - k.pos.y;
  const tz = target.z - k.pos.z;
  const f = k.fwd;
  const u = k.up;
  // right = fwd × up
  const rx = f.y * u.z - f.z * u.y;
  const ry = f.z * u.x - f.x * u.z;
  const rz = f.x * u.y - f.y * u.x;
  const ahead = tx * f.x + ty * f.y + tz * f.z;
  const side = tx * rx + ty * ry + tz * rz;
  const limit = yawLimit(speed, top, k.mods.turn);
  // The arc through the kart and the target, tangent to the heading, has curvature 2·side/dist².
  const yawWanted = ((2 * side) / Math.max(1, ahead * ahead + side * side)) * Math.max(speed, 2);
  let steer: number;
  if (ahead < 1) steer = side >= 0 ? 1 : -1;
  else if (k.driftDir !== 0)
    steer =
      k.driftDir * clamp(((yawWanted * k.driftDir) / limit - AI.driftYawBase) / AI.driftYawRange, -1, 1);
  else steer = clamp(yawWanted / limit, -1, 1);

  // ---- speed ----
  const drifting = k.driftDir !== 0;
  plannedSpeed(baked, profiles, k, mem, drifting);
  const straightAhead = planned.min >= top * 0.97 && !plan.busy;
  let share = level.speed + rubberBand(world, k);
  if (mistake === 'lift') share -= MISTAKE.lift;
  if (k.finished) share = Math.min(share, 0.6);
  const corner = level.corner * (mistake === 'lateBrake' ? MISTAKE.lateBrake : 1);
  const targetSpeed = Math.min(planned.now * corner, top * share, plan.speedCap);
  if (speed > targetSpeed + (drifting ? 4 : 1.5)) {
    out.brake = clamp01((speed - targetSpeed) / 4);
  } else {
    out.throttle = clamp01((targetSpeed - speed) * 0.8 + 0.4);
  }

  // ---- drift ----
  if (mem.driftHeld) {
    const dir = mem.driftDir;
    const heldFor = now - mem.driftSince;
    // The kart may take a moment to hop into the drift; after that, losing it means it ended.
    const lost = heldFor > DRIFT.hopTime + 0.25 && k.driftDir !== dir && k.hopT <= 0;
    const zoneOver = heldFor > 0.3 && driftZoneAt(baked, k, mem, speed * 0.1) !== dir;
    // A drift cannot straighten past a point: let go when the line needs less turning than that.
    const slack = (yawWanted * dir) / limit < AI.driftYawBase - AI.driftYawRange + 0.05;
    mem.driftSlackT = slack ? mem.driftSlackT + DT : 0;
    if (lost || zoneOver || mem.driftSlackT > 0.25 || !k.grounded || k.spinT > 0 || plan.busy) {
      mem.driftHeld = false;
      mem.driftCooldownUntil = now + 0.35;
    } else {
      out.drift = true;
      if (k.driftDir === 0) steer = dir * Math.max(0.7, Math.abs(steer));
    }
  } else if (
    level.drift &&
    !k.finished &&
    k.grounded &&
    k.spinT <= 0 &&
    !plan.busy &&
    now >= mem.driftCooldownUntil
  ) {
    const lead = mistake === 'lateDrift' ? -0.35 : AI.driftLead;
    const dir = driftZoneAt(baked, k, mem, Math.max(0, speed * lead));
    const fastEnough = speed > Math.max(DRIFT.minSpeed + 1, top * AI.driftMinSpeedShare);
    // Only with the nose already turning that way and the kart near its line: a drift started
    // out of position ends in the wall.
    if (
      dir !== 0 &&
      fastEnough &&
      steer * dir > 0.05 &&
      Math.abs(mem.offset) < 1.5 &&
      driftZoneAt(baked, k, mem, speed * 0.5) === dir
    ) {
      mem.driftHeld = true;
      mem.driftDir = dir;
      mem.driftSince = now;
      mem.driftSlackT = 0;
      out.drift = true;
      steer = dir * Math.max(0.7, Math.abs(steer));
    }
  }

  // ---- in the air ----
  if (!k.grounded) {
    steer *= 0.5;
    // Trick boost: tap Drift just after leaving a ramp.
    if (level.drift && k.airTime > 0.02 && k.airTime < BOOST.trickWindow * 0.7 && k.driftDir === 0) {
      const ribbon = track.ribbons[k.at.ribbon]!;
      const from = sampleIndex(ribbon, k.at.s - 6);
      const to = sampleIndex(ribbon, k.at.s);
      if ((ribbon.surface[from]! | ribbon.surface[to]!) & SURF_LAUNCH) {
        out.drift = true;
        steer = 0;
      }
    }
  }

  out.steer = steer;
  if (k.finished) return;
  if (recover(world, k, mem, steer, out)) return;
  // Facing the wrong way at a crawl: full lock round, no brake.
  const heading = dot(k.fwd, track.frameAt(k.at.ribbon, k.at.s, frame).t);
  if (heading < 0 && speed < 6) {
    out.brake = 0;
    out.throttle = 0.6;
  }
  useItems(world, k, mem, level, straightAhead, out);
}
