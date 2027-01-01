/**
 * Things that can happen to a kart, shared by the sim modules so they agree on the rules:
 * kart.ts (driving), items.ts and hazards.ts all go through these instead of poking timers.
 *
 * Who counts timers down: kart.ts owns boostT, spinT, invulnT, stallT, warpT, respawnT, hopT and
 * slipT; items.ts owns rouletteT, shieldT, item and itemCount.
 */
import type { KartState, SimEvent } from '@/core/sim';
import type { HitKind } from '@/core/types';
import { HIT } from './tuning-items';
import { KART } from './tuning';
import type { World } from './world';

export type BoostKind = Extract<SimEvent, { type: 'boost' }>['kind'];

/**
 * Gives a kart a boost: top speed × `mul` for `seconds` (scaled by the kart's boostDuration).
 * A stronger or longer boost replaces a weaker one; it never shortens what is already running.
 */
export function applyBoost(world: World, k: KartState, kind: BoostKind, mul: number, seconds: number, tier = 0): void {
  const time = seconds * k.mods.boostDuration;
  if (mul >= k.boostMul || k.boostT <= 0) k.boostMul = mul;
  if (time > k.boostT) k.boostT = time;
  world.emit({ type: 'boost', kart: k.id, kind, tier });
}

/**
 * Something hit a kart. Only the device that owns the kart decides (victim-side authority):
 * for karts owned elsewhere this does nothing and returns false.
 * Returns true if the kart was spun out; false if it was protected (shield, invulnerable, warping).
 */
export function hitKart(world: World, k: KartState, by: HitKind, attacker: number, entity = 0): boolean {
  if (!world.owns(k)) return false;
  if (k.invulnT > 0 || k.warpT > 0 || k.respawnT > 0) return false;
  if (k.shieldT > 0) {
    k.shieldT = 0;
    k.invulnT = Math.max(k.invulnT, 0.6);
    world.emit({ type: 'shieldPop', kart: k.id });
    world.emitNet({ e: 'shieldPop', kart: k.id });
    return false;
  }
  const spin = (by === 'hazard' ? HIT.hazardSpinTime : HIT.spinTime) * k.mods.spinDuration;
  k.spinT = spin;
  k.invulnT = spin + HIT.invulnTime;
  k.driftDir = 0;
  k.driftCharge = 0;
  k.driftTier = 0;
  k.boostT = 0;
  k.boostMul = 1;
  world.emit({ type: 'hit', kart: k.id, by, attacker });
  world.emitNet({ e: 'hit', kart: k.id, by, attacker, entity });
  return true;
}

/** Throws a grounded kart into the air along its up vector (geysers, bounce pads). */
export function launchKart(_world: World, k: KartState, upSpeed: number): void {
  k.vel.x += k.up.x * upSpeed;
  k.vel.y += k.up.y * upSpeed;
  k.vel.z += k.up.z * upSpeed;
  k.grounded = false;
}

/** Starts carrying a kart back to its last safe place (after a fall, or when hopelessly stuck). */
export function rescueKart(world: World, k: KartState): void {
  if (k.respawnT > 0) return;
  k.respawnT = KART.respawnTime;
  k.spinT = 0;
  k.boostT = 0;
  k.boostMul = 1;
  k.driftDir = 0;
  k.driftCharge = 0;
  k.driftTier = 0;
  world.emit({ type: 'fall', kart: k.id });
}
