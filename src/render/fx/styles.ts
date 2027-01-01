/** The particle styles. Constants, so spawning a particle never allocates. */
import { SHAPE, type ParticleStyle } from './sprites';

function style(
  s: Partial<ParticleStyle> & Pick<ParticleStyle, 'shape' | 'life' | 'size0' | 'size1'>,
): ParticleStyle {
  return { add: 1, lifeVar: 0.3, alpha: 1, drag: 0, gravity: 0, stretch: 0, spin: 0, ...s };
}

/** Fast streak that arcs and falls: wall scrapes, bumps, drift sparks. */
export const SPARK = style({
  shape: SHAPE.streak,
  life: 0.5,
  lifeVar: 0.45,
  size0: 0.24,
  size1: 0.06,
  drag: 1.4,
  gravity: 20,
  stretch: 0.075,
});
/** Slow glowing dot that drifts and dies. */
export const EMBER = style({
  shape: SHAPE.glow,
  life: 0.65,
  size0: 0.55,
  size1: 0.08,
  drag: 2.2,
  gravity: 3,
});
/** A pop of light that swells and is gone. */
export const FLASH = style({ shape: SHAPE.glow, life: 0.2, lifeVar: 0, size0: 1.2, size1: 3.2, alpha: 0.9 });
/** Pale puff that spreads and lifts. */
export const DUST = style({
  shape: SHAPE.smoke,
  add: 0,
  life: 0.7,
  size0: 0.5,
  size1: 1.7,
  alpha: 0.32,
  drag: 3,
  gravity: -0.8,
});
/** Dark smoke for explosions and stalls. */
export const SMOKE = style({
  shape: SHAPE.smoke,
  add: 0,
  life: 1.0,
  size0: 0.8,
  size1: 2.6,
  alpha: 0.45,
  drag: 2.4,
  gravity: -1.6,
});
/** Cartoon star that tumbles away. */
export const STAR = style({
  shape: SHAPE.star,
  add: 0.35,
  life: 0.8,
  size0: 0.8,
  size1: 0.3,
  drag: 2.4,
  gravity: 7,
  spin: 7,
});
/** Paper square that flutters down. */
export const CONFETTI = style({
  shape: SHAPE.square,
  add: 0,
  life: 2.4,
  size0: 0.36,
  size1: 0.28,
  drag: 1.7,
  gravity: 5.5,
  spin: 9,
});
/** Spinning triangle: shield shards, item-box pieces. */
export const SHARD = style({
  shape: SHAPE.shard,
  add: 0.55,
  life: 0.8,
  size0: 0.7,
  size1: 0.25,
  drag: 1.3,
  gravity: 15,
  spin: 9,
});
/** A trail segment left behind a projectile: barely moves, long for its speed. */
export const TRAIL = style({
  shape: SHAPE.streak,
  life: 0.3,
  lifeVar: 0.1,
  size0: 0.55,
  size1: 0.05,
  stretch: 0.55,
});
/** Drift mark: a low glowing dash left on the road. */
export const SKID = style({
  shape: SHAPE.streak,
  life: 0.55,
  lifeVar: 0.1,
  size0: 0.4,
  size1: 0.16,
  alpha: 0.85,
  stretch: 1,
});
/** A tongue of flame torn off a thruster plume: short, fast, stretched along its flight. */
export const FLAME = style({
  shape: SHAPE.streak,
  life: 0.2,
  size0: 0.42,
  size1: 0.08,
  drag: 1.2,
  gravity: -2,
  stretch: 0.04,
});
/** Thin line of air rushing past. */
export const WIND = style({
  shape: SHAPE.streak,
  life: 0.4,
  lifeVar: 0.2,
  size0: 0.07,
  size1: 0.05,
  alpha: 0.55,
  stretch: 0.09,
});
/** Rising sparkle inside a rescue beam or above a pickup. */
export const SPARKLE = style({
  shape: SHAPE.star,
  add: 1,
  life: 0.6,
  size0: 0.3,
  size1: 0.05,
  drag: 1,
  gravity: -5,
  spin: 5,
});
/** Geyser spray: shoots up, hangs, falls. */
export const SPRAY = style({
  shape: SHAPE.disc,
  add: 0.8,
  life: 1.0,
  size0: 0.5,
  size1: 0.15,
  drag: 0.6,
  gravity: 16,
});
/** Cartoon cloud: landing puffs, off-road dust, skid smoke. Opaque, shaded, swells as it fades. */
export const PUFF = style({
  shape: SHAPE.puff,
  add: 0,
  life: 0.6,
  lifeVar: 0.25,
  size0: 0.6,
  size1: 2.1,
  alpha: 0.5,
  drag: 3.4,
  gravity: -1.2,
});
/** A ring of light that snaps outward and is gone: the "pop" of a pickup. */
export const RING_POP = style({
  shape: SHAPE.ring,
  life: 0.3,
  lifeVar: 0,
  size0: 0.9,
  size1: 3.6,
  alpha: 0.95,
});
/** A short jagged arc thrown off by something electric. */
export const ARC = style({
  shape: SHAPE.zap,
  life: 0.2,
  lifeVar: 0.4,
  size0: 0.9,
  size1: 0.5,
  drag: 5,
  stretch: 0.11,
});
/** A twinkle that hangs in the air: drift charge, shield glints. */
export const TWINKLE = style({
  shape: SHAPE.star,
  add: 1,
  life: 0.4,
  size0: 0.55,
  size1: 0.05,
  drag: 3,
  gravity: -1,
  spin: 6,
});
/** Paper streamer: a long ribbon that flutters down among the confetti. */
export const STREAMER = style({
  shape: SHAPE.streak,
  add: 0,
  life: 2.2,
  size0: 0.16,
  size1: 0.12,
  drag: 1.9,
  gravity: 5,
  stretch: 0.22,
});
