/** The scene for one race: sky, lights, track, scenery, karts, effects and the camera rig. */
import { Color, DirectionalLight, FogExp2, HemisphereLight, Scene, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { Quality, ThemeId } from '@/core/types';
import { CameraRig } from '../camera/rig';
import { createEffects, type Effects } from '../fx';
import { buildScenery, type Scenery } from '../scenery';
import { createTrackVisual, type TrackVisual } from '../track/trackMesh';
import { disposeTree } from './dispose';
import { createKartLayer, type KartLayer } from './kartLayer';
import { PALETTES } from './palette';
import { createThemeSky, type SkyPart, type ThemeSky } from '../sky';

export interface SceneContent {
  readonly scene: Scene;
  readonly rig: CameraRig | null;
  handleEvents(events: readonly SimEvent[]): void;
  update(alpha: number, dt: number, camera: PerspectiveCamera): void;
  /** A lost WebGL context came back: repaint whatever was drawn once into a buffer. */
  restore?(): void;
  dispose(): void;
}

export interface RaceSceneOptions {
  track: TrackRuntime;
  world: IWorld;
  localKart: number;
  quality: Quality;
  reducedMotion: boolean;
  /** Paints the sky once at load. */
  renderer: WebGLRenderer;
}

/**
 * How the painted sky and the scenery share each world. The scenery owns celestial bodies and
 * everything with parallax near the track; the painting owns the far background. Where both
 * would draw the same thing, the painted one is left out here.
 */
interface SkyLook {
  leaveOut: readonly SkyPart[];
  brightness: number;
  /**
   * Multiplies the scenery's own fog density: those numbers were set against the old, darker fog
   * colours, and the fog now has the colour of the painted horizon.
   */
  fogScale: number;
  /** What the wet road and the glass mirror: the painting's colours overhead and at the horizon. */
  reflect: { top: number; horizon: number };
}

export const SKY_LOOKS: Record<ThemeId, SkyLook> = {
  // The scenery has its own ringed planet, searchlight pairs and real towers all the way out.
  megacity: { leaveOut: ['moons', 'beams', 'skyline', 'ground'], brightness: 1, fogScale: 0.85, reflect: { top: 0x0d1346, horizon: 0x6a2a8c } },
  // The scenery has the sun, the planet and the moon; the painting is nebulae, galaxy and stars.
  orbital: { leaveOut: ['sun'], brightness: 1, fogScale: 1, reflect: { top: 0x050818, horizon: 0x0c1836 } },
  // The scenery has the ringed planet, spores and the terrain out to the hills.
  alien: { leaveOut: ['moons', 'spores', 'hills', 'ground'], brightness: 0.85, fogScale: 1, reflect: { top: 0x3a2a9a, horizon: 0x1f8f96 } },
};

/** Builds the scene in one go. */
export function createRaceScene(o: RaceSceneOptions): SceneContent {
  const steps = raceSceneSteps(o);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * Builds the same scene a part at a time and calls `pause` between the parts. Building a world is
 * the longest stretch of work in the game; done in one piece it holds the page still long enough
 * for timers and network messages to pile up, and the other players' devices read that silence as
 * a dropped connection.
 */
export async function createRaceSceneInSteps(o: RaceSceneOptions, pause: () => Promise<void>): Promise<SceneContent> {
  const steps = raceSceneSteps(o);
  let step = steps.next();
  while (!step.done) {
    await pause();
    step = steps.next();
  }
  return step.value;
}

function* raceSceneSteps(o: RaceSceneOptions): Generator<void, SceneContent, void> {
  const { track, world, localKart, quality } = o;
  const pal = PALETTES[track.def.theme] ?? PALETTES.megacity;
  const scene = new Scene();

  const scenery: Scenery = buildScenery({ track, quality, reducedMotion: o.reducedMotion });
  yield;
  // An empty scenery group means the theme's builder has not landed: nothing to share the sky with.
  const themed = scenery.group.children.length > 0;
  const look = SKY_LOOKS[track.def.theme] ?? SKY_LOOKS.megacity;
  const sky: ThemeSky = createThemeSky(track.def.theme, {
    quality,
    renderer: o.renderer,
    reducedMotion: o.reducedMotion,
    seed: track.def.scenery.seed,
    leaveOut: themed ? look.leaveOut : [],
    brightness: look.brightness,
  });
  yield;
  // Fog and the clear colour are the painting's horizon, so the far road and scenery fade into the sky.
  scene.fog = new FogExp2(sky.horizon, themed ? scenery.sky.fogDensity * look.fogScale : pal.fogDensity);
  scene.background = new Color(sky.horizon);

  const hemi = new HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  const sun = new DirectionalLight(pal.sun, pal.sunIntensity);
  sun.position.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]);

  const trackVisual: TrackVisual = createTrackVisual(track, pal, quality, {
    reducedMotion: o.reducedMotion,
    sky: look.reflect,
  });
  yield;
  const karts: KartLayer = createKartLayer(world, localKart, quality, o.reducedMotion);
  yield;
  scene.add(sky.group, hemi, sun, trackVisual.group, scenery.group, karts.group);
  const effects: Effects = createEffects(scene, quality, o.reducedMotion);

  const rig = new CameraRig();
  rig.reducedMotion = o.reducedMotion;

  return {
    scene,
    rig,
    handleEvents(events) {
      for (const ev of events) {
        if (ev.type === 'hit' && ev.kart === localKart) rig.addTrauma(0.6);
        else if (ev.type === 'wallHit' && ev.kart === localKart) rig.addTrauma(0.3 * Math.min(1, Math.max(0.3, ev.strength)));
        else if (ev.type === 'cometImpact') rig.addTrauma(0.35);
        else if (ev.type === 'respawn' && ev.kart === rig.targetKart) rig.cut();
      }
      effects.handleEvents(events, world, localKart);
    },
    update(alpha, dt, camera) {
      karts.update(world, alpha, dt, camera, rig.targetKart >= 0 ? rig.targetKart : localKart);
      rig.update(camera, world, localKart, karts.poses, dt);
      // Light comes from the camera's "above", not from world +Y: upside-down in a loop or inside
      // the ring, karts and walls are lit exactly as they are on a flat street.
      hemi.position.copy(camera.up);
      sun.position.set(pal.sunDir[0], 0, pal.sunDir[2]).addScaledVector(camera.up, pal.sunDir[1]);
      trackVisual.update(world, dt);
      scenery.update(world.time, dt, camera);
      effects.update(world, localKart, alpha, dt, camera);
      sky.follow(camera.position);
      sky.update(dt);
    },
    restore() {
      sky.repaint();
    },
    dispose() {
      effects.dispose();
      karts.dispose();
      scenery.dispose();
      trackVisual.dispose();
      sky.dispose();
      hemi.dispose();
      sun.dispose();
      // anything the plug-in modules left behind
      disposeTree(scene);
      scene.clear();
    },
  };
}
