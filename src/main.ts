// PLACEHOLDER. This file only proves that the pipeline works end to end (TypeScript → Vite → Three.js → WebGL2
// on a phone or a laptop). The real entry point replaces it; nothing here is game code.

import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  TorusKnotGeometry,
  WebGLRenderer,
} from 'three';
import { GAME_TITLE } from '@/config';

/** Test hook read by the browser tests (design §7.4). The game extends it later. */
interface TestHook {
  phase: string;
  /** Frames per second, measured over the last half second. */
  fps: number;
  webgl2: boolean;
}

declare global {
  interface Window {
    __nd: TestHook;
  }
}

const BACKGROUND = 0x070a1a;
const MAX_PIXEL_RATIO = 2;
const CAMERA_DISTANCE = 6;

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const ui = document.querySelector<HTMLElement>('#ui')!;

const hook: TestHook = { phase: 'boot', fps: 0, webgl2: false };
window.__nd = hook;

function showNote(text: string, place: 'bottom' | 'middle'): void {
  const note = document.createElement('p');
  note.textContent = text;
  note.style.cssText =
    'position:absolute;left:0;right:0;margin:0;padding:0 24px;text-align:center;' +
    'font-size:14px;letter-spacing:0.04em;opacity:0.8;' +
    (place === 'bottom' ? 'bottom:calc(var(--safe-bottom) + 20px);' : 'top:50%;transform:translateY(-50%);');
  ui.replaceChildren(note);
}

function createRenderer(): WebGLRenderer | null {
  try {
    return new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null; // no WebGL2 on this device, or the browser refused to create a context
  }
}

function start(renderer: WebGLRenderer): void {
  const gl = renderer.getContext();
  hook.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

  const scene = new Scene();
  scene.background = new Color(BACKGROUND);

  const camera = new PerspectiveCamera(50, 1, 0.1, 100);

  const knot = new Mesh(
    new TorusKnotGeometry(1.15, 0.36, 220, 32),
    new MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.35, emissive: 0x2a0a66 }),
  );
  scene.add(knot);

  // Neon look: cyan from one side, magenta from the other, a little sky light in between.
  const cyan = new DirectionalLight(0x29e6ff, 3);
  cyan.position.set(3, 2, 4);
  const magenta = new DirectionalLight(0xff3df2, 3);
  magenta.position.set(-3, -2, 2);
  scene.add(cyan, magenta, new HemisphereLight(0x9fd8ff, 0x1a0633, 0.5));

  // The drawing buffer follows the canvas's CSS size. It is checked every frame rather than on `resize`
  // events: that also covers turning the phone, mobile toolbars sliding away and the window moving to a
  // screen with another pixel ratio, none of which reliably fire `resize` once the final size is known.
  let width = 0;
  let height = 0;
  let pixelRatio = 0;
  function fitToCanvas(): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const pr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    if (w === 0 || h === 0 || (w === width && h === height && pr === pixelRatio)) return;
    width = w;
    height = h;
    pixelRatio = pr;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false); // false: the stylesheet sizes the canvas, not the renderer
    camera.aspect = w / h;
    camera.position.z = CAMERA_DISTANCE / Math.min(1, camera.aspect); // step back in portrait so the knot fits
    camera.updateProjectionMatrix();
  }

  let frames = 0;
  let windowStart = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    frames += 1;
    if (now - windowStart >= 500) {
      hook.fps = Math.round((frames * 1000) / (now - windowStart));
      frames = 0;
      windowStart = now;
    }

    fitToCanvas();
    const seconds = now / 1000;
    knot.rotation.set(seconds * 0.4, seconds * 0.6, 0);
    renderer.render(scene, camera);
  });

  showNote(`${GAME_TITLE} — under construction`, 'bottom');
}

const renderer = createRenderer();
if (renderer) {
  start(renderer);
} else {
  showNote(
    `${GAME_TITLE} needs WebGL 2, and this browser could not start it. ` +
      'Try updating your browser, or open the link in Chrome, Safari, Firefox or Edge.',
    'middle',
  );
}
