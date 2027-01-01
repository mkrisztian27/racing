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
import { AI, MISTAKE, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';
import { planAround, rubberBand, type Plan } from './awareness';
import { raceLevel } from './level';
import { bakedTrack, sampleAt, sampleIndex, type BakedTrack } from './line';
import type { AiMemory } from './memory';
import { speedProfiles, yawLimit, type SpeedProfile } from './profile';
import { pathPoint, type PathPoint } from './route';
import { chooseShortcut, turboPlan } from './shortcut';
import { shouldUseItem, type ItemView } from './use-items';

const frame = makeFrame();
const point: PathPoint = { ribbon: 0, s: 0 };
const target = vec3();
const plan: Plan = {
  shift: 0,
  rate: 0,
  speedCap: Infinity,
  busy: false,
  squeeze: 0,
  waiting: false,
  aimDist: Infinity,
  aimLine: 0,
};
const itemView: ItemView = { skill: 0, straightAhead: false, openAhead: false, heldFor: 0, turbo: 0 };

/** Distances ahead at which the speed profile is checked, so braking also works across junctions. */
const SPEED_PROBES = [0, 10, 22, 36, 52, 70];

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

function driftZoneAt(
  baked: BakedTrack,
  profiles: SpeedProfile[],
  k: KartState,
  mem: AiMemory,
  ahead: number,
): -1 | 0 | 1 {
  pathPoint(baked, k.at.ribbon, k.at.s, ahead, mem.branch, point);
  return profiles[point.ribbon]!.zones[sampleIndex(baked.ribbons[point.ribbon]!, point.s)]! as -1 | 0 | 1;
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
  openAhead: boolean,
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
  itemView.openAhead = openAhead;
  itemView.heldFor = now - mem.itemSince;
  itemView.turbo = turboPlan(world, k, mem);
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

  const level = raceLevel(world);
  const track = world.track;
  const baked = bakedTrack(track);
  const vmax = TOP_SPEED[world.setup.speed];
  const top = vmax * k.mods.topSpeed;
  const profiles = speedProfiles(track, vmax);
  const speed = Math.max(0, k.speed);
  const now = world.time;

  chooseShortcut(world, k, mem, level);
  updateMistake(world, mem, level);
  const mistake = k.finished ? 'none' : mem.mistake;

  // ---- line: where across the road to be ----
  // Each driver favours a slightly different line, so a pack does not queue on one rail.
  const baseShift = mem.lane + (mistake === 'wide' ? MISTAKE.wide * mem.mistakeSide : 0);
  planAround(world, k, mem, baked, speed, baseShift, plan);
  // Dodging a hazard rules out drifting; making room for another kart does not (a drift can
  // still widen or tighten its arc), unless it means braking hard behind it.
  const swerving =
    plan.busy &&
    (plan.squeeze > 0
      ? Math.abs(plan.shift - mem.offset) > 1.2 || plan.speedCap < Infinity
      : plan.speedCap < speed - 3);
  mem.offset = approach(mem.offset, plan.shift, plan.rate * DT);

  // ---- steering: pure pursuit toward a point on the line ahead ----
  const look = AI.lookBase + (k.driftDir !== 0 ? AI.lookTimeDrift : AI.lookTime) * speed;
  pathPoint(baked, k.at.ribbon, k.at.s, look, mem.branch, point);
  const rb = baked.ribbons[point.ribbon]!;
  const lineD = sampleAt(rb.d, rb, point.s);
  const squeeze = plan.squeeze;
  // The shift round a hazard is measured from the racing line at the hazard. Where the line moves
  // across the road on the way there (out of a corner), the line at the look-ahead point is
  // somewhere else, and steering by it put the kart metres from where it meant to pass: as the
  // hazard comes up, the aim goes over to the line at the hazard.
  const nearHazard = clamp01(1 - (plan.aimDist - look) / AI.aimBlend);
  const bias = nearHazard > 0 ? nearHazard * (plan.aimLine - lineD) : 0;
  mem.aimBias = approach(mem.aimBias, bias, AI.aimBiasRate * DT);
  const wantD = clamp(
    lineD + mem.aimBias + mem.offset,
    sampleAt(rb.lo, rb, point.s) - squeeze,
    sampleAt(rb.hi, rb, point.s) + squeeze,
  );
  track.toWorld(point.ribbon, point.s, wantD, 0, target);
  const tx = target.x - k.pos.x;
  const ty = target.y - k.pos.y;
  const tz = target.z - k.pos.z;
  const u = k.up;
  // Aim with a direction halfway between the nose and the direction of travel. In a slide (most
  // of all in a drift) the kart moves several degrees outside where it points: aiming the nose
  // alone runs it wide, aiming the travel direction alone reacts late and weaves.
  let fx = k.fwd.x;
  let fy = k.fwd.y;
  let fz = k.fwd.z;
  const vn = k.vel.x * u.x + k.vel.y * u.y + k.vel.z * u.z;
  const px = k.vel.x - u.x * vn;
  const py = k.vel.y - u.y * vn;
  const pz = k.vel.z - u.z * vn;
  const planar = Math.hypot(px, py, pz);
  if (planar > 4 && px * fx + py * fy + pz * fz > 0) {
    fx += px / planar;
    fy += py / planar;
    fz += pz / planar;
    const l = Math.hypot(fx, fy, fz);
    fx /= l;
    fy /= l;
    fz /= l;
  }
  // right = forward × up
  const rx = fy * u.z - fz * u.y;
  const ry = fz * u.x - fx * u.z;
  const rz = fx * u.y - fy * u.x;
  const ahead = tx * fx + ty * fy + tz * fz;
  const side = tx * rx + ty * ry + tz * rz;
  const limit = yawLimit(speed, top) * k.mods.turn;
  // The arc through the kart and the target, tangent to that direction, has curvature 2·side/dist².
  const yawWanted = ((2 * side) / Math.max(1, ahead * ahead + side * side)) * Math.max(speed, 2);
  let steer: number;
  if (ahead < 1) steer = side >= 0 ? 1 : -1;
  else if (k.driftDir !== 0)
    steer = k.driftDir * clamp(((yawWanted * k.driftDir) / limit - DRIFT.arcBase) / DRIFT.arcSteer, -1, 1);
  else steer = clamp(yawWanted / limit, -1, 1);

  // ---- speed ----
  const drifting = k.driftDir !== 0;
  plannedSpeed(baked, profiles, k, mem, drifting);
  const straightAhead = planned.min >= top * 0.97 && !plan.busy;
  const band = rubberBand(world, k);
  let share = level.speed * mem.pace + band;
  if (mistake === 'lift') share -= MISTAKE.lift;
  if (k.finished) share = Math.min(share, 0.6);
  // Off the racing line the corner is tighter or the exit wider than the profile assumes.
  const offLine = 1 - Math.min(AI.offLineMax, AI.offLineSlow * Math.abs(mem.offset - mem.lane));
  // Easing off for the people behind is done in the corners too; pushing only on the straights.
  const corner =
    level.corner *
    mem.pace *
    Math.min(1, 1 + band) *
    offLine *
    (mistake === 'lateBrake' ? MISTAKE.lateBrake : 1);
  mem.ownSpeed = Math.min(planned.now * corner, top * share);
  const targetSpeed = Math.min(mem.ownSpeed, plan.speedCap);
  if (targetSpeed < 1) {
    // Holding at a shut gate: stand still, off the pedal (a held pedal would call the rescue drone).
    out.brake = speed > 0.3 ? 1 : 0;
  } else if (speed > targetSpeed + (drifting ? AI.brakeBandDrift : AI.brakeBand)) {
    out.brake = clamp01((speed - targetSpeed) / AI.brakeFull);
  } else {
    // The pedal asks for a share of top speed; the kart coasts down to it when it is going faster.
    out.throttle = clamp(targetSpeed / top, 0.1, 1);
  }

  // ---- drift ----
  if (mem.driftHeld) {
    const dir = mem.driftDir;
    const heldFor = now - mem.driftSince;
    // The kart may take a moment to hop into the drift; after that, losing it means it ended.
    const lost = heldFor > DRIFT.hopTime + 0.25 && k.driftDir !== dir && k.hopT <= 0;
    const zoneOver = heldFor > 0.3 && driftZoneAt(baked, profiles, k, mem, speed * 0.1) !== dir;
    // A drift cannot straighten past a point: let go when the line needs less turning than that.
    // (With room on the inside it can simply run a little inside the line instead.)
    const here = baked.ribbons[k.at.ribbon]!;
    const roomInside =
      dir > 0 ? sampleAt(here.hi, here, k.at.s) - k.at.d : k.at.d - sampleAt(here.lo, here, k.at.s);
    const slack = (yawWanted * dir) / limit < DRIFT.arcBase - DRIFT.arcSteer + 0.02 && roomInside < 1.5;
    mem.driftSlackT = slack ? mem.driftSlackT + DT : 0;
    if (lost || zoneOver || mem.driftSlackT > 0.25 || !k.grounded || k.spinT > 0 || swerving) {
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
    !swerving &&
    now >= mem.driftCooldownUntil
  ) {
    const lead = mistake === 'lateDrift' ? -0.35 : AI.driftLead;
    const dir = driftZoneAt(baked, profiles, k, mem, Math.max(0, speed * lead));
    // (driftZoneAt leaves the place it looked at in `point`.)
    const charge = profiles[point.ribbon]!.zoneCharge[sampleIndex(baked.ribbons[point.ribbon]!, point.s)]!;
    const fastEnough = speed > Math.max(DRIFT.minSpeed + 1, top * AI.driftMinSpeedShare);
    // Only with the nose already turning that way, the kart near its line (a drift started out
    // of position ends in the wall) and enough of the corner left to charge a boost.
    if (
      dir !== 0 &&
      fastEnough &&
      steer * dir > 0.05 &&
      Math.abs(mem.offset - mem.lane) < 2 &&
      charge >= DRIFT.tiers[0] * AI.driftWorthLeft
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
  if (plan.waiting) {
    mem.slowT = 0;
    mem.reverseT = 0;
  } else if (recover(world, k, mem, steer, out)) return;
  // Facing the wrong way at a crawl: full lock round, no brake.
  const heading = dot(k.fwd, track.frameAt(k.at.ribbon, k.at.s, frame).t);
  if (heading < 0 && speed < 6) {
    out.brake = 0;
    out.throttle = 0.6;
  }
  useItems(world, k, mem, level, straightAhead, planned.min >= top * 0.85, out);
}
