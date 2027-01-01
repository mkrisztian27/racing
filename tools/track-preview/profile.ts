/** Draws the elevation profile: height and bank against lap distance, with corners, surfaces and issues. */
import type { TrackRuntime } from '@/core/track';
import { radiusClass, ribbonProfile, type TrackIssue } from '@/sim/track/validate';
import { PALETTE, SURFACE_NAMES } from './view';

type Ctx = CanvasRenderingContext2D;

export function drawProfile(
  ctx: Ctx,
  track: TrackRuntime,
  issues: readonly TrackIssue[],
  width: number,
  height: number,
): void {
  const left = 52;
  const right = width - 46;
  const top = 44;
  const bottom = height - 34;
  const lap = track.length;
  const x = (s: number): number => left + (s / lap) * (right - left);

  const profiles = track.ribbons.map((rb) => ribbonProfile(track, rb.index));
  let lo = Infinity;
  let hi = -Infinity;
  let bankMax = 10;
  for (const p of profiles) {
    for (let i = 0; i < p.height.length; i++) {
      lo = Math.min(lo, p.height[i]!);
      hi = Math.max(hi, p.height[i]!);
      bankMax = Math.max(bankMax, Math.abs(p.bank[i]!));
    }
  }
  // at least 10 m of range, so a flat track is a flat line and not amplified noise
  const pad = Math.max(1, (10 - (hi - lo)) / 2);
  lo -= pad;
  hi += pad;
  const yHeight = (h: number): number => bottom - ((h - lo) / (hi - lo)) * (bottom - top);
  const yBank = (deg: number): number => (top + bottom) / 2 - (deg / bankMax) * ((bottom - top) / 2);

  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#262c45';
  ctx.lineWidth = 1;
  for (let s = 0; s <= lap; s += 100) {
    ctx.beginPath();
    ctx.moveTo(x(s), top);
    ctx.lineTo(x(s), bottom + 16);
    ctx.stroke();
    ctx.fillStyle = PALETTE.dim;
    ctx.textAlign = 'center';
    ctx.fillText(`${s}`, x(s), bottom + 26);
  }
  ctx.beginPath();
  ctx.moveTo(left, yBank(0));
  ctx.lineTo(right, yBank(0));
  ctx.stroke();

  // strips under the plot: corner class and surface of the main road
  const main = track.main;
  for (let i = 0; i < main.n; i++) {
    const x0 = x(i * main.step);
    const wide = Math.ceil(x((i + 1) * main.step) - x0) + 0.5;
    const kind = radiusClass(main.curvature[i]!);
    ctx.fillStyle = PALETTE[kind];
    ctx.globalAlpha = kind === 'straight' ? 0.35 : 1;
    ctx.fillRect(x0, bottom + 3, wide, 5);
    ctx.globalAlpha = 1;
    const surface = SURFACE_NAMES.find((k) => (main.surface[i]! & k.bit) !== 0);
    if (surface) {
      ctx.fillStyle = PALETTE[surface.name];
      ctx.fillRect(x0, bottom + 10, wide, 5);
    }
  }

  const plot = (
    values: Float32Array,
    y: (v: number) => number,
    xs: (i: number) => number,
    color: string,
    lineWidth: number,
    closeTo?: number,
  ): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    let prev = -Infinity;
    for (let i = 0; i < values.length; i++) {
      const px = xs(i);
      // a branch that spans s = 0 wraps to the left edge: lift the pen
      if (px < prev - 1) ctx.moveTo(px, y(values[i]!));
      else ctx.lineTo(px, y(values[i]!));
      prev = px;
    }
    if (closeTo !== undefined) ctx.lineTo(right, y(closeTo));
    ctx.stroke();
  };
  track.ribbons.forEach((rb, index) => {
    const p = profiles[index]!;
    const xs = (i: number): number => x(track.mainS(index, i * rb.step));
    plot(p.bank, yBank, xs, index === 0 ? PALETTE.bank : '#a78b1f', 1, index === 0 ? p.bank[0] : undefined);
    plot(
      p.height,
      yHeight,
      xs,
      index === 0 ? PALETTE.height : '#c084fc',
      2,
      index === 0 ? p.height[0] : undefined,
    );
  });

  // start line and issues
  ctx.strokeStyle = PALETTE.start;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(x(track.startS), top);
  ctx.lineTo(x(track.startS), bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  issues.forEach((issue, index) => {
    const px = x(track.mainS(issue.ribbon, issue.s));
    ctx.fillStyle = issue.level === 'error' ? PALETTE.error : PALETTE.warn;
    ctx.beginPath();
    ctx.moveTo(px, top - 2);
    ctx.lineTo(px - 5, top - 11);
    ctx.lineTo(px + 5, top - 11);
    ctx.closePath();
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillText(`${index + 1}`, px, top - 18);
  });

  ctx.textAlign = 'right';
  ctx.fillStyle = PALETTE.height;
  ctx.fillText(`${hi.toFixed(0)} m`, left - 6, top);
  ctx.fillText(`${lo.toFixed(0)} m`, left - 6, bottom);
  ctx.textAlign = 'left';
  ctx.fillStyle = PALETTE.bank;
  ctx.fillText(`+${bankMax.toFixed(0)}°`, right + 6, top);
  ctx.fillText(`−${bankMax.toFixed(0)}°`, right + 6, bottom);
  ctx.fillStyle = PALETTE.dim;
  ctx.fillText(
    'height (white) and bank (yellow, + = right edge lower) against s in metres; branches in purple; strips: corner class, surface',
    left,
    9,
  );
}
