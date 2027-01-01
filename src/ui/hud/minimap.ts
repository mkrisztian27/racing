/** The minimap: the track outline drawn once, the kart dots redrawn on top when they move. */
import type { MinimapDot } from '@/core/app';
import { SEAT_COLORS } from '@/core/catalog';
import type { TrackRuntime } from '@/core/track';
import { dotsKey, fitOutline, type Fit } from './minimap-math';

const MAX_PIXEL_RATIO = 2;
/** Seconds between redraws: the dots move a pixel or two in that time. */
const REDRAW_INTERVAL = 0.05;
const INK = '#0a0f2c';

export class Minimap {
  readonly canvas = document.createElement('canvas');
  private readonly context = this.canvas.getContext('2d');
  /** The outline, rendered once per track and canvas size. */
  private readonly base = document.createElement('canvas');
  private readonly resizeWatch: ResizeObserver | null;
  private track: TrackRuntime | null = null;
  private fit: Fit = { scale: 1, offsetX: 0, offsetY: 0 };
  private size = 0;
  private stale = true;
  private lastKey = '';
  private lastDraw = -1;

  constructor() {
    this.canvas.className = 'nd-hud-map-canvas';
    // The canvas's CSS size differs per layout; watching it avoids measuring it every frame.
    this.resizeWatch =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            this.stale = true;
          })
        : null;
    this.resizeWatch?.observe(this.canvas);
  }

  setTrack(track: TrackRuntime | null): void {
    this.track = track;
    this.stale = true;
  }

  dispose(): void {
    this.resizeWatch?.disconnect();
  }

  draw(dots: readonly MinimapDot[], now: number): void {
    const context = this.context;
    if (!context) return;
    if (this.stale) {
      this.stale = false;
      this.rebuild();
      this.lastKey = '';
    }
    if (this.size === 0) return;
    if (now - this.lastDraw < REDRAW_INTERVAL && now >= this.lastDraw) return;
    const key = dotsKey(dots, this.size);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.lastDraw = now;

    const { scale, offsetX, offsetY } = this.fit;
    const unit = this.size / 100;
    context.clearRect(0, 0, this.size, this.size);
    context.drawImage(this.base, 0, 0);
    // Computer drivers first, then people, then this player on top.
    for (let pass = 0; pass < 3; pass++) {
      for (const dot of dots) {
        if ((dot.me ? 2 : dot.human ? 1 : 0) !== pass) continue;
        const x = offsetX + dot.x * scale;
        const y = offsetY + dot.y * scale;
        const radius = (dot.me ? 6 : dot.human ? 4.2 : 3.2) * unit;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fillStyle = SEAT_COLORS[dot.seat % SEAT_COLORS.length] ?? '#ffffff';
        context.fill();
        context.lineWidth = (dot.me ? 2.4 : 1.4) * unit;
        context.strokeStyle = dot.me ? '#ffffff' : INK;
        context.stroke();
        if (dot.me) {
          context.beginPath();
          context.arc(x, y, radius + 2.2 * unit, 0, Math.PI * 2);
          context.lineWidth = 1.4 * unit;
          context.strokeStyle = INK;
          context.stroke();
        }
      }
    }
  }

  /** Sizes the canvases to the element and renders the outline. */
  private rebuild(): void {
    const cssSize = Math.min(this.canvas.clientWidth, this.canvas.clientHeight);
    const size = Math.round(cssSize * Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.size = size;
    if (size === 0) return;
    for (const canvas of [this.canvas, this.base]) {
      canvas.width = size;
      canvas.height = size;
    }
    const context = this.base.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, size, size);
    const track = this.track;
    if (!track) return;
    const unit = size / 100;
    const outlines = track.minimap.outlines;
    this.fit = fitOutline(outlines, size, 10 * unit);
    const { scale, offsetX, offsetY } = this.fit;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    // Dark casing first, then the glowing line; side branches before the main loop so it sits on top.
    for (const [width, main, branch] of [
      [8.5 * unit, INK, INK],
      [4.2 * unit, '#b9f1ff', '#5fb4e6'],
    ] as const) {
      for (let r = outlines.length - 1; r >= 0; r--) {
        const outline = outlines[r] as Float32Array;
        if (outline.length < 4) continue;
        context.beginPath();
        for (let i = 0; i + 1 < outline.length; i += 2) {
          const x = offsetX + (outline[i] as number) * scale;
          const y = offsetY + (outline[i + 1] as number) * scale;
          if (i === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        if (track.ribbons[r]?.closed) context.closePath();
        context.lineWidth = width;
        context.strokeStyle = r === 0 ? main : branch;
        context.stroke();
      }
    }
  }
}
