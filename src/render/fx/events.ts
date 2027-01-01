/**
 * One-shot effects: what each SimEvent looks like. Positions come from the kart or the track
 * frame at the moment of the event, and so does "up".
 */
import { addScaled, copy, cross, distance, normalize, vec3, type Vec3 } from '@/core/math';
import type { IWorld, KartState, SimEvent } from '@/core/sim';
import { makeFrame, makeTrackPos } from '@/core/track';
import { Item } from '@/core/types';
import { confetti, dustRing, explosion, flash, groundRing, shards, sparks, spray } from './bursts';
import type { FxContext } from './context';
import type { EntityLayer } from './entities';
import type { KartEffects } from './karts';
import {
  BOOST,
  CONFETTI as CONFETTI_COLORS,
  CYAN,
  DRIFT_TIER,
  DUST as DUST_RGB,
  ENTITY,
  GOLD,
  GREEN,
  HIT,
  ICE,
  ORANGE,
  SMOKE as SMOKE_RGB,
  WARM_WHITE,
  WHITE,
  itemColor,
} from './palette';
import { rand } from './random';
import { DUST, EMBER, SMOKE, SPARKLE, SPRAY, STAR } from './styles';

const frame = makeFrame();
const trackPos = makeTrackPos();
const at = vec3();
const up = vec3();
const back = vec3();
const right = vec3();
const tmp = vec3();

/** Wall and bump strengths may arrive as a 0..1 fraction or as an impact speed in m/s; accept both. */
function impact(strength: number): number {
  const s = strength <= 1.5 ? strength : strength / 20;
  return Math.min(1, Math.max(0.15, s));
}

/** `at` = a point `rear` metres behind and `lift` above the kart's origin; `back` = -fwd. */
function behind(k: KartState, rear: number, lift: number): void {
  back.x = -k.fwd.x;
  back.y = -k.fwd.y;
  back.z = -k.fwd.z;
  addScaled(at, k.pos, back, rear);
  addScaled(at, at, k.up, lift);
}

/** The surface normal at a world position with no other clue: search the whole track. Rare, one-shot. */
function normalAt(world: IWorld, pos: Vec3, out: Vec3): Vec3 {
  world.track.locateGlobal(pos, trackPos);
  return copy(out, world.track.frameAt(trackPos.ribbon, trackPos.s, frame).n);
}

export function handleEvent(
  ctx: FxContext,
  karts: KartEffects,
  entities: EntityLayer,
  ev: SimEvent,
  world: IWorld,
  localKart: number,
): void {
  switch (ev.type) {
    case 'boost': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = ev.kind === 'drift' ? (DRIFT_TIER[ev.tier] ?? ORANGE) : BOOST[ev.kind];
      if (ev.kart === localKart) karts.setBoostTint(color);
      behind(k, 1.3, 0.45);
      const big =
        ev.kind === 'turbo' || ev.kind === 'warp' || ev.kind === 'start'
          ? 1.5
          : ev.kind === 'drift'
            ? 0.6 + 0.3 * ev.tier
            : 1;
      flash(ctx, at, k.up, 1.1 * big, color);
      sparks(ctx, at, k.up, 12 * big, 15, color, back, 1.6, k.vel);
      spray(ctx, EMBER, at, k.up, 6 * big, 6, WARM_WHITE, back, 1.2, k.vel);
      if (ev.kind === 'trick') spray(ctx, STAR, at, k.up, 8, 7, GOLD, k.up, 1, k.vel);
      if (ev.kind === 'pad' || ev.kind === 'start' || ev.kind === 'warp') {
        ctx.rings.spawn(
          k.pos.x,
          k.pos.y,
          k.pos.z,
          k.up.x,
          k.up.y,
          k.up.z,
          0.8,
          3.4 * big,
          0.6,
          0.1,
          0.4,
          color,
          0.9,
        );
      }
      return;
    }
    case 'driftStart': {
      const k = world.karts[ev.kart];
      if (!k || !k.grounded) return;
      behind(k, 1.0, 0.15);
      spray(ctx, DUST, at, k.up, 4, 2.5, DUST_RGB, back, 0.8);
      return;
    }
    case 'driftTier': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = DRIFT_TIER[ev.tier] ?? ORANGE;
      ctx.rings.spawn(
        k.pos.x,
        k.pos.y,
        k.pos.z,
        k.up.x,
        k.up.y,
        k.up.z,
        0.5,
        2.0 + 0.5 * ev.tier,
        0.45,
        0.08,
        0.32,
        color,
        1,
      );
      behind(k, 1.0, 0.2);
      sparks(ctx, at, k.up, 6 + 4 * ev.tier, 8, color, k.up, 1.2, k.vel);
      flash(ctx, at, k.up, 0.7 + 0.25 * ev.tier, color);
      return;
    }
    case 'jump': {
      const k = world.karts[ev.kart];
      if (!k) return;
      ctx.rings.spawn(
        k.pos.x,
        k.pos.y,
        k.pos.z,
        k.up.x,
        k.up.y,
        k.up.z,
        0.7,
        2.2,
        0.3,
        0.06,
        0.3,
        WHITE,
        0.8,
      );
      behind(k, 0.8, 0.2);
      sparks(ctx, at, k.up, 5, 6, ICE, back, 1, k.vel);
      return;
    }
    case 'land': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const hard = Math.min(1, Math.max(0.25, ev.airTime / 1.2));
      dustRing(ctx, k.pos, k.up, 1.6 + 2.6 * hard, 6 + 10 * hard, DUST_RGB);
      return;
    }
    case 'wallHit': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const s = impact(ev.strength);
      // The wall is on the side of the road the kart is on; sparks fly back toward the middle.
      cross(right, k.fwd, k.up);
      const sideSign = k.at.d >= 0 ? 1 : -1;
      addScaled(at, k.pos, right, 0.85 * sideSign);
      addScaled(at, at, k.up, 0.4);
      tmp.x = -right.x * sideSign;
      tmp.y = -right.y * sideSign;
      tmp.z = -right.z * sideSign;
      sparks(ctx, at, k.up, 4 + 18 * s, 6 + 10 * s, ORANGE, tmp, 1.2, k.vel);
      if (s > 0.5) flash(ctx, at, k.up, 0.6 + s * 0.6, WARM_WHITE);
      return;
    }
    case 'bump': {
      const k = world.karts[ev.kart];
      const o = world.karts[ev.other];
      if (!k || !o) return;
      const s = impact(ev.strength);
      at.x = (k.pos.x + o.pos.x) * 0.5 + k.up.x * 0.5;
      at.y = (k.pos.y + o.pos.y) * 0.5 + k.up.y * 0.5;
      at.z = (k.pos.z + o.pos.z) * 0.5 + k.up.z * 0.5;
      sparks(ctx, at, k.up, 3 + 10 * s, 5 + 8 * s, GOLD, k.up, 0.8, k.vel);
      if (s > 0.4) spray(ctx, STAR, at, k.up, 2, 5, WARM_WHITE, k.up, 1, k.vel);
      return;
    }
    case 'stall': {
      const k = world.karts[ev.kart];
      if (!k) return;
      behind(k, 1.2, 0.4);
      spray(ctx, SMOKE, at, k.up, 6, 2.5, SMOKE_RGB, back, 0.8);
      sparks(ctx, at, k.up, 5, 5, ORANGE, back, 0.8);
      return;
    }
    case 'boxTaken': {
      const k = world.karts[ev.kart];
      const box = world.track.itemBoxes[ev.box];
      if (box) {
        world.track.toWorld(box.ribbon, box.s, box.d, 1.0, at);
        copy(up, world.track.frameAt(box.ribbon, box.s, frame).n);
      } else if (k) {
        addScaled(at, k.pos, k.up, 1.0);
        copy(up, k.up);
      } else return;
      flash(ctx, at, up, 1.4, WHITE);
      for (let i = 0; i < 3; i++) {
        shards(ctx, at, up, 4, 9, CONFETTI_COLORS[(rand() * CONFETTI_COLORS.length) | 0]!, k ? k.vel : null);
      }
      addScaled(tmp, at, up, -1.0);
      ctx.rings.spawn(tmp.x, tmp.y, tmp.z, up.x, up.y, up.z, 0.5, 2.6, 0.4, 0.08, 0.35, CYAN, 0.8);
      return;
    }
    case 'itemGot': {
      const k = world.karts[ev.kart];
      if (!k) return;
      addScaled(at, k.pos, k.up, 1.6);
      spray(ctx, SPARKLE, at, k.up, 6, 3, itemColor(ev.item), k.up, 1, k.vel);
      return;
    }
    case 'itemUsed': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = itemColor(ev.item);
      addScaled(at, k.pos, k.up, 0.7);
      if (ev.item === Item.Shield) {
        // The bubble snapping shut around the kart.
        ctx.rings.spawn(
          k.pos.x,
          k.pos.y,
          k.pos.z,
          k.up.x,
          k.up.y,
          k.up.z,
          3.2,
          1.5,
          0.15,
          0.4,
          0.3,
          color,
          0.9,
        );
        spray(ctx, SPARKLE, at, k.up, 10, 4, color, k.up, 0.6, k.vel);
      } else if (ev.item === Item.Warp) {
        flash(ctx, at, k.up, 2.4, color);
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.6, 5, 0.9, 0.1, 0.45, color, 1);
      } else {
        flash(ctx, at, k.up, 0.9, color);
      }
      return;
    }
    case 'entitySpawn': {
      // A muzzle flash where the thing appears (the comet appears in the sky: no flash).
      if (ev.kind === 'comet' || ev.kind === 'pulse') return;
      const list = world.entities;
      for (let i = 0; i < list.length; i++) {
        const e = list[i]!;
        if (e.id !== ev.id) continue;
        copy(up, world.track.frameAt(e.at.ribbon, e.at.s, frame).n);
        flash(ctx, e.pos, up, ev.kind === 'mine' ? 0.8 : 1.2, ENTITY[ev.kind]);
        if (ev.kind !== 'mine') sparks(ctx, e.pos, up, 6, 7, ENTITY[ev.kind]);
        return;
      }
      return;
    }
    case 'entityGone': {
      if (ev.kind === 'pulse' || ev.kind === 'comet') return; // the pulse just fades; the comet has its own impact event
      if (!entities.normalOf(ev.id, up)) normalAt(world, ev.pos, up);
      const color = ENTITY[ev.kind];
      if (ev.why === 'expired') {
        flash(ctx, ev.pos, up, 0.7, color);
        sparks(ctx, ev.pos, up, 5, 4, color);
      } else if (ev.why === 'blocked') {
        flash(ctx, ev.pos, up, 1.1, WHITE);
        shards(ctx, ev.pos, up, 8, 8, color);
        ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 0.4, 2.2, 0.3, 0.06, 0.3, color, 0.8);
      } else {
        explosion(ctx, ev.pos, up, ev.kind === 'mine' ? 1.5 : ev.kind === 'seeker' ? 1.3 : 1, color);
      }
      return;
    }
    case 'hit': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = HIT[ev.by];
      karts.showHit(ev.kart, color);
      addScaled(at, k.pos, k.up, 0.9);
      spray(ctx, STAR, at, k.up, 7, 8, GOLD, k.up, 1, k.vel);
      sparks(ctx, at, k.up, 10, 10, color, k.up, 0.6, k.vel);
      return;
    }
    case 'shieldPop': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = itemColor(Item.Shield);
      addScaled(at, k.pos, k.up, 0.9);
      flash(ctx, at, k.up, 1.8, color);
      shards(ctx, at, k.up, 14, 10, color, k.vel);
      shards(ctx, at, k.up, 5, 7, WHITE, k.vel);
      ctx.rings.spawn(
        k.pos.x,
        k.pos.y,
        k.pos.z,
        k.up.x,
        k.up.y,
        k.up.z,
        1.4,
        3.6,
        0.3,
        0.05,
        0.35,
        color,
        0.9,
      );
      return;
    }
    case 'targeted':
      karts.showTargeted(ev.kart, ev.by === 'comet');
      return;
    case 'pulse': {
      const k = world.karts[ev.kart];
      if (k) copy(up, k.up);
      else normalAt(world, ev.pos, up);
      const color = ENTITY.pulse;
      addScaled(at, ev.pos, up, 0.6);
      flash(ctx, at, up, 2.6, color);
      // A soft swell behind the crisp wavefront that the pulse entity draws.
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        1,
        20,
        3.5,
        0.6,
        0.5,
        color,
        0.6,
        0,
        0,
        0.25,
      );
      groundRing(ctx, EMBER, ev.pos, up, 4, 16, 26, color, WHITE);
      return;
    }
    case 'cometImpact': {
      normalAt(world, ev.pos, up);
      const color = ENTITY.comet;
      explosion(ctx, ev.pos, up, 3, color);
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        1.5,
        15,
        3,
        0.5,
        0.7,
        WHITE,
        1,
        0,
        0,
        0.5,
      );
      ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 0.5, 10, 1.6, 0.3, 0.95, color, 0.9);
      groundRing(ctx, DUST, ev.pos, up, 9, 14, 16, DUST_RGB, ICE);
      shards(ctx, ev.pos, up, 12, 16, ICE);
      // The closer the local kart, the harder the flash; far away it is barely a flicker.
      const me = world.karts[localKart];
      const near = me ? 1 - Math.min(1, distance(me.pos, ev.pos) / 90) : 0.5;
      ctx.overlay.flashScreen(ICE, 0.1 + 0.4 * near, 0.35);
      return;
    }
    case 'geyser': {
      const f =
        world.track.features.find((x) => x.id === ev.feature && x.type === 'geyser') ??
        world.track.features[ev.feature];
      if (!f || f.type !== 'geyser') return;
      world.track.toWorld(f.ribbon, f.s, f.d, 0.1, at);
      copy(up, world.track.frameAt(f.ribbon, f.s, frame).n);
      spray(ctx, SPRAY, at, up, 26, 24, GREEN, up, 5);
      spray(ctx, SPRAY, at, up, 10, 18, WHITE, up, 6);
      groundRing(ctx, DUST, at, up, f.radius * 1.4, 8, 7, DUST_RGB, GREEN);
      return;
    }
    case 'fall': {
      const k = world.karts[ev.kart];
      if (!k) return;
      addScaled(at, k.pos, k.up, 0.5);
      spray(ctx, SPARKLE, at, k.up, 10, 5, CYAN, k.up, 0.5, k.vel);
      return;
    }
    case 'respawn': {
      const k = world.karts[ev.kart];
      if (!k) return;
      ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.6, 3.2, 0.5, 0.08, 0.5, CYAN, 1);
      addScaled(at, k.pos, k.up, 0.6);
      flash(ctx, at, k.up, 1.6, CYAN);
      spray(ctx, SPARKLE, at, k.up, 12, 5, WHITE, k.up, 1.5);
      return;
    }
    case 'lap':
    case 'finalLap':
    case 'finish': {
      const k = world.karts[ev.kart];
      if (!k) return;
      if (ev.kart !== localKart) {
        if (ev.type === 'finish') {
          addScaled(at, k.pos, k.up, 1.2);
          spray(ctx, SPARKLE, at, k.up, 8, 5, GOLD, k.up, 1, k.vel);
        }
        return;
      }
      if (ev.type === 'finalLap') return; // the lap event already threw confetti this tick
      // Thrown a little way ahead so the kart drives through it.
      normalize(tmp, k.fwd);
      addScaled(at, k.pos, tmp, ev.type === 'finish' ? 10 : 8);
      confetti(
        ctx,
        at,
        k.up,
        ctx.reducedMotion ? 12 : ev.type === 'finish' ? 90 : 36,
        ev.type === 'finish' ? 7 : 5,
      );
      return;
    }
    case 'rankChange':
      karts.showRankArrow(ev.kart, ev.to < ev.from);
      return;
    case 'countdown':
    case 'driftEnd':
    case 'raceOver':
      return;
  }
}
