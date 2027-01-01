/**
 * Helpers for the hazard tests: they put a kart somewhere on a track and move it in a straight
 * line, so the tests do not depend on the driving physics. Not used by the game.
 */
import { addScaled, copy, scale } from '@/core/math';
import type { KartSetup, KartState, RaceSetup, SimEvent } from '@/core/sim';
import { makeFrame, type TrackRuntime } from '@/core/track';
import { PILOT_IDS } from '@/core/types';
import { stepHazards } from '../hazards';
import { DT } from '../tuning';
import { createWorld, type World } from '../world';

const frame = makeFrame();

/** A world with `karts` computer drivers, race time 0. */
export function hazardWorld(track: TrackRuntime, karts = 2): World {
  const list: KartSetup[] = [];
  for (let i = 0; i < karts; i++) {
    list.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i % PILOT_IDS.length]!,
      human: false,
      entrant: `cpu:${i}`,
      upgrades: [],
    });
  }
  const setup: RaceSetup = {
    raceId: 1,
    trackId: track.def.id,
    laps: 1,
    speed: 'race',
    cpu: 'normal',
    seed: 3,
    karts: list,
  };
  const world = createWorld(setup, track);
  world.time = 0;
  return world;
}

export interface Placement {
  /** Speed along the road, m/s; negative drives against the racing direction. */
  speed?: number;
  /** Speed to the right, m/s. */
  lateral?: number;
  /** Height above the road; a kart above 0 is airborne. */
  h?: number;
  ribbon?: number;
}

/** Writes a kart's state so that it is at (s, d) on the track, facing along the road. */
export function placeKart(world: World, k: KartState, s: number, d: number, opts: Placement = {}): void {
  const ribbon = opts.ribbon ?? 0;
  const h = opts.h ?? 0;
  const speed = opts.speed ?? 0;
  const f = world.track.frameAt(ribbon, s, frame);
  world.track.toWorld(ribbon, s, d, h, k.pos);
  world.track.locate(ribbon, s, k.pos, k.at);
  copy(k.fwd, f.t);
  copy(k.up, f.n);
  scale(k.vel, f.t, speed);
  addScaled(k.vel, k.vel, f.r, opts.lateral ?? 0);
  k.speed = speed;
  k.grounded = h <= 0;
}

/**
 * Moves a kart along its velocity for `ticks` ticks, running the hazards and the race clock each
 * tick. Returns the events; `each` is called after every tick.
 */
export function coast(world: World, k: KartState, ticks: number, each?: () => void): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    addScaled(k.pos, k.pos, k.vel, DT);
    world.track.locate(k.at.ribbon, k.at.s, k.pos, k.at);
    stepHazards(world, DT);
    world.time += DT;
    events.push(...world.drainEvents());
    each?.();
  }
  return events;
}
