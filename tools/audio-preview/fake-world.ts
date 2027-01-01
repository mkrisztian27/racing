/** A stand-in world for the preview page: the local kart, one rival to its right, and a seeker. */
import { neutralInput } from '@/core/input';
import { vec3, type Vec3 } from '@/core/math';
import type { EntityState, IWorld, KartState } from '@/core/sim';
import type { TrackPos } from '@/core/track';

function kart(id: number, pos: Vec3): KartState {
  const at = { ribbon: 0, s: 0, d: 0, h: 0 } as unknown as TrackPos;
  return {
    id,
    setup: { id, seat: id, name: `Kart ${id}`, pilot: 'pix', human: id === 0, entrant: `p${id}`, upgrades: [] },
    mods: {
      topSpeed: 1, accel: 1, turn: 1, weight: 1, driftCharge: 1, boostDuration: 1, spinDuration: 1, slipCharge: 1,
      offroadPenalty: 1, boxRadius: 1, itemRankShift: 0, startBoost: false, startShield: false, recycle: 0,
    },
    control: id === 0 ? 'local' : 'ai',
    pos, vel: vec3(), fwd: vec3(0, 0, -1), up: vec3(0, 1, 0),
    prevPos: vec3(), prevFwd: vec3(0, 0, -1), prevUp: vec3(0, 1, 0),
    at, grounded: true, airTime: 0, speed: 0, steer: 0, yawRate: 0, offroad: false,
    driftDir: 0, driftCharge: 0, driftTier: 0, hopT: 0,
    boostT: 0, boostMul: 1, spinT: 0, invulnT: 0, shieldT: 0, stallT: 0, warpT: 0, respawnT: 0, slipT: 0, trickArmed: false,
    item: 0, itemCount: 0, rouletteT: 0,
    progress: 0, maxProgress: 0, lap: 1, lapStartTime: 0, lastLapTime: 0, bestLapTime: 0,
    finished: false, finishTime: 0, rank: id + 1, wrongWay: false, lastSafe: at,
    input: neutralInput(),
  };
}

export interface FakeWorld {
  world: IWorld;
  me: KartState;
  rival: KartState;
  entities: EntityState[];
  setPhase(phase: IWorld['phase'], time: number): void;
}

export function makeFakeWorld(): FakeWorld {
  const me = kart(0, vec3(0, 0, 0));
  // 10 m to the right of a kart that faces -z with +y up.
  const rival = kart(1, vec3(10, 0, -2));
  const entities: EntityState[] = [];
  const state = { phase: 'racing' as IWorld['phase'], time: 20 };
  const world = {
    karts: [me, rival],
    entities,
    setup: { raceId: 1, trackId: 'megacity', laps: 3, speed: 'race', cpu: 'normal', seed: 1, karts: [me.setup, rival.setup] },
    get time() {
      return state.time;
    },
    get phase() {
      return state.phase;
    },
  } as unknown as IWorld;
  return {
    world,
    me,
    rival,
    entities,
    setPhase(phase, time) {
      state.phase = phase;
      state.time = time;
    },
  };
}

export function seekerChasing(target: number, pos: Vec3): EntityState {
  return {
    id: 4097, kind: 'seeker', owner: 1, at: { ribbon: 0, s: 0, d: 0, h: 0 } as unknown as TrackPos,
    vs: 0, vd: 0, age: 0, ttl: 10, bounces: 0, target, phase: 0, radius: 1, pos, prevPos: pos,
  };
}
