/**
 * What each quality tier pays for the sky, and the clockwork behind its timed events.
 * Pure data and arithmetic (no Three.js, no DOM) so it is unit-tested in Node.
 */
import type { Quality, ThemeId } from '@/core/types';
import { hash2 } from './random';

export type SkyTheme = ThemeId | 'menu';

export interface SkyTier {
  /** Edge of one face of the painted cube map, in pixels. */
  faceSize: number;
  /** Twinkling star points drawn on top of the painting (megacity / orbital / alien / menu). */
  stars: Record<SkyTheme, number>;
  /** Aurora curtains drawn live (alien), two texture taps each. */
  auroraCurtains: number;
  /** Texture taps of the scrolling cloud layer (megacity) and of the mist (alien). */
  cloudTaps: number;
  /** Floating spores around the camera (alien). */
  spores: number;
  /** Searchlight beams on the horizon (megacity). */
  beams: number;
  /** Lens-flare ghosts lined up through the screen centre (orbital). */
  flareGhosts: number;
  /** Diffraction spikes on the sun and the brightest stars. */
  spikes: boolean;
}

export const SKY_TIERS: Record<Quality, SkyTier> = {
  low: {
    faceSize: 256,
    stars: { megacity: 90, orbital: 700, alien: 320, menu: 500 },
    auroraCurtains: 1,
    cloudTaps: 1,
    spores: 40,
    beams: 3,
    flareGhosts: 3,
    spikes: false,
  },
  medium: {
    faceSize: 512,
    stars: { megacity: 160, orbital: 1100, alien: 520, menu: 800 },
    auroraCurtains: 2,
    cloudTaps: 2,
    spores: 90,
    beams: 5,
    flareGhosts: 5,
    spikes: true,
  },
  high: {
    faceSize: 1024,
    stars: { megacity: 260, orbital: 2400, alien: 1000, menu: 1600 },
    auroraCurtains: 3,
    cloudTaps: 3,
    spores: 180,
    beams: 7,
    flareGhosts: 7,
    spikes: true,
  },
};

/**
 * The parts of a sky that something else in the game may already draw. The scenery owns celestial
 * bodies and everything with parallax near the track; whoever builds the scene leaves the
 * matching part of the painting out (`leaveOut` in the sky's options).
 */
export interface SkyParts {
  /** orbital, menu: the sun's disc, glare and spikes, and the lens-flare ghosts that go with it. */
  sun: boolean;
  /** megacity: both moons. alien: the moon. */
  moons: boolean;
  /** megacity: the far towers painted along the horizon. */
  skyline: boolean;
  /** megacity: street lights below the horizon. alien: glowing pools below it. */
  ground: boolean;
  /** alien: the far hills along the horizon. */
  hills: boolean;
  /** megacity: searchlight beams. */
  beams: boolean;
  /** alien: spores drifting round the camera. */
  spores: boolean;
}

export type SkyPart = keyof SkyParts;

export const ALL_SKY_PARTS: Readonly<SkyParts> = { sun: true, moons: true, skyline: true, ground: true, hills: true, beams: true, spores: true };

export function skyParts(leaveOut: readonly SkyPart[] = []): SkyParts {
  const parts: SkyParts = { ...ALL_SKY_PARTS };
  for (const part of leaveOut) parts[part] = false;
  return parts;
}

/**
 * Draw order of the sky's own layers, all in the opaque pass with the depth test off. The scenery
 * puts planets and suns at -9 and above, so everything painted sits behind them.
 */
export const SKY_ORDER = { dome: -20, stars: -19, beams: -18 } as const;

/** Fog colour per theme (sRGB hex): the painting is exactly this colour on its horizon line. */
export const SKY_HORIZON: Record<SkyTheme, number> = {
  megacity: 0x4a1f74,
  orbital: 0x03040c,
  alien: 0x176a68,
  menu: 0x07041a,
};

/** All animation repeats after this many seconds, so shader time never loses precision. */
export const TIME_WRAP = 1000;

/** Wraps a clock into [0, TIME_WRAP). */
export function wrapTime(t: number): number {
  const w = t % TIME_WRAP;
  return w < 0 ? w + TIME_WRAP : w;
}

/**
 * Fraction of a cycle for something that completes `cycles` whole turns per wrap period. Because
 * `cycles` is a whole number the motion is seamless when the clock wraps. Computed in double
 * precision here; shaders only ever receive the small result.
 */
export function cyclePhase(time: number, cycles: number): number {
  const p = (wrapTime(time) / TIME_WRAP) * Math.round(cycles);
  return p - Math.floor(p);
}

export interface SkyCost {
  /** Draw calls the sky adds to every frame (the worst case, with every timed event showing). */
  drawCalls: number;
  /** Texture samples per sky pixel in the dome shader. */
  domeTaps: number;
  /** Point sprites drawn (stars and spores). */
  points: number;
  /** Full-screen passes added: always none; the dome is the only thing that covers the screen. */
  fullScreenPasses: number;
  /** Memory of the painted cube map in bytes. */
  bakeBytes: number;
}

/** The per-frame budget of a sky, known without a GPU. */
export function skyCost(theme: SkyTheme, quality: Quality, reducedMotion = false, parts: SkyParts = ALL_SKY_PARTS): SkyCost {
  const tier = SKY_TIERS[quality];
  let drawCalls = 2; // dome + stars
  let domeTaps = 1; // the cube map
  let points = tier.stars[theme];
  if (theme === 'megacity') {
    if (parts.beams) drawCalls += 1;
    domeTaps += tier.cloudTaps; // clouds (the moons' two taps only inside their discs)
  } else if (theme === 'alien') {
    if (parts.spores) {
      drawCalls += 1;
      points += tier.spores;
    }
    domeTaps += 2 * tier.auroraCurtains + Math.min(2, tier.cloudTaps); // aurora + mist (the moon's two taps only inside its disc)
  } else {
    if (parts.sun) drawCalls += 1; // flare ghosts
    if (theme === 'orbital' && !reducedMotion) drawCalls += 1; // shooting star, while one is in flight
  }
  return { drawCalls, domeTaps, points, fullScreenPasses: 0, bakeBytes: 6 * tier.faceSize * tier.faceSize * 4 };
}

// ---- timed events ---------------------------------------------------------------------------------

export interface Lightning {
  /** 0 when the sky is quiet; at most `LIGHTNING_PEAK` at the height of a flash. */
  intensity: number;
  /** Where in the clouds: azimuth in radians and elevation as sin(angle). */
  azimuth: number;
  height: number;
}

export const LIGHTNING_SLOT = 6;
export const LIGHTNING_PEAK = 0.55;

/** A soft double pulse: up in a tenth of a second, a second weaker beat, gone in under a second. */
export function lightningEnvelope(t: number): number {
  if (t <= 0 || t >= 0.9) return 0;
  const beat = (at: number, rise: number, fall: number): number => {
    const u = t - at;
    if (u <= 0) return 0;
    return u < rise ? u / rise : Math.exp(-(u - rise) / fall);
  };
  const tail = 1 - Math.min(1, Math.max(0, (t - 0.7) / 0.2));
  return Math.min(1, beat(0, 0.1, 0.16) + 0.6 * beat(0.26, 0.08, 0.14)) * tail;
}

/** Distant lightning at `time` (wrapped seconds). Writes into `out` and returns it: no allocation. */
export function lightningAt(time: number, seed: number, out: Lightning): Lightning {
  const slot = Math.floor(time / LIGHTNING_SLOT);
  out.intensity = 0;
  if (hash2(seed, slot * 4 + 1) < 0.6) {
    const start = 0.5 + hash2(seed, slot * 4 + 2) * (LIGHTNING_SLOT - 1.6);
    out.intensity = LIGHTNING_PEAK * lightningEnvelope(time - slot * LIGHTNING_SLOT - start);
  }
  out.azimuth = hash2(seed, slot * 4 + 3) * Math.PI * 2;
  out.height = 0.1 + 0.22 * hash2(seed, slot * 4 + 4);
  return out;
}

export interface ShootingStar {
  /** False between shooting stars. */
  active: boolean;
  /** 0..1 along its path. */
  progress: number;
  /** Unit start direction and unit travel tangent. */
  from: [number, number, number];
  along: [number, number, number];
}

export const SHOOTING_SLOT = 8;
export const SHOOTING_DURATION = 0.9;

/** The shooting star in flight at `time`, if any. Writes into `out`: no allocation. */
export function shootingStarAt(time: number, seed: number, out: ShootingStar): ShootingStar {
  const slot = Math.floor(time / SHOOTING_SLOT);
  const start = 0.4 + hash2(seed, slot * 8 + 11) * (SHOOTING_SLOT - SHOOTING_DURATION - 0.8);
  const t = (time - slot * SHOOTING_SLOT - start) / SHOOTING_DURATION;
  out.active = hash2(seed, slot * 8 + 12) < 0.75 && t > 0 && t < 1;
  out.progress = Math.min(1, Math.max(0, t));
  // a uniformly random direction, then any tangent to it
  const z = hash2(seed, slot * 8 + 13) * 2 - 1;
  const a = hash2(seed, slot * 8 + 14) * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  const fx = Math.cos(a) * r;
  const fy = z;
  const fz = Math.sin(a) * r;
  const b = hash2(seed, slot * 8 + 15) * Math.PI * 2;
  // two vectors perpendicular to `from`
  const ux = Math.abs(fy) < 0.9 ? -fz : 0;
  const uy = Math.abs(fy) < 0.9 ? 0 : fz;
  const uz = Math.abs(fy) < 0.9 ? fx : -fy;
  const ul = Math.hypot(ux, uy, uz) || 1;
  const u = [ux / ul, uy / ul, uz / ul] as const;
  const v = [fy * u[2] - fz * u[1], fz * u[0] - fx * u[2], fx * u[1] - fy * u[0]] as const;
  out.from[0] = fx;
  out.from[1] = fy;
  out.from[2] = fz;
  out.along[0] = Math.cos(b) * u[0] + Math.sin(b) * v[0];
  out.along[1] = Math.cos(b) * u[1] + Math.sin(b) * v[1];
  out.along[2] = Math.cos(b) * u[2] + Math.sin(b) * v[2];
  return out;
}

/** Star points are sized for a 540-pixel-high picture and scale with the drawing buffer. */
export function pointScale(drawingBufferHeight: number): number {
  return Math.min(4, Math.max(0.5, drawingBufferHeight / 540));
}
