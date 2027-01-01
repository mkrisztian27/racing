/**
 * Kart-to-kart bumps: soft circles that push each other apart. Every device runs this for every
 * pair but moves only the karts it owns — a remote kart is kinematic here, and its own device
 * applies the other half of the push. Heavier karts move less.
 */
import { addScaled, cross, dot, length, normalize, projectOnPlane, scale, sub, vec3 } from '@/core/math';
import type { KartState } from '@/core/sim';
import { KART } from '../tuning';
import type { World } from '../world';
import { kartMemo } from './memo';

const away = vec3();
const rel = vec3();

function ghost(k: KartState): boolean {
  return k.respawnT > 0 || k.warpT > 0;
}

/**
 * Moves `k` out of `other` by its share of the overlap and of the closing speed. `dirSign` points
 * `away` from other to k. `fastest` is the speed of the faster of the two before the bump: a bump
 * hands speed on, it never makes any. (Without that limit every sideways shove in a pack came out
 * as extra forward speed, because grip turns a kart's velocity without shortening it.)
 */
function push(
  world: World,
  k: KartState,
  other: KartState,
  dirSign: 1 | -1,
  overlap: number,
  closing: number,
  share: number,
  fastest: number,
): void {
  addScaled(k.pos, k.pos, away, dirSign * overlap * share * KART.bumpStiffness);
  if (closing > 0) {
    const before = length(k.vel);
    addScaled(k.vel, k.vel, away, dirSign * (closing * (1 + KART.bumpBounce) + KART.bumpShove) * share);
    let after = length(k.vel);
    if (after > fastest && after > before) {
      const limit = Math.max(before, fastest);
      scale(k.vel, k.vel, limit / after);
      after = limit;
    }
    const m = kartMemo(world, k);
    if (after > before + 1e-6) {
      // Pushed faster: what that leaves above the kart's own top speed bleeds off quickly (drive.ts).
      m.shoveKeep = m.shoveT > 0 ? Math.min(m.shoveKeep, before) : before;
      m.shoveT = KART.shoveTime;
    }
    if (closing > 1 && m.bumpCd <= 0) {
      m.bumpCd = KART.bumpCooldown;
      world.emit({ type: 'bump', kart: k.id, other: other.id, strength: Math.min(1, closing / 12) });
    }
  }
}

/** Pushes overlapping karts apart (every pair once per tick). */
export function collideKarts(world: World, _dt: number): void {
  const karts = world.karts;
  const reach = KART.radius * 2;
  for (let i = 0; i < karts.length; i++) {
    const a = karts[i]!;
    if (ghost(a)) continue;
    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j]!;
      const ownsA = world.owns(a);
      const ownsB = world.owns(b);
      if ((!ownsA && !ownsB) || ghost(b)) continue;
      sub(away, b.pos, a.pos);
      if (Math.abs(away.x) > reach || Math.abs(away.y) > reach || Math.abs(away.z) > reach) continue;
      const dist = length(away);
      if (dist >= reach || !Number.isFinite(dist)) continue;
      // Push along the road surface, so a kart that is a little higher is not popped into the air.
      projectOnPlane(away, away, a.up);
      if (length(away) < 1e-3) {
        // Exactly on top of each other: split sideways, the same way on every device.
        cross(away, a.fwd, a.up);
      }
      normalize(away, away);
      sub(rel, a.vel, b.vel);
      const closing = dot(rel, away);
      const overlap = reach - dist;
      const wa = Math.max(0.1, a.mods.weight);
      const wb = Math.max(0.1, b.mods.weight);
      const fastest = Math.max(length(a.vel), length(b.vel));
      if (ownsA) push(world, a, b, -1, overlap, closing, wb / (wa + wb), fastest);
      if (ownsB) push(world, b, a, 1, overlap, closing, wa / (wa + wb), fastest);
    }
  }
}
