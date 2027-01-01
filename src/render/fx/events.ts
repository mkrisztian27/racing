/**
 * One-shot effects: what each SimEvent looks like. Positions come from the kart or the track
 * frame at the moment of the event, and so does "up".
 */
import { addScaled, copy, cross, distance, vec3, type Vec3 } from '@/core/math';
import type { IWorld, KartState, SimEvent } from '@/core/sim';
import { makeFrame, makeTrackPos } from '@/core/track';
import { Item } from '@/core/types';
import { confetti, explosion, flash, groundRing, shards, sparks, spiral, spray } from './bursts';
import type { FxContext } from './context';
import type { EntityLayer } from './entities';
import type { KartEffects } from './karts';
import {
  BOOST,
  BOX_COLORS,
  CYAN,
  DRIFT_TIER,
  ENTITY,
  GOLD,
  GREEN,
  HIT,
  ICE,
  ORANGE,
  PALE_VIOLET,
  SMOKE as SMOKE_RGB,
  VIOLET,
  WARM_WHITE,
  WHITE,
  itemColor,
} from './palette';
import { ARC, BOOST_SPARK, COLUMN, DUST, EMBER, PUFF, PUFF_SMALL, SMOKE, SPARKLE, SPRAY, STAR, TWINKLE } from './styles';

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
      behind(k, 1.3, 0.5);
      const big =
        ev.kind === 'turbo' || ev.kind === 'warp' || ev.kind === 'start'
          ? 1.5
          : ev.kind === 'drift'
            ? 0.6 + 0.3 * ev.tier
            : 1;
      // The kick: a small pop at the exhausts and a handful of soft sparks thrown back.
      flash(ctx, at, k.up, 0.4 * big, color);
      spray(ctx, BOOST_SPARK, at, k.up, 6 * big, 9, color, back, 1.6, k.vel);
      // No ring across the exhaust: from the chase camera it sat exactly on the kart's back.
      if (ev.kind === 'turbo') karts.takeTriple(ev.kart);
      if (ev.kind === 'trick' || ev.kind === 'start') spray(ctx, STAR, at, k.up, 4, 7, GOLD, k.up, 1, k.vel);
      if (ev.kind === 'pad' || ev.kind === 'start' || ev.kind === 'warp') {
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.7, 2.1, 0.22, 0.07, 0.4, color, 0.75);
      }
      return;
    }
    case 'driftStart': {
      const k = world.karts[ev.kart];
      if (!k || !k.grounded) return;
      behind(k, 1.0, 0.15);
      spray(ctx, DUST, at, k.up, 3, 2.5, ctx.dust, back, 0.8);
      return;
    }
    case 'driftTier': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = DRIFT_TIER[ev.tier] ?? ORANGE;
      // A new tier is one fat ring in the new colour and a pop of light: the sparks change
      // colour with it, they do not multiply.
      ctx.rings.spawn(
        k.pos.x,
        k.pos.y,
        k.pos.z,
        k.up.x,
        k.up.y,
        k.up.z,
        0.5,
        1.3 + 0.2 * ev.tier,
        0.24,
        0.08,
        0.3,
        color,
        0.9,
      );
      behind(k, 1.0, 0.25);
      flash(ctx, at, k.up, 0.3 + 0.08 * ev.tier, color);
      return;
    }
    case 'jump': {
      const k = world.karts[ev.kart];
      if (!k) return;
      ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.7, 2.2, 0.5, 0.18, 0.3, ICE, 0.85);
      return;
    }
    case 'land': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const hard = Math.min(1, Math.max(0.25, ev.airTime / 1.2));
      // A thin ring running out along the road and five small toon puffs pushed outward with it;
      // for the player's own kart none toward the camera, where they would hide the kart.
      if (ev.kart === localKart) behind(k, 0, 0);
      groundRing(ctx, PUFF_SMALL, k.pos, k.up, Math.min(3.5, 1.6 + 2.0 * hard), 5 / Math.max(ctx.budget.density, 0.45), 3 + 3 * hard, ctx.dust, ctx.dust, ev.kart === localKart ? back : null);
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
      sparks(ctx, at, k.up, 3 + 10 * s, 6 + 10 * s, ORANGE, tmp, 1.4, k.vel);
      if (s > 0.5) {
        flash(ctx, at, k.up, 0.35 + s * 0.3, ORANGE);
        spray(ctx, STAR, at, k.up, 2, 5, GOLD, k.up, 1, k.vel);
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
      sparks(ctx, at, k.up, 2 + 6 * s, 5 + 8 * s, GOLD, k.up, 0.8, k.vel);
      if (s > 0.4) spray(ctx, STAR, at, k.up, 2, 5, GOLD, k.up, 1, k.vel);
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
        world.track.toWorld(box.ribbon, box.s, box.d, 1.15, at);
        copy(up, world.track.frameAt(box.ribbon, box.s, frame).n);
      } else if (k) {
        addScaled(at, k.pos, k.up, 1.15);
        copy(up, k.up);
      } else return;
      // The prize box bursts: chunky pieces of its glass tumble away with the kart, one fat
      // ring runs out along the road, and a dozen sparkles spiral up from where it hung.
      const inherit = k ? k.vel : null;
      // Small pieces, thrown sideways more than along the kart's path: the box was taken a few
      // metres in front of the camera, and its glass must not fly into the lens.
      flash(ctx, at, up, 0.6, CYAN);
      const pieces = ctx.budget.density < 0.6 ? 5 : 6;
      for (let i = 0; i < pieces; i++)
        ctx.chunks.throwChunks(at, up, 1, BOX_COLORS[i % BOX_COLORS.length]!, 0.22, 6, 0.75, inherit);
      spiral(ctx, at, up, 8 / Math.max(ctx.budget.density, 0.85), CYAN, inherit);
      addScaled(tmp, at, up, -1.15);
      ctx.rings.spawn(tmp.x, tmp.y, tmp.z, up.x, up.y, up.z, 0.5, 1.8, 0.25, 0.08, 0.38, CYAN, 0.8);
      return;
    }
    case 'itemGot': {
      const k = world.karts[ev.kart];
      if (!k) return;
      // A glowing token in the item's colour pops up over the kart (drawn with the kart).
      karts.showPrize(ev.kart, itemColor(ev.item));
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
        // The bubble snapping shut around the kart: a fat ring closing in, a few sparkles.
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 2.6, 1.5, 0.1, 0.22, 0.28, color, 0.85);
        spray(ctx, TWINKLE, at, k.up, 5, 4, color, k.up, 0.6, k.vel, 0.7);
      } else if (ev.item === Item.Warp) {
        flash(ctx, at, k.up, 0.9, color);
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.6, 3.2, 0.3, 0.1, 0.45, color, 0.85);
        behind(k, 0.5, 0.9);
        spray(ctx, TWINKLE, at, k.up, 6, 7, color, back, 1, k.vel);
      } else {
        flash(ctx, at, k.up, 0.45, color);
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
        spray(ctx, PUFF, ev.pos, up, 3, 1.5, SMOKE_RGB, up, 1);
        ctx.chunks.throwChunks(ev.pos, up, 2, color, 0.22, 4);
      } else if (ev.why === 'blocked') {
        flash(ctx, ev.pos, up, 0.7, color);
        ctx.chunks.throwChunks(ev.pos, up, 4, color, 0.3, 7);
        ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 0.5, 2.6, 0.6, 0.2, 0.3, color, 0.9);
      } else if (ev.kind === 'bolt') {
        // Zap: it earths itself in a dome of light and a crown of fat forked arcs.
        explosion(ctx, ev.pos, up, 1.1, color);
        spray(ctx, ARC, ev.pos, up, 6, 15, color, up, 0.7);
        spray(ctx, ARC, ev.pos, up, 2, 11, WHITE, up, 0.7);
      } else if (ev.kind === 'mine') {
        // Grav mine: everything is sucked in for a blink, then thrown out.
        ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 4.5, 0.6, 0.4, 0.8, 0.16, PALE_VIOLET, 0.9);
        explosion(ctx, ev.pos, up, 1.6, color);
        ctx.chunks.throwChunks(ev.pos, up, 3, PALE_VIOLET, 0.2, 9);
      } else {
        // Seeker: a proper fireball, with its fins thrown clear.
        explosion(ctx, ev.pos, up, 1.4, color);
        ctx.chunks.throwChunks(ev.pos, up, 3, WARM_WHITE, 0.22, 9);
        spray(ctx, EMBER, ev.pos, up, 5, 7, GOLD, up, 0.8);
      }
      return;
    }
    case 'hit': {
      const k = world.karts[ev.kart];
      if (!k) return;
      const color = HIT[ev.by];
      karts.showHit(ev.kart, color);
      addScaled(at, k.pos, k.up, 0.9);
      // Every hit throws sparkles and a fat ring in the attacker's colour; what comes with
      // them says what hit you.
      // Kept small and in colour: the victim, often the player, must stay in view through it.
      spray(ctx, STAR, at, k.up, 5, 7, GOLD, k.up, 1, k.vel, 0.8);
      // One thin ring in the attacker's colour running out along the road (it lies under the
      // karts, never across them). What arrives with a blast of its own brings its own ring.
      if (ev.by === 'warp' || ev.by === 'hazard' || ev.by === 'pulse') {
        ctx.rings.spawn(k.pos.x, k.pos.y, k.pos.z, k.up.x, k.up.y, k.up.z, 0.5, 3.5, 0.14, 0.06, 0.35, color, 0.9);
      }
      if (ev.by === 'bolt' || ev.by === 'pulse') {
        spray(ctx, ARC, at, k.up, 6, 13, color, k.up, 0.5, k.vel);
        spray(ctx, ARC, at, k.up, 2, 10, ICE, k.up, 0.5, k.vel);
      } else if (ev.by === 'comet') {
        ctx.chunks.throwChunks(at, k.up, 3, ICE, 0.24, 9, 1, k.vel);
        sparks(ctx, at, k.up, 6, 12, color, k.up, 0.6, k.vel);
      } else if (ev.by === 'warp') {
        sparks(ctx, at, k.up, 8, 16, color, k.up, 0.3, k.vel);
        spray(ctx, TWINKLE, at, k.up, 4, 8, color, k.up, 0.5, k.vel);
      } else if (ev.by === 'hazard') {
        sparks(ctx, at, k.up, 7, 10, color, k.up, 0.6, k.vel);
        spray(ctx, PUFF_SMALL, at, k.up, 5, 3, ctx.dust, k.up, 1, k.vel);
      } else {
        sparks(ctx, at, k.up, 7, 10, color, k.up, 0.6, k.vel);
        spray(ctx, PUFF_SMALL, at, k.up, 5, 2.5, SMOKE_RGB, k.up, 1, k.vel);
      }
      return;
    }
    case 'shieldPop': {
      const k = world.karts[ev.kart];
      if (!k) return;
      // The bubble swells for a blink and then flies apart; both are drawn with the kart.
      karts.showShieldPop(ev.kart);
      addScaled(at, k.pos, k.up, 0.9);
      flash(ctx, at, k.up, 0.6, itemColor(Item.Shield));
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
      flash(ctx, at, up, 2.2, color);
      // A violet swell on the road behind the wall of energy that the pulse entity draws.
      ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 1, 18, 2.5, 0.6, 0.5, VIOLET, 0.5);
      return;
    }
    case 'cometImpact': {
      normalAt(world, ev.pos, up);
      const color = ENTITY.comet;
      const low = ctx.budget.density < 0.6;
      explosion(ctx, ev.pos, up, 3, color);
      // Ice thrown clear: a few big tumbling blocks and a scatter of small ones.
      ctx.chunks.throwChunks(ev.pos, up, low ? 3 : 4, ICE, 1.0, 11);
      ctx.chunks.throwChunks(ev.pos, up, low ? 3 : 7, color, 0.42, 15);
      shards(ctx, ev.pos, up, 8, 15, ICE);
      // A short column of light straight up from the strike.
      ctx.sprites.setUp(up.x, up.y, up.z);
      ctx.sprites.spawn(COLUMN, ev.pos.x, ev.pos.y, ev.pos.z, up.x * 1.1, up.y * 1.1, up.z * 1.1, ICE, 2.2);
      // The shockwave: one fat ring racing out across the road, rippling unless motion is reduced.
      ctx.rings.spawn(
        ev.pos.x,
        ev.pos.y,
        ev.pos.z,
        up.x,
        up.y,
        up.z,
        1.5,
        13,
        2.2,
        0.5,
        0.6,
        color,
        0.95,
        0,
        0,
        0,
        ctx.reducedMotion ? 0 : 0.2,
      );
      // What it leaves: a disc of frost with a bright lip that fades over two seconds.
      ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 5.2, 5.6, 0.6, 0.45, 2, ICE, 0.85, 0, 0, 0.45);
      ctx.rings.spawn(ev.pos.x, ev.pos.y, ev.pos.z, up.x, up.y, up.z, 3.2, 3.5, 0.5, 0.3, 1.6, WHITE, 0.7, 14, 0.4);
      groundRing(ctx, PUFF, ev.pos, up, 8, 10, 13, ctx.dust, ICE);
      // The closer the local kart, the harder the flash; far away it is barely a flicker.
      const me = world.karts[localKart];
      const near = me ? 1 - Math.min(1, distance(me.pos, ev.pos) / 90) : 0.5;
      ctx.overlay.flashScreen(ICE, 0.08 + 0.3 * near, 0.3);
      return;
    }
    case 'geyser': {
      const f =
        world.track.features.find((x) => x.id === ev.feature && x.type === 'geyser') ??
        world.track.features[ev.feature];
      if (!f || f.type !== 'geyser') return;
      world.track.toWorld(f.ribbon, f.s, f.d, 0.1, at);
      copy(up, world.track.frameAt(f.ribbon, f.s, frame).n);
      // A tapered column with bands climbing it, a mushroom cap of puffs where it tops out,
      // a few fat drops, and a splash ring at its foot.
      ctx.sprites.setUp(up.x, up.y, up.z);
      ctx.sprites.spawn(COLUMN, at.x, at.y, at.z, up.x * 0.75, up.y * 0.75, up.z * 0.75, GREEN, f.radius * 1.5);
      ctx.sprites.spawn(COLUMN, at.x, at.y, at.z, up.x * 0.6, up.y * 0.6, up.z * 0.6, WHITE, f.radius * 0.6);
      addScaled(tmp, at, up, 6.5);
      spray(ctx, PUFF, tmp, up, 9, 5, GREEN, up, 0.2, null, 1.3);
      spray(ctx, SPRAY, tmp, up, 8, 9, GREEN, up, 1);
      ctx.rings.spawn(at.x, at.y, at.z, up.x, up.y, up.z, f.radius * 0.4, f.radius * 1.6, 0.8, 0.25, 0.5, GREEN, 0.95);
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
      flash(ctx, at, k.up, 0.9, CYAN);
      spray(ctx, SPARKLE, at, k.up, 10, 5, ICE, k.up, 1.5);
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
          spray(ctx, SPARKLE, at, k.up, 6, 5, GOLD, k.up, 1, k.vel);
        }
        return;
      }
      if (ev.type === 'finalLap') return; // the lap event already fired the cannons this tick
      // The gate the kart has just crossed: a ring of light sweeps out across the road from
      // it, and a cannon on each side of the road fires paper and streamers over the track.
      const f = world.track.frameAt(k.at.ribbon, k.at.s, frame);
      const finish = ev.type === 'finish';
      const ahead = 24;
      const half = f.halfWidth;
      addScaled(at, k.pos, f.r, -k.at.d);
      addScaled(at, at, f.t, ahead);
      const hue = finish ? GOLD : CYAN;
      ctx.rings.spawn(
        at.x + f.n.x * 1.5,
        at.y + f.n.y * 1.5,
        at.z + f.n.z * 1.5,
        f.t.x,
        f.t.y,
        f.t.z,
        1.5,
        half + 1,
        2.4,
        0.8,
        0.7,
        hue,
        0.95,
      );
      ctx.rings.spawn(at.x, at.y, at.z, f.n.x, f.n.y, f.n.z, 1, half + 1, 2.0, 0.6, 0.7, hue, 0.8);
      const count = ctx.reducedMotion ? 8 : finish ? 46 : 18;
      for (let side = -1; side <= 1; side += 2) {
        addScaled(tmp, at, f.r, side * half);
        right.x = -f.r.x * side * 0.8 - f.t.x * 0.35;
        right.y = -f.r.y * side * 0.8 - f.t.y * 0.35;
        right.z = -f.r.z * side * 0.8 - f.t.z * 0.35;
        confetti(ctx, tmp, f.n, count, right);
        flash(ctx, tmp, f.n, 1.2, hue);
      }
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
