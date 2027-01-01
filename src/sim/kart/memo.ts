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
  /** Where the kart was when the stuck clock last started. */
  stuckFrom: Vec3;
  /** Race time and lap distance of its last rescue for being stuck (a second one close by moves it on). */
  stuckAt: number;
  stuckS: number;
  /** Seconds with the pedal down since the kart last reached new ground, and the furthest it has been. */
  lostT: number;
  lostBest: number;
  /** Seconds the nose has pointed back up the track without a break. */
  backT: number;
  /** The furthest the kart had been when it last fell off the road (a second fall with no new ground is carried over). */
  fallBest: number;
  /** Where the drone set it down after that fall (ribbon −1: nowhere yet). */
  fallSafeRibbon: number;
  fallSafeS: number;
  /** Seconds left in which speed above the kart's own cap, picked up from a bump, bleeds off fast. */
  shoveT: number;
  /** The speed the kart had before that bump: what it may keep (and lose at the ordinary rate). */
  shoveKeep: number;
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
      stuckFrom: vec3(),
      stuckAt: -Infinity,
      stuckS: 0,
      lostT: 0,
      backT: 0,
      lostBest: -Infinity,
      fallBest: -Infinity,
      fallSafeRibbon: -1,
      fallSafeS: 0,
      shoveT: 0,
      shoveKeep: 0,
      wasGrounded: k.grounded,
      carrying: false,
      carryFrom: vec3(),
      carryFwd: vec3(),
    };
    slot.kart = m;
  }
  return m;
}
