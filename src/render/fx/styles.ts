/** The particle styles. Constants, so spawning a particle never allocates. */
import { SHAPE, type ParticleStyle } from './sprites';

function style(
  s: Partial<ParticleStyle> & Pick<ParticleStyle, 'shape' | 'life' | 'size0' | 'size1'>,
): ParticleStyle {
  return { add: 1, lifeVar: 0.3, alpha: 1, drag: 0, gravity: 0, stretch: 0, spin: 0, swell: 0, ...s };
}

/** Fat tapered spark that arcs and falls: wall scrapes, bumps, blasts. */
export const SPARK = style({
  shape: SHAPE.streak,
  life: 0.42,
  lifeVar: 0.4,
  size0: 0.15,
  size1: 0.04,
  drag: 1.6,
  gravity: 22,
  stretch: 0.06,
});
/** Drift spark: short-lived, so a trail ends a few metres behind the wheel that threw it. */
export const DRIFT_SPARK = style({
  shape: SHAPE.streak,
  life: 0.2,
  lifeVar: 0.3,
  size0: 0.4,
  size1: 0.04,
  drag: 2.5,
  gravity: 16,
  stretch: 0.055,
});
/** Slow glowing bead that drifts and dies. */
export const EMBER = style({
  shape: SHAPE.disc,
  life: 0.55,
  size0: 0.3,
  size1: 0.04,
  drag: 2.2,
  gravity: 3,
});
/** A pop of light that swells and is gone. */
export const FLASH = style({ shape: SHAPE.glow, life: 0.18, lifeVar: 0, size0: 1.0, size1: 2.6, alpha: 0.7 });
/** A dome of hot light standing on the road for a blink: the heart of a blast. */
export const DOME = style({ shape: SHAPE.disc, life: 0.16, lifeVar: 0, size0: 0.9, size1: 2.6, alpha: 0.95 });
/** Small toon puff kicked up by a wheel. */
export const DUST = style({
  shape: SHAPE.puff,
  add: 0,
  life: 0.5,
  size0: 0.3,
  size1: 1.0,
  alpha: 0.95,
  drag: 3,
  gravity: -0.8,
  swell: 1,
});
/** Dark smoke for explosions and stalls. */
export const SMOKE = style({
  shape: SHAPE.puff,
  add: 0,
  life: 0.9,
  size0: 0.6,
  size1: 2.0,
  alpha: 0.9,
  drag: 2.4,
  gravity: -1.6,
  swell: 1,
});
/** Four-point sparkle that tumbles away from a hit. */
export const STAR = style({
  shape: SHAPE.star,
  add: 0.35,
  life: 0.6,
  size0: 0.6,
  size1: 0.2,
  drag: 2.4,
  gravity: 7,
  spin: 3,
});
/** Confetti paper: tumbles and flutters down. */
export const CONFETTI = style({
  shape: SHAPE.square,
  add: 0,
  life: 2.6,
  lifeVar: 0.25,
  size0: 0.4,
  size1: 0.34,
  drag: 1.5,
  gravity: 5,
  spin: 6,
});
/** Small gem shard: the crumbs among the solid chunks of something that broke. */
export const SHARD = style({
  shape: SHAPE.shard,
  add: 0.3,
  life: 0.7,
  size0: 0.55,
  size1: 0.12,
  drag: 1.3,
  gravity: 15,
  spin: 8,
});
/** A trail segment left behind a projectile: barely moves, long for its speed. */
export const TRAIL = style({
  shape: SHAPE.streak,
  add: 0.6,
  life: 0.16,
  lifeVar: 0.1,
  size0: 0.6,
  size1: 0.1,
  stretch: 0.55,
});
/** Drift mark: a low glowing dash left on the road. */
export const SKID = style({
  shape: SHAPE.streak,
  life: 0.14,
  lifeVar: 0.05,
  size0: 0.42,
  size1: 0.08,
  alpha: 0.9,
  stretch: 1,
});
/** A tongue of flame torn off a thruster plume: short, fast, stretched along its flight. */
export const FLAME = style({
  shape: SHAPE.streak,
  life: 0.16,
  size0: 0.3,
  size1: 0.05,
  drag: 1.2,
  gravity: -2,
  stretch: 0.035,
});
/**
 * A streak of air rushing past a kart in a slipstream: a hair of light two or three pixels wide and
 * a couple of metres long (its speed times the stretch), faint, gone in a fifth of a second.
 */
export const WIND = style({
  shape: SHAPE.wisp,
  life: 0.2,
  lifeVar: 0.2,
  size0: 0.03,
  size1: 0.02,
  alpha: 0.35,
  stretch: 0.2,
});
/** The same on the tier without a glow pass: fewer of them, so each is a little stronger. */
export const WIND_LOW = style({ ...WIND, alpha: 0.5 });
/** A spark shaken loose from a boost flame: small, soft, drawn out along its flight, quickly gone. */
export const BOOST_SPARK = style({
  shape: SHAPE.wisp,
  life: 0.32,
  lifeVar: 0.25,
  size0: 0.12,
  size1: 0.05,
  drag: 1.2,
  gravity: -2,
  stretch: 0.022,
});
/** Rising sparkle inside a rescue beam or above a pickup. */
export const SPARKLE = style({
  shape: SHAPE.star,
  add: 1,
  life: 0.6,
  size0: 0.5,
  size1: 0.08,
  drag: 1,
  gravity: -5,
  spin: 3,
});
/** Geyser droplet: shoots up, hangs, falls. */
export const SPRAY = style({
  shape: SHAPE.disc,
  add: 0.6,
  life: 0.9,
  size0: 0.4,
  size1: 0.12,
  drag: 0.6,
  gravity: 16,
});
/** Cartoon cloud: landing puffs, off-road dust, blast smoke. Hard-edged, two-tone; it swells, then shrinks away. */
export const PUFF = style({
  shape: SHAPE.puff,
  add: 0,
  life: 0.45,
  lifeVar: 0.2,
  size0: 0.4,
  size1: 1.15,
  alpha: 0.9,
  drag: 3.4,
  gravity: -1.2,
  swell: 1,
});
/** The same cloud at half the size: what a landing or a hit throws up right beside a kart. */
export const PUFF_SMALL = style({ ...PUFF, size0: 0.22, size1: 0.6, life: 0.4 });
/** A fat ring of light that snaps outward and is gone: the "pop" of a hit or a pickup. */
export const RING_POP = style({
  shape: SHAPE.ring,
  life: 0.3,
  lifeVar: 0,
  size0: 0.9,
  size1: 3.2,
  alpha: 0.85,
});
/** A short forked arc thrown off by something electric. */
export const ARC = style({
  shape: SHAPE.zap,
  life: 0.22,
  lifeVar: 0.4,
  size0: 1.5,
  size1: 0.8,
  drag: 5,
  stretch: 0.13,
});
/** A sparkle that hangs in the air: drift charge, shield glints. */
export const TWINKLE = style({
  shape: SHAPE.star,
  add: 1,
  life: 0.4,
  size0: 0.42,
  size1: 0.06,
  drag: 3,
  gravity: -1,
  spin: 3,
});
/** Paper streamer: a curled ribbon that flutters down among the confetti. */
export const STREAMER = style({
  shape: SHAPE.ribbon,
  add: 0,
  life: 2.4,
  size0: 0.34,
  size1: 0.3,
  drag: 1.7,
  gravity: 4.5,
  stretch: 0.16,
  spin: 5,
});
/** A column of light or water standing where it was born: geyser, flash column. */
export const COLUMN = style({
  shape: SHAPE.column,
  life: 0.5,
  lifeVar: 0,
  size0: 1.6,
  size1: 0.5,
  alpha: 0.95,
  stretch: 10,
});
