import { describe, expect, it } from 'vitest';
import { buildCircuit, sampleCircuit } from './circuit';
import { aimAt, distanceFor, heroFraming, KART_CENTRE_Y, KART_HEIGHT, lobbyFraming, MAX_RACERS, rowSpan, SLOT_SPACING, slotOffset, slotRoom, standFor, twoColumns, type Aim, type Stand } from './layout';

const RAD = Math.PI / 180;

/** Where a direction lands on the screen for a camera turned by `aim` (Euler YXZ), as fractions. */
function project(dx: number, dy: number, dz: number, aim: Aim, fov: number, aspect: number): { x: number; y: number } {
  // inverse of Ry(yaw) * Rx(pitch)
  const cy = Math.cos(-aim.yaw);
  const sy = Math.sin(-aim.yaw);
  const x1 = dx * cy + dz * sy;
  const z1 = -dx * sy + dz * cy;
  const cp = Math.cos(-aim.pitch);
  const sp = Math.sin(-aim.pitch);
  const y2 = dy * cp - z1 * sp;
  const z2 = dy * sp + z1 * cp;
  const tan = Math.tan((fov * RAD) / 2);
  return { x: 0.5 + x1 / -z2 / (2 * tan * aspect), y: 0.5 - y2 / -z2 / (2 * tan) };
}

describe('menu backdrop: where the racers stand on the screen', () => {
  const screens: [string, number, number][] = [
    ['laptop', 1280, 720],
    ['small window', 960, 540],
    ['phone sideways', 750, 340],
    ['phone upright', 390, 664],
    ['desktop', 1920, 1080],
    ['tablet', 800, 600],
  ];

  it('knows where the home screen has two columns (the size regimes of the style sheets)', () => {
    expect(twoColumns(1280, 720)).toBe(true);
    expect(twoColumns(750, 340)).toBe(true);
    expect(twoColumns(960, 540)).toBe(true);
    expect(twoColumns(800, 600)).toBe(true);
    expect(twoColumns(390, 664)).toBe(false);
    expect(twoColumns(768, 1024)).toBe(false);
    expect(twoColumns(412, 400)).toBe(false);
  });

  it('reads the room a screen marks for the racer, in the canvas\' own pixels', () => {
    const canvas = { left: 20, top: 10, right: 410, bottom: 674 };
    const first = slotRoom({ left: 30, top: 80, right: 400, bottom: 210 }, canvas, null);
    expect(first).toEqual({ left: 10, top: 70, right: 380, bottom: 200 });
    // nothing moved (or by a rounding error): the very same object, so nothing is framed anew
    expect(slotRoom({ left: 30.4, top: 80, right: 400, bottom: 209.5 }, canvas, first)).toBe(first);
    expect(slotRoom({ left: 30, top: 80, right: 400, bottom: 240 }, canvas, first)).toEqual({ left: 10, top: 70, right: 380, bottom: 230 });
    // a screen that is not on show has a box without a size
    expect(slotRoom({ left: 0, top: 0, right: 0, bottom: 0 }, canvas, first)).toBeNull();
  });

  for (const [name, w, h] of screens) {
    it(`puts the hero where its framing says on a ${name}`, () => {
      const framing = heroFraming(w, h);
      expect(framing.x).toBeGreaterThan(0.1);
      expect(framing.x).toBeLessThan(0.95);
      expect(framing.size).toBeGreaterThan(0.05);
      expect(framing.size).toBeLessThan(0.35);
      const stand = standFor(framing, w / h, { side: 0, lift: 0 } as Stand);
      const d = distanceFor(framing);
      // the camera stands at (side, lift, 1) * d from the hero
      const aim = aimAt(-stand.side * d, -stand.lift * d, -d, framing.x, framing.y, framing.fov, w / h, { pitch: 0, yaw: 0 });
      const at = project(-stand.side * d, -stand.lift * d, -d, aim, framing.fov, w / h);
      expect(at.x).toBeCloseTo(framing.x, 4);
      expect(at.y).toBeCloseTo(framing.y, 4);
      // and, where the hero is in the lower half, it looks straight down the deck (or as far left as asked)
      if (framing.y > 0.6) expect(aim.yaw).toBeCloseTo(framing.turn ?? 0, 1);
      expect(stand.lift).toBeGreaterThan(0);
    });

    it(`shows a full lobby of eight inside the width of a ${name}`, () => {
      const row = rowSpan(MAX_RACERS);
      const framing = lobbyFraming(w, h, row.width);
      // no room for a row under the panel: nobody is shown
      if (!framing) return;
      const d = distanceFor(framing);
      const halfView = d * Math.tan((framing.fov * RAD) / 2) * (w / h);
      expect(row.width / 2 + SLOT_SPACING / 2).toBeLessThanOrEqual(halfView);
    });
  }

  it('shows the whole hero, horns to ring, in the room the menus leave', () => {
    for (const tall of [1.3, 1.55, 2.0]) {
      for (const [w, h, room] of [
        [1280, 720, { left: 672, top: 518, right: 1212, bottom: 720 }],
        [1280, 720, { left: 672, top: 445, right: 1280, bottom: 720 }],
        [750, 340, { left: 377, top: 224, right: 750, bottom: 340 }],
        [390, 664, { left: 0, top: 64, right: 390, bottom: 194 }],
      ] as const) {
        const framing = heroFraming(w, h, tall, room);
        const pxPerM = (framing.size * h) / KART_HEIGHT;
        const head = framing.y * h - (tall - KART_CENTRE_Y) * pxPerM;
        const ground = framing.y * h + KART_CENTRE_Y * pxPerM;
        expect(head).toBeGreaterThanOrEqual(room.top + 3);
        expect(ground).toBeLessThanOrEqual(room.bottom - 8);
        expect(framing.x * w).toBeGreaterThan(room.left);
        expect(framing.x * w).toBeLessThan(room.right);
      }
    }
    // and without being told, under the racer card of today's home screen: never behind it
    for (const tall of [1.3, 2.0]) {
      const framing = heroFraming(1280, 720, tall);
      const pxPerM = (framing.size * 720) / KART_HEIGHT;
      expect(framing.y * 720 - (tall - KART_CENTRE_Y) * pxPerM).toBeGreaterThanOrEqual(518 + 8);
    }
  });

  it('shows no row of racers where the lobby panel covers the screen, unless the menus make room', () => {
    const row = rowSpan(4);
    expect(lobbyFraming(750, 340, row.width)).toBeNull();
    expect(lobbyFraming(390, 664, row.width)).toBeNull();
    expect(lobbyFraming(1280, 720, row.width)).not.toBeNull();
    const made = lobbyFraming(390, 664, row.width, 1.8, { left: 0, top: 0, right: 390, bottom: 96 });
    expect(made).not.toBeNull();
    expect((made as { y: number }).y).toBeLessThan(0.2);
  });

  it('never moves a seat when the room fills up', () => {
    const seen = new Set<number>();
    for (let i = 0; i < MAX_RACERS; i++) seen.add(slotOffset(i));
    expect(seen.size).toBe(MAX_RACERS);
    expect(slotOffset(0)).toBe(0);
    expect(rowSpan(1).width).toBe(0);
    expect(rowSpan(2)).toEqual({ centre: SLOT_SPACING / 2, width: SLOT_SPACING });
    expect(rowSpan(8).width).toBeCloseTo(SLOT_SPACING * 7);
  });
});

describe('menu backdrop: the circuit', () => {
  const circuit = buildCircuit(
    [
      [0, 0, 0],
      [40, 4, 0],
      [40, 8, 40],
      [0, 4, 40],
    ],
    128,
  );

  it('is sampled at even steps with unit directions and a banked, square "up"', () => {
    const step = circuit.length / circuit.count;
    for (let i = 0; i < circuit.count; i++) {
      const a = i * 3;
      const b = ((i + 1) % circuit.count) * 3;
      const gap = Math.hypot(circuit.pos[b]! - circuit.pos[a]!, circuit.pos[b + 1]! - circuit.pos[a + 1]!, circuit.pos[b + 2]! - circuit.pos[a + 2]!);
      expect(gap).toBeGreaterThan(step * 0.8);
      expect(gap).toBeLessThan(step * 1.2);
      expect(Math.hypot(circuit.dir[a]!, circuit.dir[a + 1]!, circuit.dir[a + 2]!)).toBeCloseTo(1, 4);
      expect(Math.hypot(circuit.up[a]!, circuit.up[a + 1]!, circuit.up[a + 2]!)).toBeCloseTo(1, 4);
      expect(circuit.up[a + 1]!).toBeGreaterThan(0.3);
      expect(Math.abs(circuit.dir[a]! * circuit.up[a]! + circuit.dir[a + 1]! * circuit.up[a + 1]! + circuit.dir[a + 2]! * circuit.up[a + 2]!)).toBeLessThan(1e-4);
    }
  });

  it('wraps: one lap on is the same place', () => {
    const a = [0, 0, 0];
    const b = [0, 0, 0];
    sampleCircuit(circuit.pos, circuit.count, 0.25, a);
    sampleCircuit(circuit.pos, circuit.count, 3.25, b);
    expect(b[0]).toBeCloseTo(a[0]!, 4);
    expect(b[2]).toBeCloseTo(a[2]!, 4);
    sampleCircuit(circuit.pos, circuit.count, -0.75, b);
    expect(b[0]).toBeCloseTo(a[0]!, 4);
  });
});
