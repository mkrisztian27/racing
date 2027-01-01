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
  PALE_VIOLET,
  SMOKE as SMOKE_RGB,
  WARM_WHITE,
  WHITE,
  itemColor,
} from './palette';
import { rand } from './random';
import { ARC, DUST, EMBER, PUFF, RING_POP, SMOKE, SPARKLE, SPRAY, STAR, TWINKLE } from './styles';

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
      const color =
        ev.kind === 'drift'
          ? (DRIFT_TIER[ev.tier] ?? ORANGE)
          : ev.kind === 'turbo'
            ? karts.turboTint(ev.kart)
            : BOOST[ev.kind];
      karts.setBoostTint(ev.kart, color);
      behind(k, 1.3, 0.45);
      const big =
        ev.kind === 'turbo' || ev.kind === 'warp' || ev.kind === 'start'
          ? 1.5
          : ev.kind === 'drift'
            ? 0.6 + 0.3 * ev.tier
            : 1;
      // The kick: a pop of light at the exhausts, sparks thrown back, and a hoop of exhaust
      // bursting off the tail (drawn with the kart, so the camera never flies through it).
      flash(ctx, at, k.up, 1.1 * big, color);
      sparks(ctx, at, k.up, 12 * big, 15, color, back, 1.6, k.vel);
      spray(ctx, EMBER, at, k.up, 6 * big, 6, WARM_WHITE, back, 1.2, k.vel);
      if (!ctx.reducedMotion)
        karts.showKick(ev.kart, 0.8 + 0.5 * big, ev.kind === 'turbo' && karts.takeTriple(ev.kart) ? 3 : 1);
      if (ev.kind === 'drift' && ev.tier >= 2)
        spray(ctx, TWINKLE, at, k.up, 3 * ev.tier, 6, WHITE, back, 1, k.vel);
      if (ev.kind === 'trick') spray(ctx, STAR, at, k.up, 8, 7, GOLD, k.up, 1, k.vel);
      if (ev.kind === 'start') {
        // The start boost: a gold starburst as well.
        spray(ctx, STAR, at, k.up, 6, 9, GOLD, back, 1.2, k.vel);
        spray(ctx, TWINKLE, at, k.up, 6, 7, WARM_WHITE, back, 1, k.vel);
      }
      if (ev.kind === 'pad' || ev.kind === 'start' || ev.kind === 'warp') {
        ctx.rings.spawn(
          k.pos.x,
          k.pos.y,
          k.pos.z,
          k.up.x,
          k.up.y,
          k.up.z,
          0.8,
          3.4,
          0.5,
          0.08,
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
      // Each tier announces itself a little louder than the last.
      ctx.rings.spawn(
        k.pos.x,
        k.pos.y,
        k.pos.z,
        k.up.x,
        k.up.y,
        k.up.z,
        0.5,
        1.8 + 0.7 * ev.tier,
        0.35 + 0.1 * ev.tier,
        0.06,
        0.32,
        color,
        1,
      );
      behind(k, 1.0, 0.2);
      sparks(ctx, at, k.up, 4 + 5 * ev.tier, 7 + ev.tier, color, k.up, 1.2, k.vel);
      flash(ctx, at, k.up, 0.6 + 0.3 * ev.tier, color);
      if (ev.tier >= 2) spray(ctx, TWINKLE, at, k.up, 2 * ev.tier, 4, WHITE, k.up, 1, k.vel);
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
      // A ring of cartoon puffs rolling outward, and a thin ring pressed into the road.
      groundRing(ctx, PUFF, k.pos, k.up, 1.4 + 2.2 * hard, 6 + 8 * hard, 3.5 + 4.5 * hard, DUST_RGB, WHITE);
      return;
    }
    case 'wallHit': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const s = impact(ev.strength);
      // The wall is on the side of the road the kart is on; sparks fly back toward the middle
      // and are dragged along with the kart, like metal on a grindstone.
      cross(right, k.fwd, k.up);
      const sideSign = k.at.d >= 0 ? 1 : -1;
      addScaled(at, k.pos, right, 0.85 * sideSign);
      addScaled(at, at, k.up, 0.4);
      tmp.x = -right.x * sideSign - k.fwd.x * 0.6;
      tmp.y = -right.y * sideSign - k.fwd.y * 0.6;
      tmp.z = -right.z * sideSign - k.fwd.z * 0.6;
      sparks(ctx, at, k.up, 5 + 18 * s, 6 + 10 * s, ORANGE, tmp, 1.4, k.vel);
      sparks(ctx, at, k.up, 2 + 5 * s, 4 + 6 * s, WARM_WHITE, tmp, 1.4, k.vel);
      if (s > 0.5) {
        flash(ctx, at, k.up, 0.6 + s * 0.6, WARM_WHITE);
        spray(ctx, STAR, at, k.up, 2, 5, WARM_WHITE, k.up, 1, k.vel);
      }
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
      // The pop: a flash, a ring of light snapping outward, the box's pieces in party colours,
      // and a few sparkles left hanging where it was.
      const inherit = k ? k.vel : null;
      flash(ctx, at, up, 1.5, WHITE);
      ctx.sprites.setUp(up.x, up.y, up.z);
      ctx.sprites.spawn(RING_POP, at.x, at.y, at.z, 0, 0, 0, CYAN);
      ctx.sprites.spawn(RING_POP, at.x, at.y, at.z, 0, 0, 0, WHITE, 0.6);
      for (let i = 0; i < 3; i++) {
        shards(ctx, at, up, 4, 9, CONFETTI_COLORS[(rand() * CONFETTI_COLORS.length) | 0]!, inherit);
      }
      spray(ctx, TWINKLE, at, up, 6, 4, WHITE, up, 0.6, inherit);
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
      if (ev.item === Item.Turbo || ev.item === Item.TripleTurbo) {
        // The boost event that follows takes its colour from the cell that was burnt.
        karts.setTurbo(ev.kart, color, ev.item === Item.TripleTurbo);
      } else if (ev.item === Item.Shield) {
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
        spray(ctx, TWINKLE, at, k.up, 10, 5, color, k.up, 0.6, k.vel);
        spray(ctx, SPARKLE, at, k.up, 6, 4, WHITE, k.up, 0.6, k.vel);
      } else if (ev.item === Item.Warp) {
        flash(ctx, at, k.up, 2.4, color);
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.6, 5, 0.9, 0.1, 0.45, color, 1);
        behind(k, 0.5, 0.9);
        spray(ctx, TWINKLE, at, k.up, 8, 7, WHITE, back, 1, k.vel);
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
        spray(ctx, PUFF, ev.pos, up, 2, 1.5, SMOKE_RGB, up, 1);
      } else if (ev.why === 'blocked') {
        flash(ctx, ev.pos, up, 1.1, WHITE);
        shards(ctx, ev.pos, up, 8, 8, color);
        ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 0.4, 2.2, 0.3, 0.06, 0.3, color, 0.8);
      } else if (ev.kind === 'bolt') {
        // Zap: it earths itself in a burst of arcs.
        flash(ctx, ev.pos, up, 1.6, WHITE);
        flash(ctx, ev.pos, up, 2.2, color);
        spray(ctx, ARC, ev.pos, up, 10, 16, color, up, 0.4);
        spray(ctx, ARC, ev.pos, up, 4, 12, WHITE, up, 0.4);
        sparks(ctx, ev.pos, up, 8, 11, color, up, 0.5);
        ctx.rings.spawn(
          ev.pos.x,
          ev.pos.y,
          ev.pos.z,
          up.x,
          up.y,
          up.z,
          0.4,
          3,
          0.5,
          0.06,
          0.35,
          color,
          0.9,
          0,
          0,
          0,
          0.12,
        );
      } else if (ev.kind === 'mine') {
        // Grav mine: everything is sucked in for a blink, then thrown out.
        ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 4.5, 0.4, 0.2, 0.5, 0.16, WHITE, 0.9);
        explosion(ctx, ev.pos, up, 1.5, color);
        shards(ctx, ev.pos, up, 8, 11, PALE_VIOLET);
        ctx.rings.spawn(
          ev.pos.x,
          ev.pos.y,
          ev.pos.z,
          up.x,
          up.y,
          up.z,
          0.6,
          5,
          0.9,
          0.1,
          0.5,
          color,
          0.9,
          0,
          0,
          0.3,
        );
      } else {
        // Seeker: a proper fireball, with its fins thrown clear.
        explosion(ctx, ev.pos, up, 1.3, color);
        spray(ctx, EMBER, ev.pos, up, 6, 7, GOLD, up, 0.8);
        shards(ctx, ev.pos, up, 5, 10, WARM_WHITE);
        spray(ctx, PUFF, ev.pos, up, 4, 3, SMOKE_RGB, up, 1, null, 1.3);
      }
      return;
    }
    case 'hit': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = HIT[ev.by];
      karts.showHit(ev.kart, color);
      addScaled(at, k.pos, k.up, 0.9);
      // Every hit throws stars; what comes with them says what hit you.
      spray(ctx, STAR, at, k.up, 7, 8, GOLD, k.up, 1, k.vel);
      ctx.sprites.setUp(k.up.x, k.up.y, k.up.z);
      ctx.sprites.spawn(RING_POP, at.x, at.y, at.z, k.vel.x, k.vel.y, k.vel.z, color, 1.2);
      if (ev.by === 'bolt' || ev.by === 'pulse') {
        spray(ctx, ARC, at, k.up, 9, 14, color, k.up, 0.5, k.vel);
        spray(ctx, ARC, at, k.up, 3, 10, WHITE, k.up, 0.5, k.vel);
      } else if (ev.by === 'comet') {
        shards(ctx, at, k.up, 10, 12, ICE, k.vel);
        sparks(ctx, at, k.up, 8, 12, color, k.up, 0.6, k.vel);
      } else if (ev.by === 'warp') {
        sparks(ctx, at, k.up, 12, 16, color, k.up, 0.3, k.vel);
        spray(ctx, TWINKLE, at, k.up, 6, 8, WHITE, k.up, 0.5, k.vel);
      } else if (ev.by === 'hazard') {
        sparks(ctx, at, k.up, 10, 10, color, k.up, 0.6, k.vel);
        spray(ctx, PUFF, at, k.up, 3, 3, DUST_RGB, k.up, 1, k.vel);
      } else {
        sparks(ctx, at, k.up, 10, 10, color, k.up, 0.6, k.vel);
        spray(ctx, PUFF, at, k.up, 3, 2.5, SMOKE_RGB, k.up, 1, k.vel);
      }
      return;
    }
    case 'shieldPop': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = itemColor(Item.Shield);
      addScaled(at, k.pos, k.up, 0.9);
      // The bubble bursts: a ring of light where its skin was, wet shards, and droplets.
      flash(ctx, at, k.up, 1.8, color);
      ctx.sprites.setUp(k.up.x, k.up.y, k.up.z);
      ctx.sprites.spawn(RING_POP, at.x, at.y, at.z, k.vel.x, k.vel.y, k.vel.z, color, 1.5);
      ctx.sprites.spawn(RING_POP, at.x, at.y, at.z, k.vel.x, k.vel.y, k.vel.z, WHITE, 1.1);
      shards(ctx, at, k.up, 14, 10, color, k.vel);
      shards(ctx, at, k.up, 5, 7, WHITE, k.vel);
      spray(ctx, SPRAY, at, k.up, 10, 9, ICE, k.up, 0.4, k.vel, 0.45);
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
      // The shockwave, rippling as it runs out across the road: quick and thin, so it never
      // hangs over the view.
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        1.5,
        15,
        1.6,
        0.15,
        0.55,
        WHITE,
        0.85,
        0,
        0,
        0.35,
        ctx.reducedMotion ? 0 : 0.22,
      );
      ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 0.5, 10, 1.2, 0.2, 0.8, color, 0.9);
      // The crater: a pool of heat that cools from white through orange, inside a glowing lip.
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        5.5,
        6.5,
        5.5,
        6.5,
        1.6,
        ORANGE,
        0.9,
        0,
        0,
        -1.4,
      );
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        3.2,
        3.6,
        0.5,
        0.3,
        1.4,
        ICE,
        0.8,
        14,
        0.4,
      );
      groundRing(ctx, PUFF, ev.pos, up, 9, 14, 15, DUST_RGB, ICE);
      shards(ctx, ev.pos, up, 12, 16, ICE);
      spray(ctx, EMBER, ev.pos, up, 10, 12, ICE, up, 1.2, null, 1.4);
      entities.throwDebris(ev.pos, up, ctx.budget.density < 0.6 ? 5 : 10);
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
      // Only the player's own place is announced over a kart.
      if (ev.kart === localKart) karts.showRankArrow(ev.kart, ev.to < ev.from);
      return;
    case 'countdown':
    case 'driftEnd':
    case 'raceOver':
      return;
  }
}
