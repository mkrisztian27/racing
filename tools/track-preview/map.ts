/** Draws the track itself: road, edges, centre line, surfaces, features, start, labels and issues. */
import { EDGE_JUNCTION, EDGE_OPEN, SURF_GAP, type RibbonRuntime, type TrackRuntime } from '@/core/track';
import { vec3 } from '@/core/math';
import { radiusClass, type TrackIssue } from '@/sim/track/validate';
import { PALETTE, SURFACE_NAMES, label, samplePoint, type Pt, type View } from './view';

type Ctx = CanvasRenderingContext2D;

const w = vec3();
const a: Pt = { x: 0, y: 0 };
const b: Pt = { x: 0, y: 0 };
const c: Pt = { x: 0, y: 0 };
const d: Pt = { x: 0, y: 0 };

/** Segments of a ribbon as [sample, next sample] pairs. */
function segments(rb: RibbonRuntime): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < (rb.closed ? rb.n : rb.n - 1); i++) out.push([i, (i + 1) % rb.n]);
  return out;
}

function at(track: TrackRuntime, view: View, ribbon: number, s: number, dd: number, out: Pt, h = 0): Pt {
  return view.project(track.toWorld(ribbon, s, dd, h, w), out);
}

function line(ctx: Ctx, p: Pt, q: Pt, color: string, width: number, dash: number[] = []): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(q.x, q.y);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Text just outside `edge`, pushed away from `centre` far enough that it never sits on the road. */
function labelBeside(
  ctx: Ctx,
  text: string,
  centre: Pt,
  edge: Pt,
  color: string,
  font = '11px system-ui, sans-serif',
): void {
  ctx.font = font;
  const dx = edge.x - centre.x;
  const dy = edge.y - centre.y;
  const l = Math.hypot(dx, dy) || 1;
  const reach = 8 + (Math.abs(dx / l) * ctx.measureText(text).width) / 2 + Math.abs(dy / l) * 7;
  label(ctx, text, edge.x + (dx / l) * reach, edge.y + (dy / l) * reach, color, font);
}

function quad(
  ctx: Ctx,
  view: View,
  rb: RibbonRuntime,
  i: number,
  j: number,
  d0: (k: number) => number,
  d1: (k: number) => number,
  fill: string,
): void {
  view.project(samplePoint(rb, i, d0(i), 0, w), a);
  view.project(samplePoint(rb, i, d1(i), 0, w), b);
  view.project(samplePoint(rb, j, d1(j), 0, w), c);
  view.project(samplePoint(rb, j, d0(j), 0, w), d);
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.lineTo(d.x, d.y);
  ctx.closePath();
  ctx.fill();
  // a hairline in the same colour hides the seams between neighbouring quads
  ctx.strokeStyle = fill;
  ctx.lineWidth = 0.75;
  ctx.stroke();
}

function surfaceName(flags: number): (typeof SURFACE_NAMES)[number]['name'] | null {
  return SURFACE_NAMES.find((x) => (flags & x.bit) !== 0)?.name ?? null;
}

function drawRoadSegment(ctx: Ctx, view: View, rb: RibbonRuntime, i: number, j: number): void {
  const hw = (k: number): number => rb.halfWidth[k]!;
  ctx.globalAlpha = rb.index === 0 ? 1 : 0.85;
  if (rb.shoulderL[i]! > 0.05)
    quad(
      ctx,
      view,
      rb,
      i,
      j,
      (k) => -hw(k) - rb.shoulderL[k]!,
      (k) => -hw(k),
      PALETTE.shoulder,
    );
  if (rb.shoulderR[i]! > 0.05)
    quad(ctx, view, rb, i, j, hw, (k) => hw(k) + rb.shoulderR[k]!, PALETTE.shoulder);
  const surface = surfaceName(rb.surface[i]!);
  if (surface !== 'gap')
    quad(
      ctx,
      view,
      rb,
      i,
      j,
      (k) => -hw(k),
      hw,
      surface ? PALETTE[surface] : rb.index === 0 ? PALETTE.road : PALETTE.branchRoad,
    );
  ctx.globalAlpha = 1;
}

function drawLineSegment(ctx: Ctx, view: View, rb: RibbonRuntime, i: number, j: number): void {
  const edgeColor = (code: number): string =>
    code === EDGE_OPEN ? PALETTE.open : code === EDGE_JUNCTION ? PALETTE.junction : PALETTE.wall;
  const overGap = (rb.surface[i]! & SURF_GAP) !== 0;
  for (const side of [-1, 1]) {
    view.project(samplePoint(rb, i, side * rb.halfWidth[i]!, 0, w), a);
    view.project(samplePoint(rb, j, side * rb.halfWidth[j]!, 0, w), b);
    const code = side < 0 ? rb.edgeL[i]! : rb.edgeR[i]!;
    if (overGap) line(ctx, a, b, PALETTE.gap, 1.5, [3, 3]);
    else line(ctx, a, b, edgeColor(code), code === EDGE_JUNCTION ? 1.5 : 2, code === EDGE_OPEN ? [6, 3] : []);
  }
  view.project(samplePoint(rb, i, 0, 0, w), a);
  view.project(samplePoint(rb, j, 0, 0, w), b);
  const kind = radiusClass((rb.curvature[i]! + rb.curvature[j]!) / 2);
  line(ctx, a, b, PALETTE[kind], kind === 'straight' ? 1 : 2.5);
}

/**
 * Draws every ribbon far to near, so a bridge covers the road under it. Roads at the same depth
 * (a junction) are drawn together, surfaces first, so both sets of lines stay visible.
 */
function drawRibbons(ctx: Ctx, track: TrackRuntime, view: View, iso: boolean): void {
  const items: { rb: RibbonRuntime; i: number; j: number; depth: number }[] = [];
  for (const rb of track.ribbons) {
    for (const [i, j] of segments(rb))
      items.push({ rb, i, j, depth: view.depth(samplePoint(rb, i, 0, 0, w)) });
  }
  items.sort((p, q) => q.depth - p.depth);
  for (let from = 0; from < items.length;) {
    let to = from;
    while (to < items.length && items[from]!.depth - items[to]!.depth < 3) to++;
    for (let x = from; x < to; x++) drawRoadSegment(ctx, view, items[x]!.rb, items[x]!.i, items[x]!.j);
    for (let x = from; x < to; x++) drawLineSegment(ctx, view, items[x]!.rb, items[x]!.i, items[x]!.j);
    from = to;
  }
  if (!iso) return;
  // wireframe extras: a rung across the road and the up vector, so twists and rings can be read
  for (const rb of track.ribbons) {
    for (let i = 0; i < rb.n; i += 3) {
      view.project(samplePoint(rb, i, -rb.halfWidth[i]!, 0, w), a);
      view.project(samplePoint(rb, i, rb.halfWidth[i]!, 0, w), b);
      line(ctx, a, b, 'rgba(223,230,255,0.25)', 1);
      view.project(samplePoint(rb, i, 0, 0, w), a);
      view.project(samplePoint(rb, i, 0, 5, w), b);
      line(ctx, a, b, PALETTE.up, 1.5);
    }
  }
}

function drawSurfaceLabels(ctx: Ctx, track: TrackRuntime, view: View, rb: RibbonRuntime): void {
  let from = -1;
  for (let i = 0; i <= rb.n; i++) {
    const flags = i < rb.n ? rb.surface[i]! : 0;
    const before = from >= 0 ? rb.surface[from]! : 0;
    if (from >= 0 && flags !== before) {
      const mid = Math.floor((from + i - 1) / 2);
      const names = SURFACE_NAMES.filter((x) => (before & x.bit) !== 0).map((x) =>
        x.name === 'lowgrav' ? `lowgrav ×${rb.gravity[mid]!.toFixed(2)}` : x.name,
      );
      at(track, view, rb.index, mid * rb.step, 0, a);
      at(track, view, rb.index, mid * rb.step, -(rb.halfWidth[mid]! + rb.shoulderL[mid]!), b);
      labelBeside(
        ctx,
        `${names.join(' + ')} ${Math.round((i - from) * rb.step)} m`,
        a,
        b,
        PALETTE[surfaceName(before) ?? 'text'],
      );
      from = -1;
    }
    if (from < 0 && flags !== 0) from = i;
  }
}

function circle(
  ctx: Ctx,
  p: Pt,
  radius: number,
  stroke: string,
  fill: string | null,
  dash: number[] = [],
): void {
  ctx.beginPath();
  ctx.arc(p.x, p.y, Math.max(2.5, radius), 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.5;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawFeatures(ctx: Ctx, track: TrackRuntime, view: View): void {
  for (const f of track.features) {
    const hw =
      track.ribbons[f.ribbon]!.halfWidth[
        Math.min(track.ribbons[f.ribbon]!.n - 1, Math.round(f.s / track.ribbons[f.ribbon]!.step))
      ]!;
    switch (f.type) {
      case 'boostPad': {
        ctx.fillStyle = PALETTE.boostPad;
        ctx.beginPath();
        for (const [ds, dd] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          at(track, view, f.ribbon, f.s + (ds * f.length) / 2, f.d + (dd * f.width) / 2, a);
          ctx.lineTo(a.x, a.y);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'pillar':
        circle(ctx, at(track, view, f.ribbon, f.s, f.d, a), f.radius * view.scale, '#fff', PALETTE.pillar);
        break;
      case 'geyser':
        circle(
          ctx,
          at(track, view, f.ribbon, f.s, f.d, a),
          f.radius * view.scale,
          PALETTE.geyser,
          'rgba(56,189,248,0.25)',
          [3, 2],
        );
        break;
      case 'sweeper':
        line(
          ctx,
          at(track, view, f.ribbon, f.s, f.from, a),
          at(track, view, f.ribbon, f.s, f.to, b),
          PALETTE.sweeper,
          1.5,
          [4, 3],
        );
        circle(ctx, a, f.radius * view.scale, PALETTE.sweeper, PALETTE.sweeper);
        circle(ctx, b, f.radius * view.scale, PALETTE.sweeper, null);
        break;
      case 'gate':
        // the left half is closed first, then the right: solid and dashed
        line(
          ctx,
          at(track, view, f.ribbon, f.s, -hw, a),
          at(track, view, f.ribbon, f.s, 0, b),
          PALETTE.gate,
          4,
        );
        line(ctx, b, at(track, view, f.ribbon, f.s, hw, c), PALETTE.gate, 4, [4, 4]);
        break;
    }
  }
  ctx.fillStyle = PALETTE.itemBox;
  for (const box of track.itemBoxes) {
    at(track, view, box.ribbon, box.s, box.d, a);
    ctx.fillRect(a.x - 2.5, a.y - 2.5, 5, 5);
  }
}

function drawStart(ctx: Ctx, track: TrackRuntime, view: View): void {
  const hw = track.main.halfWidth[Math.round(track.startS / track.main.step) % track.main.n]!;
  line(
    ctx,
    at(track, view, 0, track.startS, -hw, a),
    at(track, view, 0, track.startS, hw, b),
    PALETTE.start,
    4,
  );
  at(track, view, 0, track.startS, 0, c);
  labelBeside(ctx, 'START', c, a, PALETTE.start, 'bold 12px system-ui, sans-serif');
  track.grid.forEach((slot, place) => {
    circle(
      ctx,
      at(track, view, 0, slot.s, slot.d, a),
      1.1 * view.scale,
      PALETTE.start,
      place === 0 ? PALETTE.start : null,
    );
  });
}

function drawDistances(ctx: Ctx, track: TrackRuntime, view: View, rb: RibbonRuntime): void {
  for (let s = rb.index === 0 ? 0 : 25; s < rb.length - 5; s += 50) {
    // an arrowhead pointing the way the karts go
    at(track, view, rb.index, s + 4, 0, a);
    at(track, view, rb.index, s - 2, -2.5, b);
    at(track, view, rb.index, s - 2, 2.5, c);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.fill();
  }
  for (let s = rb.index === 0 ? 0 : 100; s < rb.length - 20; s += 100) {
    const i = Math.min(rb.n - 1, Math.round(s / rb.step));
    const edge = rb.halfWidth[i]! + rb.shoulderR[i]!;
    line(
      ctx,
      at(track, view, rb.index, s, edge, a),
      at(track, view, rb.index, s, edge + 4, b),
      PALETTE.dim,
      1,
    );
    labelBeside(ctx, `${s}`, a, b, rb.index === 0 ? PALETTE.text : '#d8b4fe');
  }
  if (rb.index !== 0) {
    // a third of the way along: the middle is where authors tend to put a surface span and its label
    at(track, view, rb.index, rb.length / 3, 0, a);
    at(track, view, rb.index, rb.length / 3, -rb.halfWidth[Math.floor(rb.n / 3)]!, b);
    labelBeside(
      ctx,
      `${rb.id} (${Math.round(rb.length)} m)`,
      a,
      b,
      '#d8b4fe',
      'bold 12px system-ui, sans-serif',
    );
  }
}

function drawIssues(ctx: Ctx, track: TrackRuntime, view: View, issues: readonly TrackIssue[]): void {
  const stacked = new Map<string, number>();
  issues.forEach((issue, index) => {
    at(track, view, issue.ribbon, issue.s, 0, a);
    // issues at the same place fan out sideways instead of hiding each other
    const key = `${Math.round(a.x / 8)}:${Math.round(a.y / 8)}`;
    const nth = stacked.get(key) ?? 0;
    stacked.set(key, nth + 1);
    const x = a.x + nth * 21;
    const color = issue.level === 'error' ? PALETTE.error : PALETTE.warn;
    ctx.beginPath();
    ctx.arc(x, a.y, 9, 0, Math.PI * 2);
    ctx.fillStyle = issue.level === 'error' ? color : PALETTE.background;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = issue.level === 'error' ? '#fff' : color;
    ctx.fillText(`${index + 1}`, x, a.y + 0.5);
  });
}

function drawTitle(ctx: Ctx, view: View, title: string, height: number): void {
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = PALETTE.text;
  ctx.fillText(title, 12, 10);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const bar = 100 * view.scale;
  ctx.fillStyle = PALETTE.text;
  ctx.fillRect(12, height - 18, bar, 3);
  ctx.fillText('100 m', 12, height - 28);
}

export function drawMap(
  ctx: Ctx,
  track: TrackRuntime,
  view: View,
  issues: readonly TrackIssue[],
  iso: boolean,
  title: string,
  height: number,
): void {
  drawRibbons(ctx, track, view, iso);
  drawFeatures(ctx, track, view);
  drawStart(ctx, track, view);
  for (const rb of track.ribbons) {
    drawDistances(ctx, track, view, rb);
    drawSurfaceLabels(ctx, track, view, rb);
  }
  drawIssues(ctx, track, view, issues);
  drawTitle(ctx, view, title, height);
}
