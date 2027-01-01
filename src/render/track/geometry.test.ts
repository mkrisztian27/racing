import { describe, expect, it } from 'vitest';
import { SURF_GAP } from '@/core/track';
import { buildTrack } from '@/sim/track/build';
import { TRACK_DEFS } from '@/tracks';
import { makeTestTrack } from '../../../tools/render-preview/testTrack';
import { PALETTES } from '../core/palette';
import { buildTrackGeometry, triangleCount } from './geometry';
import type { MeshData } from './meshBuilder';

const track = buildTrack(makeTestTrack('megacity'));
const geometry = buildTrackGeometry(track, PALETTES.megacity);
const meshes = Object.entries(geometry) as [string, MeshData][];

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
    let gapSegments = 0;
    for (let i = 0; i < main.n; i++) {
      if (main.surface[i]! & SURF_GAP && main.surface[(i + 1) % main.n]! & SURF_GAP) gapSegments++;
    }
    expect(gapSegments).toBeGreaterThan(3);
    expect(geometry.road.indices.length / 3).toBe((main.n - gapSegments) * 2);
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
