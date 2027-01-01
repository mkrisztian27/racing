import { describe, expect, it } from 'vitest';
import { EDGE_JUNCTION, SURF_GAP, SURF_TUNNEL, makeFrame, makeTrackPos, type TrackRuntime } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { makeTestTrack } from '../../../tools/render-preview/testTrack';
import { PALETTES } from '../core/palette';
import { buildTrackGeometry, triangleCount, wallMarks } from './geometry';
import { MeshBuilder } from './meshBuilder';
import { LOW_WALL_HEIGHT, RibbonReader, WALL_HEIGHT, addRibbon } from './ribbonGeometry';
import type { MeshData } from './meshBuilder';

const track = buildTrack(makeTestTrack('megacity'));
const geometry = buildTrackGeometry(track, PALETTES.megacity);
const meshes = Object.entries(geometry) as [string, MeshData][];

/**
 * Walks a ribbon in 10 cm steps and compares "the simulation has a floor here" (the nearest
 * sample is not a gap) with "a road triangle is drawn here". Returns the metres of gap found and
 * throws on the first place where the picture and the simulation disagree.
 */
function roadHoles(t: TrackRuntime, ribbon: number, road: MeshData): number {
  const rb = t.ribbons[ribbon]!;
  const covered = new Uint8Array(Math.ceil(rb.length * 10) + 1);
  for (let i = 0; i < road.indices.length; i += 3) {
    const ss = [0, 1, 2].map((c) => road.uvs[road.indices[i + c]! * 4 + 1]!);
    const from = Math.min(...ss);
    const to = Math.max(...ss);
    for (let c = Math.ceil(from * 10 - 1e-3); c <= Math.floor(to * 10 + 1e-3); c++) covered[c] = 1;
  }
  const f = makeFrame();
  let holes = 0;
  for (let c = 1; c < covered.length - 1; c++) {
    const s = c / 10;
    // right on a cut either answer is fine
    const cut = Math.abs((s / rb.step) % 1 - 0.5) < 0.06;
    const floor = (t.frameAt(ribbon, s, f).surface & SURF_GAP) === 0;
    if (!floor) holes += 0.1;
    if (!cut && floor !== (covered[c] === 1)) throw new Error(`${t.def.id} ribbon ${ribbon} s=${s}: floor=${floor} but drawn=${covered[c] === 1}`);
  }
  return holes;
}

describe('real tracks', () => {
  const reals = Object.values(TRACK_DEFS).map((def) => buildTrack(def));

  it('draws road exactly where the simulation has a floor, to the half step', () => {
    let gaps = 0;
    for (const t of reals) {
      const g = buildTrackGeometry(t, PALETTES[t.def.theme]);
      gaps += roadHoles(t, 0, g.road);
    }
    expect(gaps).toBeGreaterThan(10); // the rooftop jump and the hull jump
  });

  it('cuts walls where the nearest sample says the edge changes', () => {
    for (const t of reals) {
      for (const rb of t.ribbons) {
        const r = new RibbonReader(rb);
        const f = makeFrame();
        for (let k = 0; k < r.spans; k++) {
          const mid = ((r.x(k) + r.x(k + 1)) / 2) * rb.step;
          t.frameAt(rb.index, mid, f);
          expect(r.edgeKind(k, -1), `${t.def.id} ${rb.id} s=${mid}`).toBe(f.edgeL);
          expect(r.edgeKind(k, 1), `${t.def.id} ${rb.id} s=${mid}`).toBe(f.edgeR);
          expect(r.surface(k)).toBe(f.surface);
        }
      }
    }
  });

  it('never stands a shortcut tunnel on the main road', () => {
    let tunnels = 0;
    for (const t of reals) {
      for (const rb of t.ribbons.slice(1)) {
        const r = new RibbonReader(rb);
        for (let k = 0; k < r.spans; k++) {
          if (r.isTunnel(k)) tunnels++;
          if (r.edgeKind(k, -1) === EDGE_JUNCTION || r.edgeKind(k, 1) === EDGE_JUNCTION) expect(r.isTunnel(k)).toBe(false);
        }
        // and as built: nothing of the shortcut rises over the drivable width of the main road
        const out = { road: new MeshBuilder(), body: new MeshBuilder(), neon: new MeshBuilder(), glass: new MeshBuilder() };
        addRibbon(rb, PALETTES[t.def.theme], out);
        const body = out.body.build().positions;
        const at = makeTrackPos();
        const f = makeFrame();
        for (const link of t.main.links) {
          for (let v = 0; v < body.length; v += 3) {
            t.locate(0, (link.from + link.to) / 2, { x: body[v]!, y: body[v + 1]!, z: body[v + 2]! }, at, 40);
            t.frameAt(0, at.s, f);
            const over = Math.abs(at.d) < f.halfWidth - 0.6 && at.h > 1.4 && at.h < 12;
            expect(over, `${t.def.id} ${rb.id}: shortcut geometry over the main road at s=${at.s.toFixed(0)} d=${at.d.toFixed(1)} h=${at.h.toFixed(1)}`).toBe(false);
          }
        }
      }
    }
    expect(tunnels).toBeGreaterThan(20); // the maintenance tube and the cave are still roofed
  });

  it('gives every tunnel and glass tube a portal or collar at both ends', () => {
    for (const t of reals) {
      for (const rb of t.ribbons) {
        const r = new RibbonReader(rb);
        let mouths = 0;
        for (let k = 0; k < r.spans; k++) {
          if (r.isTunnel(k) && !r.isTunnel(k - 1)) mouths++;
          if (r.isTunnel(k) && !r.isTunnel(k + 1)) mouths++;
        }
        const flagged = rb.surface.some((v) => (v & SURF_TUNNEL) !== 0);
        if (flagged) expect(mouths, `${t.def.id} ${rb.id}`).toBe(2);
        const plain = { road: new MeshBuilder(), body: new MeshBuilder(), neon: new MeshBuilder(), glass: new MeshBuilder() };
        addRibbon({ ...rb, surface: new Uint8Array(rb.n) }, PALETTES[t.def.theme], plain);
        const real = { road: new MeshBuilder(), body: new MeshBuilder(), neon: new MeshBuilder(), glass: new MeshBuilder() };
        addRibbon(rb, PALETTES[t.def.theme], real);
        if (flagged) expect(real.body.triangleCount).toBeGreaterThan(plain.body.triangleCount + 2 * 36 - 1);
      }
    }
  });

  it('lowers the wall where megacity cross-traffic comes through it', () => {
    const city = reals.find((t) => t.def.id === 'megacity')!;
    const marks = wallMarks(city)[0]!;
    const r = new RibbonReader(city.main, marks);
    const crossing = city.tags.get('intersection')!.s;
    let low = 0;
    for (let k = 0; k < r.spans; k++) {
      const s = r.s(k);
      const h = r.wallHeight(k, 1);
      if (Math.abs(s - crossing) < 5) {
        expect(h).toBe(LOW_WALL_HEIGHT);
        expect(r.wallHeight(k, -1)).toBe(LOW_WALL_HEIGHT);
        low++;
      } else if (Math.abs(s - crossing) > 14 && city.main.edgeR[r.sampleOf(k)] === 0 && !r.isGap(k)) {
        expect(h).toBe(WALL_HEIGHT);
      }
    }
    expect(low).toBeGreaterThan(3);
    // tracks without cross-traffic keep every wall
    for (const t of reals.filter((x) => x.def.id !== 'megacity')) expect(wallMarks(t).every((m) => m.lowL.every((v) => v === 0) && m.lowR.every((v) => v === 0))).toBe(true);
  });
});

describe('track geometry', () => {
  it('has no non-finite vertex and no index out of range', () => {
    for (const [name, m] of meshes) {
      expect(m.positions.every(Number.isFinite), name).toBe(true);
      const vertices = m.positions.length / 3;
      for (const i of m.indices) expect(i).toBeLessThan(vertices);
    }
  });

  it('builds every part the test loop asks for', () => {
    for (const [name, m] of meshes) expect(m.indices.length, name).toBeGreaterThan(0);
  });

  it('leaves the road out over a gap', () => {
    const main = track.main;
    let gapSamples = 0;
    for (let i = 0; i < main.n; i++) if (main.surface[i]! & SURF_GAP) gapSamples++;
    expect(gapSamples).toBeGreaterThan(3);
    expect(roadHoles(track, 0, geometry.road)).toBeGreaterThan(gapSamples * main.step - 0.5);
  });

  it('follows the track frame: the road faces down at the top of the loop', () => {
    const { positions, uvs } = geometry.road;
    let top = 0;
    for (let v = 1; v < positions.length / 3; v++) if (positions[v * 3 + 1]! > positions[top * 3 + 1]!) top = v;
    expect(positions[top * 3 + 1]).toBeGreaterThan(35);
    // the two road-edge vertices of the highest row are level: the road is flat across, not tilted by world up
    const mate = top % 2 === 0 ? top + 1 : top - 1;
    expect(Math.abs(positions[top * 3 + 1]! - positions[mate * 3 + 1]!)).toBeLessThan(0.5);
    expect(uvs[top * 4 + 2]).toBeGreaterThan(5); // half-width travels with the vertex
    // walls there hang BELOW the road in world terms, because "up" points at the loop's centre
    const body = geometry.body.positions;
    let highest = -Infinity;
    for (let v = 0; v < body.length / 3; v++) highest = Math.max(highest, body[v * 3 + 1]!);
    expect(highest).toBeLessThan(positions[top * 3 + 1]! + 0.7);
  });

  it('winds every lit triangle to agree with its stored normal', () => {
    const { positions, normals, indices } = geometry.body;
    let wrong = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
      const ux = positions[b]! - positions[a]!;
      const uy = positions[b + 1]! - positions[a + 1]!;
      const uz = positions[b + 2]! - positions[a + 2]!;
      const vx = positions[c]! - positions[a]!;
      const vy = positions[c + 1]! - positions[a + 1]!;
      const vz = positions[c + 2]! - positions[a + 2]!;
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      if (nx * normals[a]! + ny * normals[a + 1]! + nz * normals[a + 2]! < -1e-6) wrong++;
    }
    expect(wrong).toBe(0);
  });

  it('stays far inside the phone triangle budget on every track and theme', () => {
    expect(triangleCount(geometry)).toBeLessThan(60_000);
    for (const def of Object.values(TRACK_DEFS)) {
      const g = buildTrackGeometry(buildTrack(def), PALETTES[def.theme]);
      expect(triangleCount(g), def.id).toBeLessThan(60_000);
    }
  });
});
