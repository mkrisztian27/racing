/**
 * The 3D picture behind the home screen, the setup screen and the lobby (see stage.ts for what
 * is in it, layout.ts for where the racers stand on the screen).
 *
 * The renderer asks for a new menu scene every time the line-up changes and disposes the one
 * before. The stage itself is shared: the new scene takes it over from the old one and only the
 * karts that changed are rebuilt. It is freed when the last scene using it is disposed, that is
 * when a race replaces the menus.
 */
import type { WebGLRenderer } from 'three';
import type { Quality } from '@/core/types';
import type { SceneContent } from '../core/raceScene';
import type { MenuEntry } from './idle';
import { MenuStage } from './stage';

export { idleKart, type MenuEntry } from './idle';
export { setMenuClock, setMenuRoom, type MenuRoom } from './stage';
export type { FreeRect } from './layout';

const stages = new WeakMap<WebGLRenderer, MenuStage>();

export function createMenuScene(lineup: readonly MenuEntry[], quality: Quality, renderer: WebGLRenderer, reducedMotion: boolean): SceneContent {
  let stage = stages.get(renderer);
  if (!stage || !stage.alive || stage.quality !== quality || stage.reducedMotion !== reducedMotion) {
    // (an old stage of another tier is freed by the scene that still holds it)
    stage = new MenuStage(renderer, quality, reducedMotion);
    stages.set(renderer, stage);
  }
  const mine = stage;
  mine.retain();
  mine.setLineup(lineup);
  let released = false;
  return {
    scene: mine.scene,
    rig: null,
    handleEvents() {},
    update(_alpha, dt, camera) {
      mine.update(dt, camera);
    },
    restore() {
      mine.restore();
    },
    dispose() {
      if (released) return;
      released = true;
      mine.release();
    },
  };
}
