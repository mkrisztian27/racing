/**
 * Shortcuts: whether a branch road pays for this kart on this approach (design §6.3).
 *
 * What a branch saves is worked out once from the speed profiles: the time along it against the
 * time along the stretch of main road it skips, with and without a boost over its rough ground.
 * A driver then takes it when the saving is real for the kart as it is now (a Turbo in hand for
 * the rough part, doors that will be open when it gets there) and its level allows.
 */
import type { KartState } from '@/core/sim';
import { SURF_ROUGH, type TrackRuntime } from '@/core/track';
import { Item } from '@/core/types';
import { KART, TOP_SPEED } from '../tuning';
import { AI, type CpuProfile } from '../tuning-ai';
import type { World } from '../world';
import { gateGroups, planGate, type GatePlan } from './gates';
import { bakedTrack, forwardDistance, signedDistance, type BakedTrack } from './line';
import type { AiMemory } from './memory';
import { speedProfiles } from './profile';

export interface Shortcut {
  ribbon: number;
  /** Seconds saved over the main road at full pace, without and with a boost across the rough part. */
  gain: number;
  gainBoosted: number;
  /** The rough stretch, metres along the branch (roughFrom < 0: none). */
  roughFrom: number;
  roughTo: number;
  /** Its doors: index into gateGroups(), or -1. */
  gates: number;
}

const cache = new WeakMap<BakedTrack, Map<number, Shortcut[]>>();

function build(track: TrackRuntime, baked: BakedTrack, vmax: number): Shortcut[] {
  const profiles = speedProfiles(track, vmax);
  const main = baked.ribbons[0]!;
  const groups = gateGroups(track);
  const out: Shortcut[] = [];
  for (let r = 1; r < baked.ribbons.length; r++) {
    const b = baked.ribbons[r]!;
    const surface = track.ribbons[r]!.surface;
    let onMain = 0;
    const first = Math.round(b.entryS / main.step);
    const count = Math.round(forwardDistance(b.entryS, b.exitS, main.length) / main.step);
    for (let i = 0; i < count; i++)
      onMain += main.step / Math.min(vmax, profiles[0]!.grip[(first + i) % main.n]!);
    let smooth = 0;
    let rough = 0;
    let roughFrom = -1;
    let roughTo = -1;
    for (let i = 0; i < b.n - 1; i++) {
      const v = Math.min(vmax, profiles[r]!.grip[i]!);
      smooth += b.step / v;
      if (surface[i]! & SURF_ROUGH) {
        if (roughFrom < 0) roughFrom = i * b.step;
        roughTo = (i + 1) * b.step;
        // A kart does not drop to the rough-ground speed at once: it bleeds down toward it.
        rough += b.step / Math.min(v, vmax * (KART.offroadSpeed + AI.roughCarry)) - b.step / v;
      }
    }
    if (roughFrom >= 0) rough += AI.roughRecover;
    out.push({
      ribbon: r,
      gain: onMain - smooth - rough,
      gainBoosted: onMain - smooth,
      roughFrom,
      roughTo,
      gates: groups.findIndex((g) => g.ribbon === r),
    });
  }
  return out;
}

/** The shortcuts of a track for karts of the given top speed; index = ribbon − 1. */
export function shortcuts(track: TrackRuntime, vmax: number): readonly Shortcut[] {
  const baked = bakedTrack(track);
  let byClass = cache.get(baked);
  if (!byClass) cache.set(baked, (byClass = new Map()));
  const key = Math.round(vmax * 100);
  let list = byClass.get(key);
  if (!list) byClass.set(key, (list = build(track, baked, vmax)));
  return list;
}

const gatePlan: GatePlan = { time: 0, side: 0, delay: 0, eta: 0 };

/**
 * The pace a kart keeps on its way to doors that stand on a shortcut, `dist` metres ahead: its
 * cruising speed, less what the rough ground before the doors costs a kart without a boost.
 * (Timed at cruising speed all the way, drivers reached the Halo Station tube door a second late,
 * after it had shut, and stood there.)
 */
export function paceToDoors(
  world: World,
  k: KartState,
  mem: AiMemory,
  ribbon: number,
  doorS: number,
  dist: number,
  cruise: number,
): number {
  if (ribbon === 0) return cruise;
  const vmax = TOP_SPEED[world.setup.speed];
  const sc = shortcuts(world.track, vmax)[ribbon - 1];
  if (!sc || sc.roughFrom < 0 || dist <= 0) return cruise;
  const from = k.at.ribbon === ribbon ? k.at.s : doorS - dist;
  let rough = Math.min(doorS, sc.roughTo) - Math.max(from, sc.roughFrom);
  if (rough <= 0) return cruise;
  // A Turbo kept for this ground, or a boost already running, carries the kart over part of it.
  if (mem.turboFor === ribbon) return cruise;
  if (k.boostT > 0) rough -= Math.max(0, k.boostT * cruise - Math.max(0, sc.roughFrom - from));
  if (rough <= 0) return cruise;
  const slow = Math.min(cruise, vmax * (KART.offroadSpeed + AI.roughCarry));
  return dist / ((dist - rough) / cruise + rough / slow);
}

function holdsTurbo(k: KartState): boolean {
  return (k.item === Item.Turbo || k.item === Item.TripleTurbo) && k.rouletteT <= 0;
}

function crowded(world: World, k: KartState, branch: number): boolean {
  const L = world.track.length;
  for (const o of world.karts) {
    if (o === k || o.respawnT > 0) continue;
    // Somebody already in there may be waiting at the doors.
    if (o.at.ribbon === branch) return true;
    if (o.at.ribbon !== k.at.ribbon) continue;
    const gap = signedDistance(k.at.s, o.at.s, L);
    if (gap > -AI.shortcutClearBehind && gap < AI.shortcutClearAhead) return true;
  }
  return false;
}

/**
 * Sets mem.branch: the shortcut to take at the junction coming up, or 0. The choice is made once
 * per approach, a few seconds before the junction, and then kept.
 */
export function chooseShortcut(world: World, k: KartState, mem: AiMemory, level: CpuProfile): void {
  const baked = bakedTrack(world.track);
  if (baked.ribbons.length < 2) return;
  if (k.at.ribbon !== 0) {
    mem.branch = 0;
    return;
  }
  const vmax = TOP_SPEED[world.setup.speed];
  const top = vmax * k.mods.topSpeed;
  const L = baked.ribbons[0]!.length;
  const list = shortcuts(world.track, vmax);
  for (const sc of list) {
    const r = sc.ribbon;
    const b = baked.ribbons[r]!;
    const toEntry = signedDistance(k.at.s, b.entryS, L);
    if (mem.decidedFor === r) {
      // Past the junction, or carried somewhere else: the next approach is a new choice.
      if (toEntry < -60 || toEntry > AI.shortcutDecideAt + 40) {
        mem.decidedFor = 0;
        mem.turboFor = 0;
        if (mem.branch === r) mem.branch = 0;
      }
      continue;
    }
    if (toEntry < AI.shortcutDecideNear || toEntry > AI.shortcutDecideAt) continue;
    mem.decidedFor = r;
    mem.branch = 0;
    mem.turboFor = 0;
    if (level.shortcut <= 0 || k.finished) continue;
    const speed = Math.max(k.speed, 6);
    let gain = sc.gain;
    let withTurbo = false;
    if (sc.roughFrom >= 0) {
      // A boost already running that lasts across the rough part, or a Turbo to fire there.
      if (k.boostT > (toEntry + sc.roughTo) / Math.max(speed, top)) gain = sc.gainBoosted;
      else if (holdsTurbo(k)) {
        gain = sc.gainBoosted;
        withTurbo = true;
      }
    }
    if (sc.gates >= 0) {
      // Doors want exact timing, and a pack gets in its own way: only with clear road around.
      if (crowded(world, k, r)) continue;
      const g = gateGroups(world.track)[sc.gates]!;
      const slack = AI.gateSlack + 0.5 * level.reaction + AI.shortcutGateSlack;
      const cruise = top * Math.min(1, level.speed);
      if (withTurbo) mem.turboFor = r;
      const pace = paceToDoors(world, k, mem, r, g.s, toEntry + g.s, cruise);
      mem.turboFor = 0;
      planGate(g, toEntry + g.s, 0, Math.min(speed, pace), pace, world.time, slack, gatePlan);
      // Never to queue at a shut door: only when the kart will be let through as it arrives.
      if (gatePlan.side === 0 || gatePlan.delay > AI.shortcutMaxWait) continue;
      gain -= gatePlan.delay;
    }
    if (gain < AI.shortcutMinGain) continue;
    if (!mem.rng.chance(level.shortcut)) continue;
    mem.branch = r;
    if (withTurbo) mem.turboFor = r;
  }
}

/**
 * For a driver keeping a Turbo for a shortcut's rough ground: -1 = keep holding it, 1 = this is
 * the place, 0 = no such plan (use it as usual).
 */
export function turboPlan(world: World, k: KartState, mem: AiMemory): -1 | 0 | 1 {
  if (mem.turboFor === 0) return 0;
  const sc = shortcuts(world.track, TOP_SPEED[world.setup.speed])[mem.turboFor - 1];
  if (!sc || (k.at.ribbon === 0 && mem.branch !== sc.ribbon)) {
    mem.turboFor = 0;
    return 0;
  }
  if (k.at.ribbon !== sc.ribbon) return -1;
  if (k.at.s >= sc.roughTo - 4) {
    mem.turboFor = 0;
    return 0;
  }
  // The boost takes a moment to bite: fire a little before the rough ground starts.
  return k.at.s >= sc.roughFrom - Math.max(k.speed, 6) * 0.25 ? 1 : -1;
}
