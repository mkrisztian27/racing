/** Menu backdrop: the chosen pilots idling on a neon launch pad under a slow camera orbit. */
import { Color, CylinderGeometry, DirectionalLight, FogExp2, HemisphereLight, Mesh, MeshBasicMaterial, MeshLambertMaterial, RingGeometry, Scene, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { neutralInput } from '@/core/input';
import type { KartState } from '@/core/sim';
import type { PilotId, Quality } from '@/core/types';
import { verticalFovFor } from '../camera/fov';
import { createKartVisual, type KartVisual } from '../karts';
import { disposeTree } from './dispose';
import { PALETTES } from './palette';
import type { SceneContent } from './raceScene';
import { createThemeSky } from '../sky';

export interface MenuEntry {
  pilot: PilotId;
  seat: number;
  name: string;
}

/** A kart standing still, for animating a model outside a race. */
export function idleKart(entry: MenuEntry, id: number, x: number, z: number): KartState {
  const v = (a: number, b: number, c: number) => ({ x: a, y: b, z: c });
  const at = { ribbon: 0, s: 0, d: 0, h: 0 };
  return {
    id,
    setup: { id, seat: entry.seat, name: entry.name, pilot: entry.pilot, human: true, entrant: `menu:${id}`, upgrades: [] },
    mods: { topSpeed: 1, accel: 1, turn: 1, weight: 1, driftCharge: 1, boostDuration: 1, spinDuration: 1, slipCharge: 1, offroadPenalty: 1, boxRadius: 1, itemRankShift: 0, startBoost: false, startShield: false, recycle: 0 },
    control: 'remote',
    pos: v(x, 0, z),
    vel: v(0, 0, 0),
    fwd: v(0, 0, -1),
    up: v(0, 1, 0),
    prevPos: v(x, 0, z),
    prevFwd: v(0, 0, -1),
    prevUp: v(0, 1, 0),
    at,
    grounded: true,
    airTime: 0,
    speed: 0,
    steer: 0,
    yawRate: 0,
    offroad: false,
    driftDir: 0,
    driftCharge: 0,
    driftTier: 0,
    hopT: 0,
    boostT: 0,
    boostMul: 1,
    spinT: 0,
    invulnT: 0,
    shieldT: 0,
    stallT: 0,
    warpT: 0,
    respawnT: 0,
    slipT: 0,
    trickArmed: false,
    item: 0,
    itemCount: 0,
    rouletteT: 0,
    progress: 0,
    maxProgress: 0,
    lap: 1,
    lapStartTime: 0,
    lastLapTime: 0,
    bestLapTime: 0,
    finished: false,
    finishTime: 0,
    rank: id + 1,
    wrongWay: false,
    lastSafe: { ...at },
    input: neutralInput(),
  };
}

const PAD_RADIUS = 9;

/** The home screen has a sky of its own: another seed and other gases than Halo Station's. */
const MENU_SKY_SEED = 0x5eed4e0;

export function createMenuScene(lineup: readonly MenuEntry[], quality: Quality, renderer: WebGLRenderer, reducedMotion: boolean): SceneContent {
  const pal = PALETTES.megacity;
  const scene = new Scene();
  const sky = createThemeSky('menu', { quality, renderer, reducedMotion, seed: MENU_SKY_SEED });
  scene.fog = new FogExp2(sky.horizon, 0.012);
  scene.background = new Color(sky.horizon);
  const hemi = new HemisphereLight(pal.hemiSky, pal.hemiGround, 1.6);
  const sun = new DirectionalLight(pal.sun, 1.8);
  sun.position.set(0.4, 0.9, 0.5);
  scene.add(sky.group, hemi, sun);

  // launch pad: a dark disc with concentric neon rings
  const deck = new Mesh(new CylinderGeometry(PAD_RADIUS, PAD_RADIUS * 0.82, 0.8, 40), new MeshLambertMaterial({ color: 0x232a5c }));
  deck.position.y = -0.4;
  scene.add(deck);
  const rings: Mesh[] = [];
  [
    [PAD_RADIUS - 0.5, PAD_RADIUS - 0.15, pal.glowR],
    [PAD_RADIUS * 0.62, PAD_RADIUS * 0.62 + 0.18, pal.glowL],
    [2.2, 2.4, pal.boost],
  ].forEach(([inner, outer, color]) => {
    const ring = new Mesh(new RingGeometry(inner, outer, 64), new MeshBasicMaterial({ color, toneMapped: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    rings.push(ring);
    scene.add(ring);
  });

  // pilots in an arc facing outward from the back of the pad, so the orbit shows every face
  const entries = lineup.slice(0, 8);
  const visuals: KartVisual[] = [];
  const states: KartState[] = [];
  entries.forEach((entry, i) => {
    const n = entries.length;
    const spread = Math.min(Math.PI * 1.5, 0.55 * n);
    const a = n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1);
    const radius = n === 1 ? 0 : Math.min(PAD_RADIUS - 2.6, 2.2 + n * 0.55);
    const x = Math.sin(a) * radius;
    const z = -Math.cos(a) * radius + (n === 1 ? 0 : radius * 0.35);
    const visual = createKartVisual(entry.pilot, entry.seat, quality);
    visual.object.position.set(x, 0, z);
    visual.object.rotation.y = -a + Math.PI; // nose toward the viewer's side of the pad
    scene.add(visual.object);
    visuals.push(visual);
    states.push(idleKart(entry, i, x, z));
  });

  let angle = 0.6;
  let time = 0;
  return {
    scene,
    rig: null,
    handleEvents() {},
    update(_alpha, dt, camera) {
      time += dt;
      angle += dt * 0.12;
      visuals.forEach((visual, i) => visual.update(states[i]!, dt, time));
      rings.forEach((ring, i) => ring.scale.setScalar(1 + 0.015 * Math.sin(time * 1.8 + i * 2)));
      // pull back in portrait so the whole pad stays in view
      const fov = verticalFovFor(50, camera.aspect);
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      const distance = camera.aspect < 1 ? 15 : 13;
      camera.position.set(Math.sin(angle) * distance, 4.6 + 0.4 * Math.sin(time * 0.3), Math.cos(angle) * distance);
      camera.up.set(0, 1, 0);
      camera.lookAt(0, 1, 0);
      sky.follow(camera.position);
      sky.update(dt);
    },
    restore() {
      sky.repaint();
    },
    dispose() {
      for (const v of visuals) v.dispose();
      sky.dispose();
      hemi.dispose();
      sun.dispose();
      disposeTree(scene);
      scene.clear();
    },
  };
}
