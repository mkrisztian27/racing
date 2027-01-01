/**
 * Stand-in human drivers for the computer-driver tests: plain pure-pursuit drivers (helpers/bot)
 * that look where they are going, at two levels of skill. They take no shortcut, never drift and
 * use no item, so what they measure is how hard a level is for clean driving alone.
 */
import { gateBlockedSide, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import type { KartState } from '@/core/sim';
import type { StandIn } from '@/sim/ai/testkit';
import { KART } from '@/sim/tuning';
import type { World } from '@/sim/world';
import { botInput } from './bot';

/**
 * Where across the road a person who looks where they are going would be: the pure-pursuit
 * helper follows the centre line, which runs straight into gates, drones and rock pillars.
 */
export function sensibleLane(world: World, k: KartState, lane: number): number {
  const track = world.track;
  if (k.at.ribbon !== 0) return lane;
  const v = Math.max(k.speed, 10);
  let nearest = 50;
  let out = lane;
  for (const f of track.features) {
    if (f.type === 'boostPad' || f.ribbon !== 0) continue;
    let ahead = f.s - k.at.s;
    if (ahead < -track.length / 2) ahead += track.length;
    if (ahead < -3 || ahead > nearest) continue;
    const at = world.time + Math.max(0, ahead) / v;
    const half = track.main.halfWidth[Math.round(f.s / track.main.step) % track.main.n]!;
    const edge = half - KART.radius - 1;
    if (f.type === 'gate') {
      out = gateBlockedSide(f, at) < 0 ? 3.5 : -3.5;
    } else if (f.type === 'sweeper') {
      if (!sweeperActive(f, at)) continue;
      out = sweeperD(f, at) > 0 ? -edge : edge;
    } else if (f.type === 'pillar' || f.type === 'geyser') {
      if (f.type === 'geyser' && geyserPhase(f, at) === 0) continue;
      const keep = f.radius + KART.radius + 1;
      if (Math.abs(f.d - lane) > keep) continue;
      out = f.d > 0 ? f.d - keep : f.d + keep;
    }
    nearest = ahead;
  }
  return Math.max(-20, Math.min(20, out));
}

/** A competent person: clean lines at full corner speed, no drifting, no items. */
export const competent: StandIn = (world, id, out) => {
  botInput(world, id, out, { lane: sensibleLane(world, world.karts[id]!, 0) });
};

/** A novice: well under the limit in corners, wandering across the road, no drifting, no items. */
export const novice: StandIn = (world, id, out) => {
  const wobble = 2.2 * Math.sin(world.time * 0.9 + id);
  botInput(world, id, out, { cornerSpeed: 0.72, lane: sensibleLane(world, world.karts[id]!, wobble) });
};
