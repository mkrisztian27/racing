/** A floating name above a kart, in the player's seat colour. Drawn to a small canvas once. */
import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';

export interface NameTag {
  readonly sprite: Sprite;
  /** Sizes the tag for a camera `distance` metres away. */
  fit(distance: number, fovDeg: number): void;
  dispose(): void;
}

const FONT = '700 44px system-ui, "Segoe UI", Roboto, sans-serif';
const HEIGHT_PX = 64;
/** World height of the tag in metres. */
const HEIGHT_M = 0.8;
/** The tag is never taller than this share of the screen height, however close the kart is … */
export const TAG_MAX_SCREEN = 0.05;
/** … and never smaller than this while it is shown, so a name far ahead can still be read. */
export const TAG_MIN_SCREEN = 0.022;

/**
 * Factor for the tag's size at `distance` metres from a camera with the given vertical field of
 * view: 1 in the middle distance, below 1 close up (a kart right in front of the camera would
 * otherwise carry a name as tall as the screen), above 1 far away.
 */
export function tagScale(distance: number, fovDeg: number): number {
  const d = Math.max(0.05, distance);
  const screen = HEIGHT_M / (2 * d * Math.tan((fovDeg * Math.PI) / 360));
  if (screen > TAG_MAX_SCREEN) return TAG_MAX_SCREEN / screen;
  if (screen < TAG_MIN_SCREEN) return TAG_MIN_SCREEN / screen;
  return 1;
}

export function createNameTag(name: string, color: string): NameTag {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let width = 128;
  if (ctx) {
    ctx.font = FONT;
    width = Math.min(512, Math.ceil(ctx.measureText(name).width) + 36);
  }
  canvas.width = width;
  canvas.height = HEIGHT_PX;
  if (ctx) {
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(6, 8, 24, 0.9)';
    // fillText draws text only: a name can never inject markup here
    ctx.strokeText(name, width / 2, HEIGHT_PX / 2 + 2, width - 16);
    ctx.fillStyle = color;
    ctx.fillText(name, width / 2, HEIGHT_PX / 2 + 2, width - 16);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  const material = new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  const sprite = new Sprite(material);
  const aspect = width / HEIGHT_PX;
  sprite.scale.set(HEIGHT_M * aspect, HEIGHT_M, 1);
  sprite.renderOrder = 8;
  return {
    sprite,
    fit(distance, fovDeg) {
      const h = HEIGHT_M * tagScale(distance, fovDeg);
      sprite.scale.set(h * aspect, h, 1);
    },
    dispose() {
      texture.dispose();
      material.dispose();
    },
  };
}
