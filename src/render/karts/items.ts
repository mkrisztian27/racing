/**
 * Small floating icons for the held item, one shape per item, plus the "?" shown while the
 * roulette spins. About half a metre across, centred on the origin, drawn with the toon material.
 * Each sits in a ring of light with a trail of beads down to the pilot, so it belongs to the kart.
 * Built once and shared by every kart.
 */
import type { BufferGeometry } from 'three';
import { ITEMS } from '@/core/catalog';
import { Item, type ItemId } from '@/core/types';
import { GeoBuilder } from './builder';

const HALF_PI = Math.PI / 2;
const SHELL = '#eef1fa';
const METAL = '#727a99';
const DARK = '#1a1c2c';

/** A power cell: pale canister, glowing band, a terminal on top and a little jet underneath. */
function cell(b: GeoBuilder, color: string, x: number, tilt: number, size: number, terminal = true): void {
  b.setFrame([x, 0, 0], size);
  b.cyl(0.12, 0.12, 0.4, { color: SHELL, rot: [0, 0, tilt] }, 7);
  b.cyl(0.13, 0.13, 0.14, { color, glow: 1, rot: [0, 0, tilt] }, 7);
  if (terminal) {
    b.cyl(
      0.05,
      0.05,
      0.08,
      { color: METAL, at: [-Math.sin(tilt) * 0.23, Math.cos(tilt) * 0.23, 0], rot: [0, 0, tilt] },
      6,
    );
  }
  b.cone(
    0.1,
    0.16,
    { color, glow: 1, at: [Math.sin(tilt) * 0.27, -Math.cos(tilt) * 0.27, 0], rot: [0, 0, tilt + Math.PI] },
    6,
  );
  b.setFrame([0, 0, 0], 1);
}

const SHAPES: Record<number, (b: GeoBuilder, color: string) => void> = {
  [Item.Turbo]: (b, color) => cell(b, color, 0, -0.35, 1.15),
  [Item.TripleTurbo]: (b, color) => {
    cell(b, color, -0.22, 0.3, 0.72, false);
    cell(b, color, 0, 0, 0.8, false);
    cell(b, color, 0.22, -0.3, 0.72, false);
  },
  [Item.Bolt]: (b, color) => {
    // A zigzag in three strokes, ending in a point.
    b.box(0.12, 0.28, 0.1, { color, glow: 1, at: [0.07, 0.19, 0], rot: [0, 0, -0.45] });
    b.box(0.3, 0.1, 0.1, { color, glow: 1, at: [0, 0.03, 0], rot: [0, 0, 0.25] });
    b.cone(
      0.09,
      0.32,
      { color, glow: 1, at: [-0.06, -0.17, 0], rot: [0, 0, Math.PI - 0.4], scale: [1, 1, 0.6] },
      4,
    );
  },
  [Item.Seeker]: (b, color) => {
    // A finned dart with a lamp for an eye, nose forward.
    b.cyl(0.09, 0.09, 0.3, { color: SHELL, rot: [HALF_PI, 0, 0] });
    b.cone(0.09, 0.2, { color, glow: 0.6, at: [0, 0, -0.25], rot: [-HALF_PI, 0, 0] });
    b.torus(0.095, 0.025, { color, glow: 1, at: [0, 0, -0.05] });
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      b.box(0.03, 0.16, 0.16, { color, at: [Math.sin(a) * 0.13, Math.cos(a) * 0.13, 0.12], rot: [0, 0, -a] });
    }
    b.cone(0.06, 0.12, { color: '#ffd9a0', glow: 1, at: [0, 0, 0.21], rot: [HALF_PI, 0, 0] }, 6);
  },
  [Item.Mine]: (b, color) => {
    b.rock(0.17, { color: DARK });
    b.torus(0.18, 0.03, { color, glow: 1, rot: [HALF_PI, 0, 0] });
    const spike = (x: number, y: number, z: number, rx: number, rz: number): void => {
      b.cone(0.05, 0.14, { color, glow: 0.8, at: [x * 0.21, y * 0.21, z * 0.21], rot: [rx, 0, rz] }, 4);
    };
    spike(0, 1, 0, 0, 0);
    spike(0, -1, 0, Math.PI, 0);
    spike(1, 0, 0, 0, -HALF_PI);
    spike(-1, 0, 0, 0, HALF_PI);
    spike(0, 0, 1, HALF_PI, 0);
    spike(0, 0, -1, -HALF_PI, 0);
  },
  [Item.Shield]: (b, color) => {
    b.ball(0.19, { color, glow: 0.45 });
    b.bead(0.06, { color: '#ffffff', glow: 0.9, at: [-0.08, 0.1, -0.12] });
    b.torus(0.27, 0.03, { color: SHELL, glow: 0.7, rot: [HALF_PI + 0.35, 0, 0.2] });
  },
  [Item.Pulse]: (b, color) => {
    b.bead(0.09, { color: '#ffffff', glow: 1 });
    b.torus(0.17, 0.03, { color, glow: 1, rot: [HALF_PI, 0, 0] });
    b.torus(0.28, 0.025, { color, glow: 0.8, rot: [HALF_PI, 0, 0] });
    b.torus(0.2, 0.02, { color, glow: 0.8 });
  },
  [Item.Comet]: (b, color) => {
    b.rock(0.15, { color: '#e3ecff', glow: 0.5, at: [-0.1, -0.1, 0] });
    b.cone(0.14, 0.42, { color, glow: 0.9, at: [0.07, 0.09, 0], rot: [0, 0, -0.78] }, 6);
    b.cone(0.07, 0.3, { color: '#bcd2ff', glow: 1, at: [0.12, 0.02, 0.09], rot: [0, 0, -0.95] }, 5);
  },
  [Item.Warp]: (b, color) => {
    // A ring gate with an arrow flying through it.
    b.torus(0.23, 0.045, { color, glow: 1 });
    b.cyl(0.035, 0.035, 0.34, { color: SHELL, glow: 0.6, at: [0, 0, 0.08], rot: [HALF_PI, 0, 0] }, 6);
    b.cone(0.1, 0.2, { color: SHELL, glow: 0.8, at: [0, 0, -0.18], rot: [-HALF_PI, 0, 0] }, 6);
  },
};

/**
 * What ties the floating icon to the kart: a tilted ring of light round it that wobbles as the
 * icon turns, and a trail of two beads leading down to the pilot, like a thought bubble.
 */
function holder(b: GeoBuilder, color: string): void {
  b.torus(0.37, 0.02, { color, glow: 1, rot: [HALF_PI + 0.3, 0, 0] }, Math.PI * 2, 10);
  b.gem(0.05, { color, glow: 1, at: [0, -0.5, 0.03] });
  b.gem(0.034, { color, glow: 1, at: [0, -0.66, 0.08] });
}

function question(b: GeoBuilder): void {
  const color = '#fff3b8';
  // The hook: three quarters of a ring, open at the lower left.
  b.torus(0.14, 0.05, { color, glow: 1, at: [0, 0.13, 0], rot: [0, 0, -HALF_PI] }, Math.PI * 1.5);
  b.box(0.1, 0.13, 0.1, { color, glow: 1, at: [0, -0.07, 0] });
  b.bead(0.065, { color, glow: 1, at: [0, -0.25, 0] });
}

export interface ItemIcons {
  /** The icon for an item, or null for Item.None. */
  get(item: ItemId): BufferGeometry | null;
  readonly question: BufferGeometry;
  /** Triangles of the largest icon (for budgets). */
  readonly maxTriangles: number;
  dispose(): void;
}

export function createItemIcons(): ItemIcons {
  const byItem = new Map<number, BufferGeometry>();
  let maxTriangles = 0;
  for (const key of Object.keys(SHAPES)) {
    const id = Number(key) as ItemId;
    const b = new GeoBuilder('low');
    SHAPES[id]?.(b, ITEMS[id].color);
    holder(b, ITEMS[id].color);
    maxTriangles = Math.max(maxTriangles, b.triangles);
    byItem.set(id, b.build(false));
  }
  const q = new GeoBuilder('low');
  question(q);
  holder(q, '#fff3b8');
  maxTriangles = Math.max(maxTriangles, q.triangles);
  const questionGeo = q.build(false);
  return {
    get: (item) => byItem.get(item) ?? null,
    question: questionGeo,
    maxTriangles,
    dispose() {
      for (const geo of byItem.values()) geo.dispose();
      questionGeo.dispose();
    },
  };
}
