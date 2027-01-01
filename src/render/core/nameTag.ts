/** A floating name above a kart, in the player's seat colour. Drawn to a small canvas once. */
import { CanvasTexture, LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';

export interface NameTag {
  readonly sprite: Sprite;
  dispose(): void;
}

const FONT = '700 44px system-ui, "Segoe UI", Roboto, sans-serif';
const HEIGHT_PX = 64;
/** World height of the tag in metres. */
const HEIGHT_M = 0.8;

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
  sprite.scale.set((HEIGHT_M * width) / HEIGHT_PX, HEIGHT_M, 1);
  sprite.renderOrder = 8;
  return {
    sprite,
    dispose() {
      texture.dispose();
      material.dispose();
    },
  };
}
