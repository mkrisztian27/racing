/** Fills the side panel: links to the other tracks and views, the stats and the list of issues. */
import type { TrackRuntime } from '@/core/track';
import type { TrackIssue, TrackStats } from '@/sim/track/validate';
import { PALETTE } from './view';

function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.appendChild(node);
  return node;
}

function table(parent: HTMLElement, rows: (string | number)[][], head?: string[]): void {
  const t = el(parent, 'table');
  if (head) {
    const tr = el(t, 'tr');
    for (const h of head) el(tr, 'th', h);
  }
  for (const row of rows) {
    const tr = el(t, 'tr');
    row.forEach((cell, i) => el(tr, i === 0 && !head ? 'th' : 'td', String(cell)));
  }
}

export function renderLinks(panel: HTMLElement, trackIds: string[], current: string, view: string): void {
  for (const [title, ids, param] of [
    ['Track', trackIds, 'track'],
    ['View', ['top', 'iso'], 'view'],
  ] as const) {
    const nav = el(panel, 'nav');
    el(nav, 'span', `${title}: `, 'where');
    for (const id of ids) {
      const link = el(
        nav,
        'a',
        id.replace('fixture:', '·'),
        id === (param === 'track' ? current : view) ? 'on' : '',
      );
      const query = new URLSearchParams({ track: current, view });
      query.set(param, id);
      link.href = `?${query.toString()}`;
    }
  }
}

const LEGEND: [string, keyof typeof PALETTE][] = [
  ['wall', 'wall'],
  ['open edge (dashed)', 'open'],
  ['junction', 'junction'],
  ['straight, r > 60 m', 'straight'],
  ['flat out, r > 21 m', 'flatOut'],
  ['drift, 16–21 m', 'drift'],
  ['brake, r < 16 m', 'brake'],
  ['branch road', 'branchRoad'],
  ['shoulder', 'shoulder'],
  ['gap (outline)', 'gap'],
  ['launch', 'launch'],
  ['low gravity', 'lowgrav'],
  ['rough', 'rough'],
  ['tunnel', 'tunnel'],
  ['glass', 'glass'],
  ['boost pad', 'boostPad'],
  ['item box', 'itemBox'],
  ['pillar', 'pillar'],
  ['sweeper', 'sweeper'],
  ['gate', 'gate'],
  ['geyser', 'geyser'],
  ['up vector (iso)', 'up'],
];

export function renderLegend(panel: HTMLElement): void {
  el(panel, 'h2', 'Legend');
  const box = el(panel, 'div', '', 'legend');
  for (const [text, key] of LEGEND) {
    const row = el(box, 'span');
    el(row, 'i').style.background = PALETTE[key];
    el(row, 'span', text);
  }
}

export function renderFailure(panel: HTMLElement, message: string): void {
  el(panel, 'h2', 'The track could not be built');
  el(panel, 'p', message, 'fail');
}

export function renderPanel(
  panel: HTMLElement,
  track: TrackRuntime,
  stats: TrackStats,
  issues: readonly TrackIssue[],
): void {
  el(panel, 'h1', track.def.name);
  el(
    panel,
    'div',
    `${track.def.id} · ${track.def.theme} · difficulty ${track.def.difficulty} · ${track.def.laps} laps`,
    'where',
  );

  el(panel, 'h2', 'Stats');
  table(panel, [
    ['Lap length', `${stats.lapLength} m (target 900–1300)`],
    ['Tightest radius', `${stats.minRadius} m at s=${stats.minRadiusS}`],
    [
      'Corners',
      `${stats.corners.flatOut} flat out, ${stats.corners.drift} drift, ${stats.corners.brake} brake`,
    ],
    ['Steepest grade', `${(stats.steepestGrade * 100).toFixed(1)}% at s=${stats.steepestGradeS}`],
    ['Largest bank', `${stats.largestBankDeg}° at s=${stats.largestBankS}`],
    ['Half-width', `${stats.narrowest}–${stats.widest} m (narrowest at s=${stats.narrowestS})`],
    ['Start to first corner', `${stats.straightAfterStart} m`],
    ['Item rows', stats.itemRows],
    ['Features', track.features.length],
  ]);

  if (stats.branches.length > 0) {
    el(panel, 'h2', 'Branches');
    table(
      panel,
      stats.branches.map((b) => [
        b.id,
        `${b.length} m`,
        `${b.mainLength} m`,
        b.saves >= 0 ? `saves ${b.saves} m` : `costs ${-b.saves} m`,
        b.linkedStart && b.linkedEnd ? 'yes' : 'NO',
      ]),
      ['id', 'length', 'replaces', 'against main', 'joined'],
    );
  }

  el(panel, 'h2', 'Corners');
  table(
    panel,
    stats.cornerList.map((c) => [c.s, c.dir, `${c.minRadius} m`, `${c.turnDeg}°`, c.kind]),
    ['s', 'dir', 'radius', 'turn', 'class'],
  );

  const errors = issues.filter((i) => i.level === 'error').length;
  el(panel, 'h2', `Issues: ${errors} error(s), ${issues.length - errors} warning(s)`);
  if (issues.length === 0) el(panel, 'div', 'Nothing to report.', 'ok');
  const list = el(panel, 'ol');
  for (const issue of issues) {
    const li = el(list, 'li', '', issue.level);
    el(li, 'b', `${issue.level} ${issue.code}`);
    el(li, 'span', ` ${track.ribbons[issue.ribbon]?.id ?? issue.ribbon} s=${issue.s}`, 'where');
    el(li, 'div', issue.message);
  }
}
