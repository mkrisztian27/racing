/**
 * The preview's camera: an orthographic projection of world space onto the canvas. The top view is
 * the same projection looking straight down, so every drawing routine works in both views.
 */
import {
  SURF_GAP,
  SURF_GLASS,
  SURF_LAUNCH,
  SURF_LOWGRAV,
  SURF_ROUGH,
  SURF_TUNNEL,
  type RibbonRuntime,
  type TrackRuntime,
} from '@/core/track';
import type { Vec3 } from '@/core/math';

export interface Pt {
  x: number;
  y: number;
}

export interface Camera {
  /** Radians. Pitch π/2 looks straight down with world −Z up the screen. */
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
}

export const TOP_CAMERA: Camera = { yaw: 0, pitch: Math.PI / 2, zoom: 1, panX: 0, panY: 0 };
export const ISO_CAMERA: Camera = { yaw: 0.6, pitch: 0.6, zoom: 1, panX: 0, panY: 0 };

export const PALETTE = {
  background: '#0a0d18',
  road: '#27304d',
  branchRoad: '#4b2f6b',
  shoulder: '#3d3b26',
  wall: '#dfe6ff',
  open: '#ff9f1c',
  junction: '#35e0a1',
  straight: '#6b7394',
  flatOut: '#4ade80',
  drift: '#facc15',
  brake: '#f43f5e',
  gap: '#ff4d6d',
  launch: '#b4691f',
  lowgrav: '#1f7a99',
  rough: '#6e5c3a',
  tunnel: '#161b2e',
  glass: '#3f6fa3',
  boostPad: '#a3e635',
  itemBox: '#22d3ee',
  pillar: '#fb923c',
  sweeper: '#e879f9',
  gate: '#ff6b81',
  geyser: '#38bdf8',
  start: '#ffffff',
  text: '#d7dcf0',
  dim: '#8d96b8',
  error: '#ff2d55',
  warn: '#fbbf24',
  up: '#7dd3fc',
  height: '#e5e9ff',
  bank: '#facc15',
} as const;

/** World position of sample i of a ribbon, moved d metres to the right and h metres up. */
export function samplePoint(rb: RibbonRuntime, i: number, d: number, h: number, out: Vec3): Vec3 {
  const o = i * 3;
  out.x = rb.pos[o]! + rb.right[o]! * d + rb.up[o]! * h;
  out.y = rb.pos[o + 1]! + rb.right[o + 1]! * d + rb.up[o + 1]! * h;
  out.z = rb.pos[o + 2]! + rb.right[o + 2]! * d + rb.up[o + 2]! * h;
  return out;
}

export class View {
  /** Pixels per metre. */
  scale = 1;
  private ox = 0;
  private oy = 0;
  // screen-right and screen-down as world vectors
  private readonly e1: [number, number, number];
  private readonly e2: [number, number, number];
  // into the screen
  private readonly e3: [number, number, number];

  constructor(track: TrackRuntime, width: number, height: number, camera: Camera, margin = 50) {
    const cy = Math.cos(camera.yaw);
    const sy = Math.sin(camera.yaw);
    const cp = Math.cos(camera.pitch);
    const sp = Math.sin(camera.pitch);
    this.e1 = [cy, 0, sy];
    this.e2 = [-sy * sp, -cp, cy * sp];
    this.e3 = [-sy * cp, -sp, cy * cp];

    // fit both road edges of every ribbon into the canvas
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const p = { x: 0, y: 0, z: 0 };
    const q = { x: 0, y: 0 };
    for (const rb of track.ribbons) {
      for (let i = 0; i < rb.n; i++) {
        for (const side of [-1, 1]) {
          samplePoint(
            rb,
            i,
            side * (rb.halfWidth[i]! + (side < 0 ? rb.shoulderL[i]! : rb.shoulderR[i]!)),
            0,
            p,
          );
          this.project(p, q);
          minX = Math.min(minX, q.x);
          maxX = Math.max(maxX, q.x);
          minY = Math.min(minY, q.y);
          maxY = Math.max(maxY, q.y);
        }
      }
    }
    const fit = Math.min(
      (width - 2 * margin) / Math.max(1, maxX - minX),
      (height - 2 * margin) / Math.max(1, maxY - minY),
    );
    this.scale = fit * camera.zoom;
    this.ox = width / 2 + camera.panX - ((minX + maxX) / 2) * this.scale;
    this.oy = height / 2 + camera.panY - ((minY + maxY) / 2) * this.scale;
  }

  /** Distance from the viewer, up to a constant: larger is further away. */
  depth(p: Vec3): number {
    return p.x * this.e3[0] + p.y * this.e3[1] + p.z * this.e3[2];
  }

  project(p: Vec3, out: Pt): Pt {
    out.x = this.ox + (p.x * this.e1[0] + p.y * this.e1[1] + p.z * this.e1[2]) * this.scale;
    out.y = this.oy + (p.x * this.e2[0] + p.y * this.e2[1] + p.z * this.e2[2]) * this.scale;
    return out;
  }
}

/** Sizes a canvas to its box on the page and returns its 2D context with CSS-pixel units. */
export function prepareCanvas(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
} {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(canvas.clientWidth));
  const height = Math.max(1, Math.round(canvas.clientHeight));
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = PALETTE.background;
  ctx.fillRect(0, 0, width, height);
  return { ctx, width, height };
}

/** Text with a dark outline so it stays readable on top of the road. */
export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string = PALETTE.text,
  font = '11px system-ui, sans-serif',
): void {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = PALETTE.background;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/** Surface kinds, the one that matters most to a driver first: that one tints the road. */
export const SURFACE_NAMES: readonly {
  bit: number;
  name: 'gap' | 'launch' | 'lowgrav' | 'rough' | 'glass' | 'tunnel';
}[] = [
  { bit: SURF_GAP, name: 'gap' },
  { bit: SURF_LAUNCH, name: 'launch' },
  { bit: SURF_LOWGRAV, name: 'lowgrav' },
  { bit: SURF_ROUGH, name: 'rough' },
  { bit: SURF_GLASS, name: 'glass' },
  { bit: SURF_TUNNEL, name: 'tunnel' },
];
