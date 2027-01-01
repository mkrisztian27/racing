/**
 * Dev page for the picture behind the menus: the real renderer showing the real menu scene, with
 * switches for the number of racers, the tier, reduced motion and the screen size, and stand-ins
 * for the menus so that one can see what they cover. Serve the repository root with Vite and open
 * /tools/menu-preview/index.html (see e2e/menu-shots.cjs).
 *
 *   ?n=1..8            racers in the line-up (1 is the home screen, more is a lobby)
 *   &quality=low|medium|high
 *   &size=1280x720     the screen (960x540, 750x340, 390x664 ...); "fit" fills the window
 *   &calm=1            reduced motion
 *   &ui=0              hide the stand-ins for the menus
 *   &pilot=rook        the first racer's pilot
 *   &t=12              the stage's clock starts this many seconds in (the same picture every time)
 *   &screen=lobby      what the menus would say: the line-up is a room's, even with one racer
 *   &free=672,445,1280,720   ... and the room they leave for the racers (left, top, right, bottom, CSS px)
 *
 * window.__menuPreview = { ready, stats(), pause(), lineup(n, pilot), advance(seconds), memory() }.
 */
import { PILOT_IDS, type PilotId, type Quality } from '@/core/types';
import { createNebulaRenderer, rendererMemory } from '@/render/core/renderer';
import { setMenuClock, setMenuRoom } from '@/render/menu';
import { twoColumns } from '@/render/menu/layout';

interface Handle {
  ready: boolean;
  stats(): { calls: number; triangles: number; quality: string };
  memory(): { geometries: number; textures: number; programs: number } | null;
  pause(): void;
  lineup(n: number, pilot?: string): void;
  advance(seconds: number): void;
}
declare global {
  interface Window {
    __menuPreview?: Handle;
  }
}

const params = new URLSearchParams(location.search);
const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
  const value = params.get(name) as T | null;
  return value !== null && allowed.includes(value) ? value : fallback;
};
const SIZES = ['1280x720', '960x540', '750x340', '390x664', '1920x1080', '800x600', 'fit'] as const;
const quality = pick<Quality>('quality', ['low', 'medium', 'high'], 'medium');
const sizeName = params.get('size') ?? '1280x720';
const calm = params.get('calm') === '1';
const showUi = params.get('ui') !== '0';
let count = Math.max(1, Math.min(8, Number(params.get('n') ?? 1) | 0));
let firstPilot = pick<PilotId>('pilot', PILOT_IDS, 'blip');
const startAt = Number(params.get('t') ?? 0) || 0;

const frame = document.getElementById('frame') as HTMLDivElement;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const statsLine = document.getElementById('stats') as HTMLSpanElement;
const [w, h] = sizeName === 'fit' ? [window.innerWidth, window.innerHeight - 40] : sizeName.split('x').map(Number);
const width = Math.max(200, w || 1280);
const height = Math.max(160, h || 720);
frame.style.width = `${width}px`;
frame.style.height = `${height}px`;

// ---- the switches ------------------------------------------------------------------------------
function options(id: string, values: readonly string[], current: string, name: string): void {
  const select = document.getElementById(id) as HTMLSelectElement;
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    option.selected = value === current;
    select.append(option);
  }
  select.addEventListener('change', () => {
    params.set(name, select.value);
    location.search = params.toString();
  });
}
options('n', ['1', '2', '3', '4', '5', '6', '7', '8'], String(count), 'n');
options('quality', ['low', 'medium', 'high'], quality, 'quality');
options('size', SIZES, sizeName, 'size');
options('calm', ['0', '1'], calm ? '1' : '0', 'calm');
options('ui', ['1', '0'], showUi ? '1' : '0', 'ui');

// ---- stand-ins for the menus, measured on pictures of the real screens --------------------------
function mock(label: string, x0: number, y0: number, x1: number, y1: number, text = false): void {
  const box = document.createElement('div');
  box.className = text ? 'mock mock--text' : 'mock';
  box.textContent = label;
  box.style.left = `${x0 * 100}%`;
  box.style.top = `${y0 * 100}%`;
  box.style.width = `${(x1 - x0) * 100}%`;
  box.style.height = `${(y1 - y0) * 100}%`;
  frame.append(box);
}
function drawMocks(): void {
  for (const old of Array.from(frame.querySelectorAll('.mock'))) old.remove();
  if (!showUi) return;
  if (freeSaid.length === 4) return;
  if (count > 1 || screenSaid === 'lobby') {
    if (width < height) mock('lobby', 0.03, 0.14, 0.97, 0.98);
    else if (height <= 480) mock('lobby', 0.01, 0.02, 0.99, 0.98);
    else mock('lobby', 0.04, 0.226, 0.96, 0.772);
    return;
  }
  if (!twoColumns(width, height)) {
    const half = Math.min(220, width / 2 - 10) / width;
    mock('title', 0.5 - half * 0.62, 0.07, 0.5 + half * 0.62, 0.25, true);
    mock('racer card', 0.5 - half, 0.275, 0.5 + half, 0.615);
    mock('buttons', 0.5 - half, 0.635, 0.5 + half, 0.925);
  } else if (height <= 480) {
    mock('title', 0.02, 0.11, 0.47, 0.31, true);
    mock('buttons', 0.02, 0.34, 0.47, 0.86);
    mock('racer card', 0.5, 0.18, 0.985, 0.82);
  } else {
    mock('title', 0.14, 0.18, 0.445, 0.46, true);
    mock('buttons', 0.117, 0.486, 0.477, 0.812);
    mock('racer card', 0.525, 0.282, 0.883, 0.718);
  }
}

// ---- the renderer ------------------------------------------------------------------------------
const NAMES = ['Pixel Comet', 'Astro Bean', 'Gravy Train', 'Orbit Olive', 'Nova Pop', 'Zed', 'Mimi', 'Rocky'];
function lineup(): { pilot: PilotId; seat: number; name: string }[] {
  const first = PILOT_IDS.indexOf(firstPilot);
  return Array.from({ length: count }, (_, i) => ({
    pilot: PILOT_IDS[(first + i * 3) % PILOT_IDS.length] as PilotId,
    seat: i,
    name: NAMES[i] as string,
  }));
}

setMenuClock(startAt);
const screenSaid = params.get('screen');
const freeSaid = (params.get('free') ?? '').split(',').map(Number);
if (screenSaid === 'lobby' || screenSaid === 'home' || freeSaid.length === 4) {
  setMenuRoom({
    screen: screenSaid === 'lobby' || screenSaid === 'home' ? screenSaid : undefined,
    free: freeSaid.length === 4 && freeSaid.every(Number.isFinite) ? { left: freeSaid[0] as number, top: freeSaid[1] as number, right: freeSaid[2] as number, bottom: freeSaid[3] as number } : null,
  });
}
const renderer = createNebulaRenderer(canvas, { quality, reducedMotion: calm });
renderer.resize();
renderer.showMenu(lineup());
drawMocks();

let paused = false;
let last = performance.now();
let frames = 0;
function step(dt: number): void {
  renderer.render(1, dt);
  frames++;
  if (frames % 20 === 0) {
    const s = renderer.stats();
    statsLine.textContent = `${s.quality}  ${s.drawCalls} draw calls  ${s.triangles} triangles  ${Math.round(s.fps)} fps`;
  }
}
function loop(now: number): void {
  if (paused) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  step(dt);
  requestAnimationFrame(loop);
}
const handle: Handle = {
  ready: false,
  stats() {
    const s = renderer.stats();
    return { calls: s.drawCalls, triangles: s.triangles, quality: s.quality };
  },
  memory: () => rendererMemory(renderer),
  pause() {
    paused = true;
  },
  lineup(n, pilot) {
    count = Math.max(1, Math.min(8, n | 0));
    if (pilot && (PILOT_IDS as readonly string[]).includes(pilot)) firstPilot = pilot as PilotId;
    renderer.showMenu(lineup());
    drawMocks();
  },
  advance(seconds) {
    // the scene's own step is capped at a tenth of a second
    for (let left = seconds; left > 0; left -= 0.1) step(Math.min(0.1, left));
  },
};
window.__menuPreview = handle;
// a few frames first: shaders compile, the pilots settle into their idle
for (let i = 0; i < 6; i++) step(0.05);
handle.ready = true;
requestAnimationFrame(loop);
