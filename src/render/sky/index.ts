/**
 * The sky and the air of each world.
 *
 *   megacity  night over a lit city: magenta haze, clouds lit from below, two moons, searchlights,
 *             soft lightning far away
 *   orbital   deep space in every direction: nebulae, the galaxy edge-on, a sun with lens flares,
 *             shooting stars. No horizon and no "up": the track there runs round the inside of a ring
 *   alien     teal-to-violet dusk with aurora curtains, mist, a small moon and spores in the air
 *   menu      a calm orbital sky
 *
 * Each sky is painted ONCE at load into a cube map (`bake.ts`); every frame after that the dome
 * costs one cube lookup plus a few cheap layers chosen per quality tier (`config.ts`). Nothing is
 * allocated per frame, all animation repeats seamlessly every `TIME_WRAP` seconds, and the same
 * seed gives the same sky on every device.
 *
 * Brightness: the painting and the soft layers stay below 1. Only the sun, the moons' lit limbs,
 * the few "hero" stars, aurora cores and spores go above, so a bloom pass with threshold 1.0
 * catches those and leaves the rest of the sky alone.
 */
import { Color, Group, Vector2, type Vector3, type Vector4, type WebGLRenderer } from 'three';
import type { Quality } from '@/core/types';
import { bakeSky, type SkyRenderer } from './bake';
import { cyclePhase, lightningAt, pointScale, shootingStarAt, SKY_HORIZON, SKY_TIERS, skyCost, skyParts, TIME_WRAP, wrapTime, type Lightning, type ShootingStar, type SkyCost, type SkyPart, type SkyTheme } from './config';
import { createDome } from './dome';
import { SKY_ART } from './glsl';
import { createBeams, createFlares, createShootingStar, createSpores, type BeamUniforms, type FlareUniforms, type Layer, type ShootingUniforms, type SporeUniforms } from './layers';
import { acquireNoise, releaseNoise } from './noise';
import { createStars } from './stars';

export { ALL_SKY_PARTS, SKY_HORIZON, SKY_ORDER, SKY_TIERS, skyCost, skyParts, TIME_WRAP, type SkyCost, type SkyPart, type SkyParts, type SkyTheme, type SkyTier } from './config';
export type { SkyRenderer } from './bake';

export interface ThemeSky {
  readonly group: Group;
  /** Keeps the sky (and the spores) around the camera. Call every frame with the camera's position. */
  follow(position: Vector3): void;
  /** Advances the animation by `dt` real seconds. */
  update(dt: number): void;
  /** sRGB hex: use it for the fog so the road fades into the sky. */
  readonly horizon: number;
  dispose(): void;

  /** Milliseconds the one-off painting took (with `measure`, including the GPU's work). */
  readonly bakeMs: number;
  /** What this sky costs every frame. */
  readonly cost: SkyCost;
  /** Unit direction to the sun (orbital, menu) or the main moon: aim the key light from here. */
  readonly lightDirection: readonly [number, number, number];
  /** Paints the cube map again: call when a lost WebGL context has been restored. */
  repaint(): void;
  /** Jumps the animation clock (seconds), for previews and tests. */
  setTime(time: number): void;
  /** 0..1: scales the lens-flare ghosts; drive it towards 0 while the sun is hidden behind geometry. */
  setFlare(strength: number): void;
  /** Distant lightning intensity right now (megacity; always 0 with reduced motion). */
  readonly flash: number;
}

export interface ThemeSkyOptions {
  quality: Quality;
  renderer: WebGLRenderer | SkyRenderer;
  reducedMotion?: boolean;
  seed?: number;
  /** Wait for the GPU when timing the bake (previews). Off in the game: it would stall the load. */
  measure?: boolean;
  /**
   * Parts of the painting that something else in the scene already draws (the scenery's own sun,
   * planets, towers, terrain, searchlights or spores): they are compiled out, not hidden.
   */
  leaveOut?: readonly SkyPart[];
  /** Brightness of the painted dome, 1 as painted; `horizon` is dimmed with it. The star points are not affected. */
  brightness?: number;
}

export function createThemeSky(theme: SkyTheme, options: ThemeSkyOptions): ThemeSky {
  const { quality, renderer } = options;
  const reduced = options.reducedMotion === true;
  const seed = (options.seed ?? 20270101) >>> 0;
  const tier = SKY_TIERS[quality];
  const space = theme === 'orbital' || theme === 'menu';
  const parts = skyParts(options.leaveOut);

  const group = new Group();
  group.name = `sky-${theme}`;

  const noise = acquireNoise();
  const baked = bakeSky(renderer, {
    theme,
    faceSize: tier.faceSize,
    seed,
    noise,
    measure: options.measure === true,
    parts,
  });
  const dome = createDome(theme, tier, baked.target.texture, noise, parts);
  const brightness = Math.max(0, options.brightness ?? 1);
  dome.uniforms.uGain.value = brightness;
  // the fog colour is the painting's horizon as it is drawn, dimmed along with the dome
  const horizon = brightness === 1 ? SKY_HORIZON[theme] : new Color(SKY_HORIZON[theme]).multiplyScalar(brightness).getHex();
  const stars = createStars(theme, tier.stars[theme], seed, tier.spikes, theme === 'megacity' ? baked.target.texture : null);
  group.add(dome.mesh, stars.points);
  // gentle twinkle stays with reduced motion: slower and shallower
  stars.uniforms.uTwinkle.value = (theme === 'menu' ? 0.3 : theme === 'megacity' ? 0.55 : 0.45) * (reduced ? 0.4 : 1);
  stars.uniforms.uRate.value = reduced || theme === 'menu' ? 0.5 : 1;

  let beams: Layer<BeamUniforms> | null = null;
  let flares: Layer<FlareUniforms> | null = null;
  let shooting: Layer<ShootingUniforms> | null = null;
  let spores: Layer<SporeUniforms> | null = null;
  if (theme === 'megacity') {
    if (parts.beams) {
      beams = createBeams(tier.beams, seed);
      beams.uniforms.uRate.value = reduced ? 0.5 : 1;
      group.add(beams.object);
    }
  } else if (theme === 'alien') {
    if (parts.spores) {
      spores = createSpores(tier.spores, seed);
      group.add(spores.object);
    }
  } else {
    if (parts.sun) {
      flares = createFlares(tier.flareGhosts);
      group.add(flares.object);
    }
    if (theme === 'orbital' && !reduced) {
      shooting = createShootingStar();
      group.add(shooting.object);
    }
  }

  let time = 0;
  let flash = 0;
  let flare = 1;
  let disposed = false;
  const size = new Vector2();
  const lightning: Lightning = { intensity: 0, azimuth: 0, height: 0 };
  const star: ShootingStar = { active: false, progress: 0, from: [0, 0, -1], along: [1, 0, 0] };
  const scroll: Vector4 = dome.uniforms.uScroll.value;
  const event: Vector4 = dome.uniforms.uEvent.value;

  function apply(): void {
    const phase = time / TIME_WRAP;
    stars.uniforms.uPhase.value = phase;
    stars.uniforms.uScale.value = pointScale(renderer.getDrawingBufferSize(size).y);
    if (theme === 'megacity') {
      // clouds: whole turns of the noise texture per wrap, so the clock can wrap unseen
      scroll.set(cyclePhase(time, 2), cyclePhase(time, 1), cyclePhase(time, -3), cyclePhase(time, 2));
      flash = 0;
      if (!reduced) {
        lightningAt(time, seed, lightning);
        flash = lightning.intensity;
        const c = Math.sqrt(1 - lightning.height * lightning.height);
        event.set(Math.sin(lightning.azimuth) * c, lightning.height, -Math.cos(lightning.azimuth) * c, flash);
      } else {
        event.set(0, 1, 0, 0);
      }
      if (beams) beams.uniforms.uPhase.value = phase;
    } else if (theme === 'alien') {
      // xy: the aurora's slow travel; zw: the mist along the horizon
      scroll.set(cyclePhase(time, 6), cyclePhase(time, -4), cyclePhase(time, 5), cyclePhase(time, 1));
      if (spores) {
        spores.uniforms.uPhase.value = phase;
        spores.uniforms.uScale.value = stars.uniforms.uScale.value;
      }
    } else {
      event.set(theme === 'menu' ? 0.7 : 1, 0, 0, 0);
      if (flares) flares.uniforms.uStrength.value = flare * (theme === 'menu' ? 0.6 : 1);
      if (shooting) {
        shootingStarAt(time, seed, star);
        shooting.object.visible = star.active;
        if (star.active) {
          shooting.uniforms.uFrom.value.set(star.from[0], star.from[1], star.from[2]);
          shooting.uniforms.uAlong.value.set(star.along[0], star.along[1], star.along[2]);
          shooting.uniforms.uProgress.value = star.progress;
        }
      }
    }
  }
  apply();

  return {
    group,
    horizon,
    bakeMs: baked.ms,
    cost: skyCost(theme, quality, reduced, parts),
    lightDirection: space ? SKY_ART.orbitalSun : theme === 'alien' ? SKY_ART.alienMoon : SKY_ART.megacityMoon,
    get flash() {
      return flash;
    },
    follow(position) {
      group.position.copy(position);
    },
    update(dt) {
      if (disposed) return;
      if (dt > 0 && Number.isFinite(dt)) time = wrapTime(time + Math.min(dt, 0.25));
      apply();
    },
    setTime(t) {
      time = wrapTime(Number.isFinite(t) ? t : 0);
      apply();
    },
    repaint() {
      if (!disposed) baked.repaint();
    },
    setFlare(strength) {
      flare = Math.min(1, Math.max(0, strength));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      group.removeFromParent();
      dome.dispose();
      stars.dispose();
      beams?.dispose();
      flares?.dispose();
      shooting?.dispose();
      spores?.dispose();
      baked.dispose();
      releaseNoise();
    },
  };
}
