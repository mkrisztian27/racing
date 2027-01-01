/**
 * Kart driving physics. PLACEHOLDER ("rail mode"): karts slide along the main ribbon so the rest
 * of the game has something moving. The real model (design §8.3) replaces the bodies below; keep
 * the two exported signatures.
 */
import { approach, clamp, copy, damp, rotateAround, scale } from '@/core/math';
import type { KartState } from '@/core/sim';
import { makeFrame } from '@/core/track';
import { KART, TOP_SPEED } from './tuning';
import type { World } from './world';

const frame = makeFrame();

/** Advances one owned kart ('local' or 'ai') by dt seconds using k.input. */
export function stepKart(world: World, k: KartState, dt: number): void {
  const track = world.track;
  const top = TOP_SPEED[world.setup.speed] * k.mods.topSpeed;
  const go = world.phase !== 'countdown';
  const target = go ? k.input.throttle * top * (1 - k.input.brake) : 0;
  k.speed = approach(k.speed, target, (target > k.speed ? KART.accel : KART.brake) * dt);
  k.steer = damp(k.steer, k.input.steer, KART.steerResponse, dt);

  const f0 = track.frameAt(0, k.at.s, frame);
  const limit = Math.max(0, f0.halfWidth - KART.radius);
  k.at.ribbon = 0;
  k.at.d = clamp(k.at.d + k.steer * 7 * dt * clamp(k.speed / top, 0, 1), -limit, limit);
  k.at.s = (((k.at.s + k.speed * dt) % track.length) + track.length) % track.length;
  k.at.h = 0;

  const f = track.frameAt(0, k.at.s, frame);
  track.toWorld(0, k.at.s, k.at.d, 0, k.pos);
  copy(k.up, f.n);
  rotateAround(k.fwd, f.t, f.n, -k.steer * 0.25);
  scale(k.vel, k.fwd, k.speed);
  k.grounded = true;
  k.airTime = 0;
  k.offroad = false;
  k.lastSafe.ribbon = 0;
  k.lastSafe.s = k.at.s;
  k.lastSafe.d = k.at.d;
  k.lastSafe.h = 0;
}

/** Pushes overlapping karts apart (every pair once per tick). PLACEHOLDER: does nothing. */
export function collideKarts(_world: World, _dt: number): void {}
