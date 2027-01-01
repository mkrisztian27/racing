/**
 * The renderer behind createRenderer(): owns the WebGL context, the quality tier and dynamic
 * resolution, and shows one scene at a time (the menu pad or a race).
 */
import { NeutralToneMapping, PerspectiveCamera, SRGBColorSpace, WebGLRenderer } from 'three';
import type { IWorld, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { PilotId } from '@/core/types';
import type { CameraMode, GameRenderer, RendererOptions, RenderStats } from '@/core/view';
import { BASE_FOV } from '../camera/fov';
import type { CameraRig } from '../camera/rig';
import { createBloom, type Bloom } from './bloom';
import { createMenuScene } from './menuScene';
import { QualityGovernor, pixelRatioFor } from './quality';
import { createRaceScene, type SceneContent } from './raceScene';

export interface RendererMemory {
  geometries: number;
  textures: number;
  programs: number;
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || (navigator.maxTouchPoints ?? 0) > 0;
}

export class NebulaRenderer implements GameRenderer {
  private readonly gl: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(BASE_FOV, 1, 0.3, 2000);
  private readonly touch = isTouchDevice();
  private readonly governor: QualityGovernor;
  private options: RendererOptions;
  private content: SceneContent | null = null;
  private bloom: Bloom | null = null;
  private mode: CameraMode = 'chase';
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private contextLost = false;
  private disposed = false;
  private fps = 60;
  private drawCalls = 0;
  private triangles = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: RendererOptions,
  ) {
    this.options = { ...options };
    this.governor = new QualityGovernor(options.quality, this.touch);
    // MSAA is cheap on desktop GPUs and expensive on phones, where the screen is dense anyway.
    this.gl = new WebGLRenderer({ canvas, antialias: !this.touch, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = NeutralToneMapping;
    this.gl.toneMappingExposure = 1.15;
    // Bloom draws several passes per frame; count them all and reset once per frame ourselves.
    this.gl.info.autoReset = false;
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.resize();
  }

  setOptions(options: Partial<RendererOptions>): void {
    const before = this.options;
    this.options = { ...before, ...options };
    if (this.options.quality !== before.quality) {
      this.governor.setChoice(this.options.quality, this.touch);
      this.applyResolution();
    }
    if (this.content?.rig) this.content.rig.reducedMotion = this.options.reducedMotion;
  }

  resize(): void {
    // clientWidth is 0 while the canvas is hidden; keep the last good size then
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0) {
      this.width = w;
      this.height = h;
    }
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.applyResolution();
  }

  showMenu(lineup: { pilot: PilotId; seat: number; name: string }[]): void {
    this.setContent(createMenuScene(lineup, this.governor.quality));
  }

  async loadRace(track: TrackRuntime, world: IWorld, localKart: number): Promise<void> {
    const content = createRaceScene({ track, world, localKart, quality: this.governor.quality, reducedMotion: this.options.reducedMotion });
    content.rig?.setMode(this.mode);
    this.setContent(content);
    if (!this.contextLost) {
      // Compile every shader now so the first racing frame does not hitch.
      content.update(0, 0, this.camera);
      this.gl.compile(content.scene, this.camera);
    }
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode;
    this.content?.rig?.setMode(mode);
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (events.length > 0) this.content?.handleEvents(events);
  }

  render(alpha: number, dt: number): void {
    if (this.disposed || this.contextLost) return;
    if (dt > 0 && dt < 1) this.fps += (1 / dt - this.fps) * 0.05;
    if (this.governor.frame(dt)) this.applyResolution();
    const content = this.content;
    if (!content) return;
    if (this.canvas.clientWidth > 0 && (this.canvas.clientWidth !== this.width || this.canvas.clientHeight !== this.height)) this.resize();
    content.update(alpha, dt, this.camera);
    this.gl.info.reset();
    if (this.bloom) this.bloom.render(content.scene, this.camera, dt);
    else this.gl.render(content.scene, this.camera);
    this.drawCalls = this.gl.info.render.calls;
    this.triangles = this.gl.info.render.triangles;
  }

  stats(): RenderStats {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return { fps: this.fps, drawCalls: this.drawCalls, triangles: this.triangles, quality: this.governor.quality, resolutionScale: this.pixelRatio / dpr };
  }

  /** GPU objects currently alive; returns to its baseline when a scene is disposed. */
  memory(): RendererMemory {
    const { memory, programs } = this.gl.info;
    return { geometries: memory.geometries, textures: memory.textures, programs: programs?.length ?? 0 };
  }

  view(): { camera: PerspectiveCamera; rig: CameraRig | null } {
    return { camera: this.camera, rig: this.content?.rig ?? null };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.setContent(null);
    this.bloom?.dispose();
    this.bloom = null;
    this.gl.dispose();
  }

  private setContent(content: SceneContent | null): void {
    this.content?.dispose();
    this.content = content;
    // a new race may start on a different tier than the last one ended on
    this.applyResolution();
  }

  private applyResolution(): void {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    this.pixelRatio = pixelRatioFor(dpr, this.governor.dynamic ? this.governor.scale : this.governor.settings.startScale);
    this.gl.setPixelRatio(this.pixelRatio);
    this.gl.setSize(this.width, this.height, false);
    const wantBloom = this.governor.settings.bloom && !this.contextLost;
    if (wantBloom && !this.bloom) this.bloom = createBloom(this.gl, this.width, this.height, this.pixelRatio);
    else if (!wantBloom && this.bloom) {
      this.bloom.dispose();
      this.bloom = null;
    }
    this.bloom?.setSize(this.width, this.height, this.pixelRatio);
  }

  private readonly onContextLost = (event: Event): void => {
    // preventDefault tells the browser we want the context back
    event.preventDefault();
    this.contextLost = true;
  };

  private readonly onContextRestored = (): void => {
    // Three.js re-uploads geometry, textures and programs lazily; only our own buffers need rebuilding.
    this.contextLost = false;
    this.bloom?.dispose();
    this.bloom = null;
    this.applyResolution();
  };
}

/** Stands in when WebGL is unavailable, so the rest of the game keeps working without a picture. */
class NullRenderer implements GameRenderer {
  setOptions(): void {}
  resize(): void {}
  showMenu(): void {}
  async loadRace(): Promise<void> {}
  setCamera(): void {}
  handleEvents(): void {}
  render(): void {}
  stats(): RenderStats {
    return { fps: 0, drawCalls: 0, triangles: 0, quality: 'low', resolutionScale: 0 };
  }
  dispose(): void {}
}

export function createNebulaRenderer(canvas: HTMLCanvasElement, options: RendererOptions): GameRenderer {
  try {
    return new NebulaRenderer(canvas, options);
  } catch (error) {
    console.warn('WebGL is not available; the game will run without 3D graphics.', error);
    return new NullRenderer();
  }
}

/** Debug / test helper: the live camera and the race camera rig (null outside a race or for the fallback). */
export function rendererView(renderer: GameRenderer): { camera: PerspectiveCamera; rig: CameraRig | null } | null {
  return renderer instanceof NebulaRenderer ? renderer.view() : null;
}

/** Debug / test helper: GPU object counts of a renderer made by createRenderer (null for the fallback). */
export function rendererMemory(renderer: GameRenderer): RendererMemory | null {
  return renderer instanceof NebulaRenderer ? renderer.memory() : null;
}
