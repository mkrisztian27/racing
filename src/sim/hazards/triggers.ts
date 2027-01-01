/** Features that do something to a kart that touches them: boost pads, sweepers and geysers. */
import { geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import { wrapDelta } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { BoostPadRuntime, GeyserRuntime, SweeperRuntime } from '@/core/track';
import { applyBoost, hitKart, launchKart } from '../actions';
import { BOOST, KART } from '../tuning';
import type { World } from '../world';
import type { Local, Site } from './geometry';
import type { HazardMemory } from './memory';
import { HAZARD } from './tuning';

/**
 * A pad is a rectangle in track coordinates, so it bends with the road: a kart on the pad's own
 * ribbon is tested by (s, d). A kart tracked on another ribbon (where a shortcut joins) is tested
 * in the flat plane at the pad's centre instead.
 */
function onPad(world: World, k: KartState, pad: BoostPadRuntime, cur: Local): boolean {
  if (k.at.ribbon !== pad.ribbon) {
    return (
      Math.abs(cur.y) <= pad.length / 2 &&
      Math.abs(cur.x) <= pad.width / 2 &&
      Math.abs(cur.z) <= HAZARD.surfaceReach
    );
  }
  const ribbon = world.track.ribbons[pad.ribbon]!;
  const ds = ribbon.closed ? wrapDelta(k.at.s - pad.s, ribbon.length) : k.at.s - pad.s;
  return (
    Math.abs(ds) <= pad.length / 2 &&
    Math.abs(k.at.d - pad.d) <= pad.width / 2 &&
    Math.abs(k.at.h) <= HAZARD.surfaceReach
  );
}

/** Boosts a grounded kart once each time it drives onto the pad. */
export function touchPad(
  world: World,
  k: KartState,
  site: Site<BoostPadRuntime>,
  cur: Local,
  mem: HazardMemory,
): void {
  if (!onPad(world, k, site.feature, cur)) {
    mem.onPad[site.index] = false;
    return;
  }
  if (!k.grounded || mem.onPad[site.index]) return;
  mem.onPad[site.index] = true;
  applyBoost(world, k, 'pad', BOOST.pad, BOOST.padTime);
}

/** Spins out a kart that touches the sweeper (origin on the centre line; the sweeper slides along x). */
export function touchSweeper(world: World, k: KartState, site: Site<SweeperRuntime>, cur: Local): void {
  const f = site.feature;
  if (k.warpT > 0 || !sweeperActive(f, world.time)) return;
  if (cur.z > f.radius * 2 + HAZARD.sweeperClearance || cur.z < -HAZARD.surfaceReach) return;
  const dx = cur.x - sweeperD(f, world.time);
  const reach = f.radius + KART.radius;
  if (dx * dx + cur.y * cur.y >= reach * reach) return;
  hitKart(world, k, 'hazard', -1);
}

/** Throws a grounded kart standing on an erupting vent, once per eruption (origin at the vent). */
export function touchGeyser(
  world: World,
  k: KartState,
  site: Site<GeyserRuntime>,
  cur: Local,
  mem: HazardMemory,
): void {
  const f = site.feature;
  if (!k.grounded || geyserPhase(f, world.time) !== 2) return;
  if (Math.abs(cur.z) > HAZARD.surfaceReach || cur.x * cur.x + cur.y * cur.y > f.radius * f.radius) return;
  // The eruption is the last part of a cycle, so the cycle number is the same all through it.
  const eruption = Math.floor(world.time / f.period + f.phase);
  if (mem.thrownBy[site.index] === eruption) return;
  mem.thrownBy[site.index] = eruption;
  launchKart(world, k, f.power);
  world.emit({ type: 'geyser', feature: f.id, kart: k.id });
}
