/**
 * Per-kart working memory of the driving model: things that must survive from tick to tick but are
 * nobody else's business (button edges, cooldowns, the rescue flight). Lives in world.scratch.
 */
import { vec3, type Vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import type { World } from '../world';

export interface KartMemo {
  /** The start (boost or stall) has been decided. */
  started: boolean;
  /** Throttle state on the previous countdown tick; null until the first tick has been seen. */
  prevThrottle: boolean | null;
  prevDrift: boolean;
  /** A press landed inside the start-boost window / inside the too-early zone. */
  startGood: boolean;
  startJumped: boolean;
  /** Drift was pressed and is still held: a drift may begin as soon as the kart steers. */
  driftArmed: boolean;
  wasDrifting: boolean;
  /** Seconds left in which a Drift press counts as a trick. */
  trickT: number;
  wallCd: number;
  /** The wall the kart last touched (+1 right, -1 left) and seconds since then it still counts as touching. */
  wallSide: -1 | 0 | 1;
  wallT: number;
  /** A weaker boost still running underneath the one in boostT/boostMul (see applyBoost). */
  boost2Mul: number;
  boost2T: number;
  bumpCd: number;
  stuckT: number;
  wasGrounded: boolean;
  /** The rescue flight: where it started. */
  carrying: boolean;
  carryFrom: Vec3;
  carryFwd: Vec3;
}

export function kartMemo(world: World, k: KartState): KartMemo {
  const slot = world.scratch[k.id] as { kart?: KartMemo };
  let m = slot.kart;
  if (!m) {
    m = {
      started: false,
      prevThrottle: null,
      prevDrift: false,
      startGood: false,
      startJumped: false,
      driftArmed: false,
      wasDrifting: false,
      trickT: 0,
      wallCd: 0,
      wallSide: 0,
      wallT: 0,
      boost2Mul: 1,
      boost2T: 0,
      bumpCd: 0,
      stuckT: 0,
      wasGrounded: k.grounded,
      carrying: false,
      carryFrom: vec3(),
      carryFwd: vec3(),
    };
    slot.kart = m;
  }
  return m;
}
