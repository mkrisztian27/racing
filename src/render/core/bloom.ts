/**
 * Bloom for the High tier: the scene is drawn into an off-screen buffer, its brightest parts are
 * blurred at half resolution and added back. Only neon (drawn brighter than 1) crosses the
 * threshold, so the glow stays on the lights instead of washing out the whole picture.
 */
import { HalfFloatType, Vector2, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface Bloom {
  setSize(width: number, height: number, pixelRatio: number): void;
  render(scene: Scene, camera: Camera, dt: number): void;
  dispose(): void;
}

export function createBloom(renderer: WebGLRenderer, width: number, height: number, pixelRatio: number): Bloom {
  const target = new WebGLRenderTarget(Math.max(1, Math.round(width * pixelRatio)), Math.max(1, Math.round(height * pixelRatio)), { type: HalfFloatType, samples: 2 });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(null as unknown as Scene, null as unknown as Camera);
  // UnrealBloomPass blurs a mip chain that starts at half the size it is given.
  const bloomPass = new UnrealBloomPass(new Vector2(width, height), 0.5, 0.5, 1.0);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);
  return {
    setSize(w, h, ratio) {
      composer.setPixelRatio(ratio);
      composer.setSize(w, h);
    },
    render(scene, camera, dt) {
      renderPass.scene = scene;
      renderPass.camera = camera;
      composer.render(dt);
    },
    dispose() {
      bloomPass.dispose();
      outputPass.dispose();
      composer.dispose();
      target.dispose();
    },
  };
}
