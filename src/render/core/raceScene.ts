/** The scene for one race: sky, lights, track, scenery, karts, effects and the camera rig. */
import { Color, DirectionalLight, FogExp2, HemisphereLight, Scene, type PerspectiveCamera } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { Quality } from '@/core/types';
import { CameraRig } from '../camera/rig';
import { createEffects, type Effects } from '../fx';
import { buildScenery, type Scenery } from '../scenery';
import { createTrackVisual, type TrackVisual } from '../track/trackMesh';
import { disposeTree } from './dispose';
import { createKartLayer, type KartLayer } from './kartLayer';
import { PALETTES } from './palette';
import { TIERS } from './quality';
import { createSky, type Sky } from './sky';

export interface SceneContent {
  readonly scene: Scene;
  readonly rig: CameraRig | null;
  handleEvents(events: readonly SimEvent[]): void;
  update(alpha: number, dt: number, camera: PerspectiveCamera): void;
  dispose(): void;
}

export interface RaceSceneOptions {
  track: TrackRuntime;
  world: IWorld;
  localKart: number;
  quality: Quality;
  reducedMotion: boolean;
}

export function createRaceScene(o: RaceSceneOptions): SceneContent {
  const { track, world, localKart, quality } = o;
  const pal = PALETTES[track.def.theme] ?? PALETTES.megacity;
  const scene = new Scene();

  const scenery: Scenery = buildScenery({ track, quality });
  // An empty scenery group means the theme's builder has not landed yet and its sky is a
  // generic default: keep the theme palette's own sky so the three worlds still look different.
  const themed = scenery.group.children.length > 0;
  const fogColor = themed ? scenery.sky.fog : pal.fog;
  scene.fog = new FogExp2(fogColor, themed ? scenery.sky.fogDensity : pal.fogDensity);
  scene.background = new Color(fogColor);
  const sky: Sky = createSky({
    top: themed ? scenery.sky.top : pal.skyTop,
    horizon: themed ? scenery.sky.horizon : pal.skyHorizon,
    bottom: themed ? scenery.sky.fog : pal.skyBottom,
    stars: pal.stars * TIERS[quality].stars,
  });

  const hemi = new HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  const sun = new DirectionalLight(pal.sun, pal.sunIntensity);
  sun.position.set(pal.sunDir[0], pal.sunDir[1], pal.sunDir[2]);

  const trackVisual: TrackVisual = createTrackVisual(track, pal, quality, {
    reducedMotion: o.reducedMotion,
    sky: themed ? { top: scenery.sky.top, horizon: scenery.sky.horizon } : undefined,
  });
  const karts: KartLayer = createKartLayer(world, localKart, quality);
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
      karts.update(world, alpha, dt, camera);
      rig.update(camera, world, localKart, karts.poses, dt);
      // Light comes from the camera's "above", not from world +Y: upside-down in a loop or inside
      // the ring, karts and walls are lit exactly as they are on a flat street.
      hemi.position.copy(camera.up);
      sun.position.set(pal.sunDir[0], 0, pal.sunDir[2]).addScaledVector(camera.up, pal.sunDir[1]);
      trackVisual.update(world, dt);
      scenery.update(world.time, dt, camera);
      effects.update(world, localKart, alpha, dt, camera);
      sky.follow(camera.position);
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
