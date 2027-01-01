/** The plain-text readouts for testers: the on-screen debug lines and the copyable block (§18.1). */
import type { AppState } from '@/core/app';
import type { RenderStats } from '@/core/view';
import { GAME_TITLE, PROTOCOL_VERSION } from '@/config';

export interface DiagnosticsInput {
  state: Pick<AppState, 'screen' | 'overlay' | 'mode' | 'net' | 'isTouch'>;
  fps: number;
  render: RenderStats;
  /** Simulation ticks run in the last frame. */
  steps: number;
  /** One line about the current race, or null. */
  race: string | null;
  /** The page's query string, e.g. "?solo=megacity". */
  query: string;
  /** Browser and screen facts gathered by the page. */
  device: string[];
  problems: string[];
}

function netLine(net: AppState['net']): string {
  const parts = [net.state, `round trip ${Math.round(net.rttMs)} ms`];
  if (net.hostSilent) parts.push('host silent');
  if (net.error) parts.push(`"${net.error}"`);
  return parts.join(', ');
}

/** The few lines of the ?debug=1 readout. */
export function debugLines(d: DiagnosticsInput): string[] {
  return [
    `${Math.round(d.fps)} fps  ${d.steps} steps/frame`,
    `${d.render.drawCalls} draws  ${d.render.triangles} tris`,
    `quality ${d.render.quality}  scale ${Math.round(d.render.resolutionScale * 100)}%`,
    `net ${netLine(d.state.net)}`,
    `${d.state.screen}${d.state.mode ? ` (${d.state.mode})` : ''}`,
  ];
}

/** Everything a tester should paste into a bug report. Contains no names and no room code. */
export function formatDiagnostics(d: DiagnosticsInput): string {
  const lines = [
    `${GAME_TITLE} diagnostics (protocol ${PROTOCOL_VERSION})`,
    `screen: ${d.state.screen}, overlay: ${d.state.overlay}, mode: ${d.state.mode ?? 'none'}`,
    `frame rate: ${Math.round(d.fps)} fps, simulation steps per frame: ${d.steps}`,
    `quality: ${d.render.quality}, resolution scale: ${Math.round(d.render.resolutionScale * 100)}%`,
    `draw calls: ${d.render.drawCalls}, triangles: ${d.render.triangles}`,
    `connection: ${netLine(d.state.net)}`,
    `race: ${d.race ?? 'none'}`,
    `input: ${d.state.isTouch ? 'touch' : 'keyboard or gamepad'}`,
    `options: ${d.query.replace(/([?&]r=)[^&]*/i, '$1…') || 'none'}`,
    ...d.device,
    `problems: ${d.problems.length === 0 ? 'none' : ''}`,
    ...d.problems.map((p) => `  - ${p}`),
  ];
  return lines.join('\n');
}
