/**
 * Rendering entry point. The renderer lives in core/ (context, quality, scenes), track/ (meshes
 * generated from the ribbons) and camera/; karts, effects and scenery plug in from their folders.
 */
import type { GameRenderer, RendererOptions } from '@/core/view';
import { createNebulaRenderer } from './core/renderer';

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions): GameRenderer {
  return createNebulaRenderer(canvas, options);
}
