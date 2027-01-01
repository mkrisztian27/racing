/**
 * Accumulates triangles for one merged mesh. Plain arrays, no Three.js, so the track geometry can
 * be built and checked in Node tests.
 */
export type V3 = readonly [number, number, number];

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /**
   * 4 floats per vertex; meaning is up to the material (the road uses d, s, half-width, lift; lit
   * and flat meshes carry the quad's corner coordinates and the two numbers of its `tag`).
   */
  uvs: Float32Array;
  /** 4 floats per vertex, free for the material. */
  extras: Float32Array;
  /**
   * Two more sets of 4 floats per vertex, only on meshes whose builder wrote them (the road:
   * what stands at its edges, see ribbonGeometry.ts). Empty otherwise.
   */
  ctx: Float32Array;
  ctx2: Float32Array;
  indices: Uint32Array;
}

export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly extra: number[] = [];
  private readonly ctx: number[] = [];
  private readonly ctx2: number[] = [];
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

  /** Context floats for the vertex just added. A mesh either has them on every vertex or on none. */
  context(a: readonly number[], b: readonly number[]): void {
    this.ctx.push(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0);
    this.ctx2.push(b[0] ?? 0, b[1] ?? 0, b[2] ?? 0, b[3] ?? 0);
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /**
   * Two triangles a-b-c-d (in order around the quad), one flat colour, one normal. The corners
   * get the coordinates (0,0) (1,0) (1,1) (0,1); with `mirrored` the corners arrive in the order
   * d-c-b-a and still get the coordinates of a-b-c-d, so a caller that had to turn the winding
   * round keeps "u from a to b, v from a to d".
   *
   * `tag` is two more numbers, the same on all four corners, that tell the material what the
   * quad is part of (see QUAD in ribbonGeometry.ts); untagged quads carry zeros. A tag may go on
   * with (u at a, u at b): then u runs between those instead of 0..1, so a pattern can carry on
   * from one quad into the next.
   */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, color: V3, mirrored = false, tag: readonly number[] = NO_TAG): void {
    const i = this.vertex(a, n, color, mirrored ? UV01 : UV00);
    this.vertex(b, n, color, mirrored ? UV11 : UV10);
    this.vertex(c, n, color, mirrored ? UV10 : UV11);
    this.vertex(d, n, color, mirrored ? UV00 : UV01);
    if (tag !== NO_TAG) {
      const uv = this.uv;
      const u0 = tag[2] ?? 0;
      const u1 = tag[3] ?? 1;
      for (let o = uv.length - 16; o < uv.length; o += 4) {
        uv[o] = u0 + (u1 - u0) * uv[o]!;
        uv[o + 2] = tag[0] ?? 0;
        uv[o + 3] = tag[1] ?? 0;
      }
    }
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  build(): MeshData {
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.nor),
      colors: new Float32Array(this.col),
      uvs: new Float32Array(this.uv),
      extras: new Float32Array(this.extra),
      ctx: new Float32Array(this.ctx),
      ctx2: new Float32Array(this.ctx2),
      indices: new Uint32Array(this.idx),
    };
  }
}

const ZERO4: readonly number[] = [0, 0, 0, 0];
const NO_TAG: readonly number[] = [0, 0];
const UV00: readonly number[] = [0, 0];
const UV10: readonly number[] = [1, 0];
const UV11: readonly number[] = [1, 1];
const UV01: readonly number[] = [0, 1];
