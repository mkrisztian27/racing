/** What the menu backdrop is told about a racer, and a kart that stands still for its model to idle on. */
import { neutralInput } from '@/core/input';
import type { KartState } from '@/core/sim';
import type { PilotId } from '@/core/types';

export interface MenuEntry {
  pilot: PilotId;
  seat: number;
  name: string;
}

/** A kart standing still, for animating a model outside a race. */
export function idleKart(entry: MenuEntry, id: number, x: number, z: number): KartState {
  const v = (a: number, b: number, c: number) => ({ x: a, y: b, z: c });
  const at = { ribbon: 0, s: 0, d: 0, h: 0 };
  return {
    id,
    setup: { id, seat: entry.seat, name: entry.name, pilot: entry.pilot, human: true, entrant: `menu:${id}`, upgrades: [] },
    mods: { topSpeed: 1, accel: 1, turn: 1, weight: 1, driftCharge: 1, boostDuration: 1, spinDuration: 1, slipCharge: 1, offroadPenalty: 1, boxRadius: 1, itemRankShift: 0, startBoost: false, startShield: false, recycle: 0 },
    control: 'remote',
    pos: v(x, 0, z),
    vel: v(0, 0, 0),
    fwd: v(0, 0, -1),
    up: v(0, 1, 0),
    prevPos: v(x, 0, z),
    prevFwd: v(0, 0, -1),
    prevUp: v(0, 1, 0),
    at,
    grounded: true,
    airTime: 0,
    speed: 0,
    steer: 0,
    yawRate: 0,
    offroad: false,
    driftDir: 0,
    driftCharge: 0,
    driftTier: 0,
    hopT: 0,
    boostT: 0,
    boostMul: 1,
    spinT: 0,
    invulnT: 0,
    shieldT: 0,
    stallT: 0,
    warpT: 0,
    respawnT: 0,
    slipT: 0,
    trickArmed: false,
    item: 0,
    itemCount: 0,
    rouletteT: 0,
    progress: 0,
    maxProgress: 0,
    lap: 1,
    lapStartTime: 0,
    lastLapTime: 0,
    bestLapTime: 0,
    finished: false,
    finishTime: 0,
    rank: id + 1,
    wrongWay: false,
    lastSafe: { ...at },
    input: neutralInput(),
  };
}
