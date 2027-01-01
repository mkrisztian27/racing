/**
 * Track preview for authors. Open tools/track-preview/index.html through Vite (see shot.cjs) with
 *   ?track=megacity|orbital|alien|fixture:<name>   which track
 *   ?view=top|iso                                  top view, or a 3D wireframe with up vectors
 *   ?yaw=<deg>&pitch=<deg>                         camera for the iso view
 * Drag to pan (top) or turn (iso), wheel to zoom. `window.__preview` carries the stats and issues.
 */
import type { TrackDef, TrackRuntime } from '@/core/track';
import { DEG } from '@/core/math';
import { buildTrack } from '@/sim/track/build';
import { trackStats, validateTrack, type TrackIssue, type TrackStats } from '@/sim/track/validate';
import { TRACK_DEFS } from '@/tracks';
import { FIXTURES } from './fixtures';
import { drawMap } from './map';
import { renderFailure, renderLegend, renderLinks, renderPanel } from './panel';
import { drawProfile } from './profile';
import { ISO_CAMERA, TOP_CAMERA, View, prepareCanvas, type Camera } from './view';

interface PreviewState {
  ready: boolean;
  track: string;
  view: 'top' | 'iso';
  stats: TrackStats | null;
  issues: TrackIssue[];
  /** Set when the track definition could not be built at all. */
  error: string | null;
}

declare global {
  interface Window {
    __preview?: PreviewState;
  }
}

const params = new URLSearchParams(location.search);
const trackId = params.get('track') ?? 'megacity';
const viewKind: 'top' | 'iso' = params.get('view') === 'iso' ? 'iso' : 'top';
const state: PreviewState = {
  ready: false,
  track: trackId,
  view: viewKind,
  stats: null,
  issues: [],
  error: null,
};
window.__preview = state;

const mapCanvas = document.getElementById('map') as HTMLCanvasElement;
const profileCanvas = document.getElementById('profile') as HTMLCanvasElement;
const panel = document.getElementById('panel') as HTMLElement;

function findDef(id: string): TrackDef {
  const fixture = id.startsWith('fixture:') ? FIXTURES[id.slice(8)] : undefined;
  const def = fixture ? fixture() : (TRACK_DEFS as Record<string, TrackDef | undefined>)[id];
  if (!def) throw new Error(`unknown track "${id}"`);
  return def;
}

const camera: Camera = { ...(viewKind === 'iso' ? ISO_CAMERA : TOP_CAMERA) };
if (viewKind === 'iso') {
  if (params.has('yaw')) camera.yaw = Number(params.get('yaw')) * DEG;
  if (params.has('pitch')) camera.pitch = Number(params.get('pitch')) * DEG;
}

function draw(track: TrackRuntime): void {
  const map = prepareCanvas(mapCanvas);
  const view = new View(track, map.width, map.height, camera);
  const title = `${track.def.name} — ${viewKind === 'iso' ? '3D wireframe' : 'top view'}`;
  drawMap(map.ctx, track, view, state.issues, viewKind === 'iso', title, map.height);
  const profile = prepareCanvas(profileCanvas);
  drawProfile(profile.ctx, track, state.issues, profile.width, profile.height);
}

function enableCamera(track: TrackRuntime): void {
  let dragging = false;
  mapCanvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    mapCanvas.setPointerCapture(e.pointerId);
  });
  mapCanvas.addEventListener('pointerup', () => (dragging = false));
  mapCanvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    if (viewKind === 'iso' && !e.shiftKey) {
      camera.yaw += e.movementX * 0.01;
      camera.pitch = Math.max(0.05, Math.min(Math.PI / 2, camera.pitch + e.movementY * 0.01));
    } else {
      camera.panX += e.movementX;
      camera.panY += e.movementY;
    }
    draw(track);
  });
  mapCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      camera.zoom = Math.max(0.3, Math.min(20, camera.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      draw(track);
    },
    { passive: false },
  );
  window.addEventListener('resize', () => draw(track));
}

renderLinks(
  panel,
  [...Object.keys(TRACK_DEFS), ...Object.keys(FIXTURES).map((name) => `fixture:${name}`)],
  trackId,
  viewKind,
);
try {
  const track = buildTrack(findDef(trackId));
  state.stats = trackStats(track);
  state.issues = validateTrack(track);
  renderPanel(panel, track, state.stats, state.issues);
  draw(track);
  enableCamera(track);
} catch (error) {
  state.error = error instanceof Error ? error.message : String(error);
  prepareCanvas(mapCanvas);
  prepareCanvas(profileCanvas);
  renderFailure(panel, state.error);
}
renderLegend(panel);
state.ready = true;
