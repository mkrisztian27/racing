/** Layout maths for the minimap. Pure, so it runs in tests. */
import type { MinimapDot } from '@/core/app';

export interface Fit {
  /** Canvas pixels per unit of the minimap's [0,1] space. */
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Scale and offset that centre the outlines in a square canvas of `size` pixels with `margin`
 * pixels free all round (dots on the outermost corner still fit).
 */
export function fitOutline(outlines: readonly Float32Array[], size: number, margin: number): Fit {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const outline of outlines) {
    for (let i = 0; i + 1 < outline.length; i += 2) {
      const x = outline[i] as number;
      const y = outline[i + 1] as number;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!(maxX >= minX) || !(maxY >= minY)) {
    minX = 0;
    minY = 0;
    maxX = 1;
    maxY = 1;
  }
  const room = Math.max(1, size - margin * 2);
  const scale = room / Math.max(maxX - minX, maxY - minY, 1e-6);
  return {
    scale,
    offsetX: (size - (maxX - minX) * scale) / 2 - minX * scale,
    offsetY: (size - (maxY - minY) * scale) / 2 - minY * scale,
  };
}

/**
 * A string that changes only when the dots would be drawn differently on a canvas of `size`
 * pixels: positions are compared at half-pixel steps. Lets the HUD skip redundant redraws.
 */
export function dotsKey(dots: readonly MinimapDot[], size: number): string {
  let key = '';
  const steps = size * 2;
  for (const dot of dots) {
    key += `${dot.seat}${dot.me ? 'm' : dot.human ? 'h' : 'c'}${Math.round(dot.x * steps)},${Math.round(dot.y * steps)};`;
  }
  return key;
}
