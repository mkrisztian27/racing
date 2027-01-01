/** A floating name above a kart, in the player's seat colour. Drawn to a small canvas once. */
import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';

export interface NameTag {
  readonly sprite: Sprite;
  /** Sizes the tag for a camera `distance` metres away; `opacity` 0..1 fades it (under the HUD). */
  fit(distance: number, fovDeg: number, opacity?: number): void;
  dispose(): void;
}

const FONT = '700 44px system-ui, "Segoe UI", Roboto, sans-serif';
const HEIGHT_PX = 64;
/** World height of the tag in metres. */
const HEIGHT_M = 0.8;
/** The tag is never taller than this share of the screen height, however close the kart is … */
export const TAG_MAX_SCREEN = 0.055;
/**
 * … and never smaller than this while it is shown, so a name forty metres ahead can still be
 * read: 24 px of plate on a 720 px laptop, 12 px on a phone held sideways.
 */
export const TAG_MIN_SCREEN = 0.034;

/**
 * How visible a tag is at a point of the screen (x, y in -1..1, y up): 1 in the open, fading to 0
 * under the HUD's corners (place and lap top left, map top right), the clock in the top middle
 * and the boost bar along the bottom. A name never sits on top of a readout.
 */
export function tagOpacityAt(x: number, y: number): number {
  const ramp = (v: number, from: number, to: number): number => Math.min(1, Math.max(0, (v - from) / (to - from)));
  const top = ramp(y, 0.56, 0.72) * Math.max(ramp(Math.abs(x), 0.6, 0.72), 1 - ramp(Math.abs(x), 0.16, 0.26));
  const bottom = ramp(-y, 0.74, 0.88);
  const side = ramp(Math.abs(x), 0.94, 1);
  return 1 - Math.max(top, bottom, side);
}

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
    width = Math.min(512, Math.ceil(ctx.measureText(name).width) + 44);
  }
  canvas.width = width;
  canvas.height = HEIGHT_PX;
  if (ctx) {
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    // A dark pill behind the name: it reads against neon, a white deck and glowing moss alike.
    const r = HEIGHT_PX / 2 - 3;
    ctx.fillStyle = 'rgba(6, 8, 24, 0.62)';
    ctx.beginPath();
    ctx.moveTo(3 + r, 3);
    ctx.arcTo(width - 3, 3, width - 3, HEIGHT_PX - 3, r);
    ctx.arcTo(width - 3, HEIGHT_PX - 3, 3, HEIGHT_PX - 3, r);
    ctx.arcTo(3, HEIGHT_PX - 3, 3, 3, r);
    ctx.arcTo(3, 3, width - 3, 3, r);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(6, 8, 24, 0.95)';
    // fillText draws text only: a name can never inject markup here
    ctx.strokeText(name, width / 2, HEIGHT_PX / 2 + 2, width - 28);
    ctx.fillStyle = color;
    ctx.fillText(name, width / 2, HEIGHT_PX / 2 + 2, width - 28);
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
    fit(distance, fovDeg, opacity = 1) {
      const h = HEIGHT_M * tagScale(distance, fovDeg);
      sprite.scale.set(h * aspect, h, 1);
      material.opacity = opacity;
    },
    dispose() {
      texture.dispose();
      material.dispose();
    },
  };
}
