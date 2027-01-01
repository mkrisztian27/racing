/** What one computer driver remembers between ticks. Lives in world.scratch[kart].ai. */
import type { KartState } from '@/core/sim';
import type { Rng } from '@/core/rng';
import type { ItemId } from '@/core/types';
import { AI } from '../tuning-ai';
import { ownPace, raceLevel } from './level';
import type { World } from '../world';

export type Mistake = 'none' | 'lateBrake' | 'wide' | 'lift' | 'lateDrift';

export interface AiMemory {
  /** This driver's own random stream, forked from world.rng so drivers do not disturb each other. */
  rng: Rng;
  /** Race time at which the driver first presses the accelerator. */
  launchAt: number;

  /** This driver's own pace within its field: a factor on the level's speed and corner shares. */
  pace: number;
  /** The speed the driver was aiming for last tick with nothing in its way, m/s. */
  ownSpeed: number;
  /** This driver's own preferred shift from the racing line, metres. */
  lane: number;
  /** Sideways shift from the racing line the driver is currently holding, metres. */
  offset: number;
  /** Side picked to pass the current obstacle (-1 left, +1 right, 0 none) and until when it sticks. */
  avoidSide: -1 | 0 | 1;
  avoidUntil: number;

  /** Gate group the driver is timing (index in gateGroups(), -1 none) and the half it has picked. */
  gateGroup: number;
  gateSide: -1 | 0 | 1;
  /** While race time is below this the driver is on its run at those doors and does not re-plan. */
  gateGoUntil: number;

  /**
   * Per track feature: the side picked to pass a sweeper that is in view (0 none yet, -1 left,
   * +1 right; ±2 once it is final because the sweeper is too close to change).
   */
  sweeperSide: Int8Array;
  /**
   * Correction to the steering aim while a hazard is being avoided, metres: the difference
   * between the racing line at the hazard and the line at the point the driver steers for.
   */
  aimBias: number;

  /** Shortcut the driver means to take at the next junction (ribbon index), 0 = stay on the main road. */
  branch: number;
  /** Shortcut the choice above was made for, so it is made once per approach. */
  decidedFor: number;
  /** Shortcut whose rough ground the held Turbo is being kept for (ribbon index), 0 = none. */
  turboFor: number;

  /** Drift button state and bookkeeping. */
  driftHeld: boolean;
  driftDir: -1 | 0 | 1;
  driftSince: number;
  driftCooldownUntil: number;
  /** Seconds the corner has needed less turning than a drift can give. */
  driftSlackT: number;

  mistake: Mistake;
  mistakeUntil: number;
  nextMistakeAt: number;
  /** Direction of a 'wide' mistake. */
  mistakeSide: -1 | 1;

  /** Item the timers below refer to, and when it was picked up. */
  itemSeen: ItemId;
  itemCountSeen: number;
  itemSince: number;
  /** Seconds until the driver reacts to a good moment; < 0 = not reacting. */
  itemReactT: number;
  /** Ticks left of holding the item button, then a pause so the next press is a new edge. */
  itemPressTicks: number;
  itemPauseUntil: number;

  /** Seconds spent barely moving; seconds left of reversing; attempts made in a row. */
  slowT: number;
  reverseT: number;
  reverseSteer: number;
  stuckCount: number;
}

export function aiMemory(world: World, k: KartState): AiMemory {
  const slot = world.scratch[k.id] as { ai?: AiMemory };
  let mem = slot.ai;
  if (!mem) {
    const rng = world.rng.fork();
    const level = raceLevel(world);
    mem = {
      rng,
      // Sharp drivers press inside the start-boost window before GO; slow ones react after it.
      launchAt:
        rng.range(-0.28, -0.05) + level.reaction * rng.range(0, 1.7) * (level.reaction > 0.15 ? 1 : 0),
      pace: ownPace(level, k.id),
      ownSpeed: 0,
      lane: rng.range(-AI.laneSpread, AI.laneSpread),
      offset: 0,
      avoidSide: 0,
      avoidUntil: 0,
      gateGroup: -1,
      gateSide: 0,
      gateGoUntil: 0,
      sweeperSide: new Int8Array(world.track.features.length),
      aimBias: 0,
      branch: 0,
      decidedFor: 0,
      turboFor: 0,
      driftHeld: false,
      driftDir: 0,
      driftSince: 0,
      driftCooldownUntil: 0,
      driftSlackT: 0,
      mistake: 'none',
      mistakeUntil: 0,
      nextMistakeAt: 0,
      mistakeSide: 1,
      itemSeen: 0,
      itemCountSeen: 0,
      itemSince: 0,
      itemReactT: -1,
      itemPressTicks: 0,
      itemPauseUntil: 0,
      slowT: 0,
      reverseT: 0,
      reverseSteer: 0,
      stuckCount: 0,
    };
    slot.ai = mem;
  }
  return mem;
}
