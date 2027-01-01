import { describe, expect, it } from 'vitest';
import { neutralInput } from '@/core/input';
import { gateBlockedSide, geyserPhase, sweeperActive, sweeperD } from '@/core/hazards';
import type { KartState } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { CpuLevel } from '@/core/types';
import { rubberBand } from '@/sim/ai/awareness';
import { runRace, type StandIn } from '@/sim/ai/testkit';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, KART } from '@/sim/tuning';
import { CPU_RUBBER_BAND } from '@/sim/tuning-ai';
import type { World } from '@/sim/world';
import { TRACK_DEFS } from '@/tracks';
import { botInput } from './helpers/bot';

/**
 * Where across the road a person who looks where they are going would be: the pure-pursuit
 * helper follows the centre line, which runs straight into gates, drones and rock pillars.
 */
function sensibleLane(world: World, k: KartState, lane: number): number {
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

const tracks = Object.values(TRACK_DEFS).map((def) => buildTrack(def));

function places(who: StandIn, cpu: CpuLevel, on: TrackRuntime[], seeds: number[]): number[] {
  const out: number[] = [];
  for (const track of on) {
    for (const seed of seeds) {
      const slot = (seed * 3) % 8;
      const r = runRace(track, { cpu, seed, humans: { [slot]: who }, untilHumansFinish: true, timeLimit: 200 });
      out.push(r.order.indexOf(slot) + 1);
    }
  }
  return out;
}

const count = (list: number[], ok: (place: number) => boolean): number => list.filter(ok).length;

/**
 * Finishing places of one stand-in against seven drivers, measured over six seeds a track
 * (megacity / Halo Station / Glowmoss Canyon):
 *
 *   Easy    competent  1st in 6/6, 6/6, 4/4      novice  top half 6/6, 1/6, 0/4
 *   Normal  competent  podium 4/6, 6/6, 2/4 (wins 4, 2, 0)
 *   Hard    competent  mean place 4.3, 7.0, 7.8
 *
 * The novice stand-in loses most of its time to the hazards of the two later tracks, which it
 * reads poorly, so its check is on megacity only.
 */
describe('how hard each level is for a person (stand-in drivers, rubber band on)', () => {
  const seeds = [1, 2];

  it('Easy: a competent driver wins, a novice is in the hunt', () => {
    const good = places(competent, 'easy', tracks, seeds);
    expect(count(good, (p) => p === 1)).toBeGreaterThanOrEqual(good.length - 1);
    const fresh = places(novice, 'easy', [tracks[0]!], [1, 2, 3]);
    expect(count(fresh, (p) => p <= 4)).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('Normal: a competent driver is near the front but does not walk it', () => {
    const good = places(competent, 'normal', tracks, seeds);
    expect(count(good, (p) => p <= 4)).toBeGreaterThanOrEqual(good.length / 2);
    expect(count(good, (p) => p === 1)).toBeLessThan(good.length);
  }, 120_000);

  it('Hard: clean driving alone does not win', () => {
    const good = places(competent, 'hard', tracks, seeds);
    expect(count(good, (p) => p === 1)).toBeLessThanOrEqual(good.length / 2);
    expect(good.reduce((a, b) => a + b, 0) / good.length).toBeGreaterThan(3);
  }, 120_000);
});

describe('rubber band', () => {
  it('helps a driver far behind the player, but never past the top speed of its kart', () => {
    for (const track of tracks) {
      // The driver is held on the grid for 12 s, so it chases from far enough back for the
      // whole band; on its own there is no bump or tow to push it past its top speed.
      let band = 0;
      const r = runRace(track, {
        cpu: 'hard',
        seed: 4,
        karts: 2,
        laps: 2,
        humans: { 0: competent },
        untilHumansFinish: true,
        each: (world) => {
          const k = world.karts[1]!;
          if (world.time < COUNTDOWN + 12) {
            world.setControl(1, 'local');
            world.setInput(1, neutralInput());
          } else if (k.control !== 'ai') {
            world.setControl(1, 'ai');
          }
          band = Math.max(band, rubberBand(world, k));
        },
      });
      expect(band).toBeCloseTo(CPU_RUBBER_BAND, 5);
      expect(r.topSpeedShare).toBeGreaterThan(0.9);
      expect(r.topSpeedShare).toBeLessThanOrEqual(1.005);
    }
  }, 60_000);
});
