/**
 * Accumulates triangles for one merged mesh. Plain arrays, no Three.js, so the track geometry can
 * be built and checked in Node tests.
 */
export type V3 = readonly [number, number, number];

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** 4 floats per vertex; meaning is up to the material (the road uses d, s, half-width, lift). */
  uvs: Float32Array;
  /** 4 floats per vertex, free for the material. */
  extras: Float32Array;
  indices: Uint32Array;
}

export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly extra: number[] = [];
  private readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  vertex(p: V3, n: V3, c: V3, uv: readonly number[] = ZERO4, extra: readonly number[] = ZERO4): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(uv[0] ?? 0, uv[1] ?? 0, uv[2] ?? 0, uv[3] ?? 0);
    this.extra.push(extra[0] ?? 0, extra[1] ?? 0, extra[2] ?? 0, extra[3] ?? 0);
    return this.pos.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** Two triangles a-b-c-d (in order around the quad), one flat colour, one normal. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, color: V3): void {
    const i = this.vertex(a, n, color, [0, 0]);
    this.vertex(b, n, color, [1, 0]);
    this.vertex(c, n, color, [1, 1]);
    this.vertex(d, n, color, [0, 1]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  build(): MeshData {
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.nor),
      colors: new Float32Array(this.col),
      uvs: new Float32Array(this.uv),
      extras: new Float32Array(this.extra),
      indices: new Uint32Array(this.idx),
    };
  }
}

const ZERO4: readonly number[] = [0, 0, 0, 0];
