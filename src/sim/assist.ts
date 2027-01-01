/**
 * Steering help (the "Steering help" setting): keeps the kart of a player who steers late or too
 * much on the road. In the middle of the road the player alone is in charge. As the kart heads
 * for an edge the help blends in the steering that follows the road a little way inside that
 * edge, and a kart pointing across or back up the track is turned the racing way.
 *
 * Pure: reads the world, changes nothing but `input.steer`. The caller applies it to the player's
 * own input each tick before World.setInput(), only when the setting is on.
 */
import type { InputState } from '@/core/input';
import { clamp, cross, dot, sub, vec3 } from '@/core/math';
import type { IWorld } from '@/core/sim';
import { EDGE_JUNCTION, EDGE_OPEN, makeFrame } from '@/core/track';
import { KART } from './tuning';

export const ASSIST = {
  /** How far ahead the kart's sideways drift is projected, seconds. */
  look: 0.6,
  /** The help keeps the kart this far inside a wall, and this far inside an open edge. */
  wallRoom: KART.radius + 0.6,
  edgeRoom: 3,
  /** Metres over which the help fades in as the projected position nears that line. */
  band: 3,
  /** The most the help ever takes over (1 = the player's steering is ignored). */
  strength: 0.85,
  /** A nose pointing less down the track than this (cosine) is turned the racing way. */
  facing: 0.2,
} as const;

const frame = makeFrame();
const aim = vec3();
const to = vec3();
const right = vec3();

/** Applies the steering help to `input` for kart `kartId`. Returns `input`. */
export function steerHelp(world: IWorld, kartId: number, input: InputState): InputState {
  const k = world.karts[kartId];
  if (!k || !k.grounded || k.respawnT > 0 || k.warpT > 0 || k.spinT > 0 || world.phase === 'countdown') return input;
  const track = world.track;
  const rb = track.ribbons[k.at.ribbon];
  if (!rb || !Number.isFinite(k.at.s + k.at.d + input.steer)) return input;
  const v = Math.max(6, Math.abs(k.speed));
  const ahead = 6 + 0.35 * v;
  // Near the end of a shortcut the road ahead is the main road: leave the player to it.
  if (!rb.closed && k.at.s + ahead > rb.length) return input;

  const f = track.frameAt(k.at.ribbon, k.at.s, frame);
  const facing = dot(k.fwd, f.t);
  const drift = dot(k.fwd, f.r) * Math.sign(k.speed || 1);
  const dSoon = k.at.d + drift * v * ASSIST.look;
  const edge = dSoon > 0 ? f.edgeR : f.edgeL;
  // Where another road joins, going over the edge is how a shortcut is taken.
  if (edge === EDGE_JUNCTION && facing >= ASSIST.facing) return input;
  const room = edge === EDGE_OPEN ? ASSIST.edgeRoom : ASSIST.wallRoom;
  const line = Math.max(0.5, f.halfWidth - room);
  let weight = clamp((Math.abs(dSoon) - (line - ASSIST.band)) / ASSIST.band, 0, 1);
  if (facing < ASSIST.facing) weight = 1;
  if (weight <= 0) return input;

  // Pure pursuit of a point ahead on the road, as far across as the kart is now but inside the line.
  const lane = clamp(k.at.d, -(line - ASSIST.band * 0.5), line - ASSIST.band * 0.5);
  track.toWorld(k.at.ribbon, k.at.s + ahead, lane, 0, aim);
  sub(to, aim, k.pos);
  cross(right, k.fwd, k.up);
  const angle = Math.atan2(dot(to, right), dot(to, k.fwd));
  const want = clamp(angle * 2.5, -1, 1);
  const w = weight * ASSIST.strength;
  input.steer = clamp(input.steer * (1 - w) + want * w, -1, 1);
  return input;
}
