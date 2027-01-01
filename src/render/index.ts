/**
 * Rendering entry point. PLACEHOLDER renderer: a flat-shaded road and a box per kart, just enough
 * to see a race. The real renderer (design §10) replaces this file's body; keep the factory.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  Scene,
  TorusKnotGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { IWorld, SimEvent } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { PilotId } from '@/core/types';
import type { CameraMode, GameRenderer, RendererOptions, RenderStats } from '@/core/view';

function roadMesh(track: TrackRuntime): Mesh[] {
  return track.ribbons.map((rb) => {
    const rows = rb.closed ? rb.n + 1 : rb.n;
    const positions = new Float32Array(rows * 2 * 3);
    for (let row = 0; row < rows; row++) {
      const i = row % rb.n;
      const w = rb.halfWidth[i]!;
      for (let side = 0; side < 2; side++) {
        const sgn = side === 0 ? -1 : 1;
        for (let c = 0; c < 3; c++) {
          positions[(row * 2 + side) * 3 + c] = rb.pos[i * 3 + c]! + rb.right[i * 3 + c]! * w * sgn;
        }
      }
    }
    const index: number[] = [];
    for (let row = 0; row < rows - 1; row++) {
      const a = row * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    return new Mesh(geo, new MeshLambertMaterial({ color: rb.index === 0 ? 0x2a3358 : 0x3a2a58, side: DoubleSide }));
  });
}

class PlaceholderRenderer implements GameRenderer {
  private readonly gl: WebGLRenderer;
  private scene = new Scene();
  private readonly camera = new PerspectiveCamera(70, 1, 0.1, 2000);
  private world: IWorld | null = null;
  private localKart = 0;
  private karts: Mesh[] = [];
  private spinner: Mesh | null = null;
  private mode: CameraMode = 'chase';
  private fps = 60;
  private readonly m = new Matrix4();
  private readonly vx = new Vector3();
  private readonly vy = new Vector3();
  private readonly vz = new Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private options: RendererOptions,
  ) {
    this.gl = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.resize();
  }

  setOptions(options: Partial<RendererOptions>): void {
    this.options = { ...this.options, ...options };
  }

  resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private reset(): void {
    this.scene = new Scene();
    this.scene.background = new Color(0x070a1a);
    const sun = new DirectionalLight(0xffffff, 2);
    sun.position.set(0.4, 1, 0.3);
    this.scene.add(sun, new HemisphereLight(0x9fd8ff, 0x1a0633, 1.2));
    this.karts = [];
    this.spinner = null;
    this.world = null;
  }

  showMenu(_lineup: { pilot: PilotId; seat: number; name: string }[]): void {
    this.reset();
    this.spinner = new Mesh(new TorusKnotGeometry(1.1, 0.35, 160, 24), new MeshLambertMaterial({ color: 0x29e6ff }));
    this.scene.add(this.spinner);
    this.camera.position.set(0, 0, 6);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(0, 0, 0);
  }

  async loadRace(track: TrackRuntime, world: IWorld, localKart: number): Promise<void> {
    this.reset();
    this.world = world;
    this.localKart = localKart;
    this.scene.add(...roadMesh(track));
    for (const k of world.karts) {
      const mesh = new Mesh(new BoxGeometry(1.6, 0.8, 2.4), new MeshLambertMaterial({ color: new Color(SEAT_COLORS[k.setup.seat % SEAT_COLORS.length]) }));
      mesh.matrixAutoUpdate = false;
      this.karts.push(mesh);
      this.scene.add(mesh);
    }
  }

  setCamera(mode: CameraMode): void {
    this.mode = mode;
  }

  handleEvents(_events: readonly SimEvent[]): void {}

  render(alpha: number, dt: number): void {
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    const world = this.world;
    if (this.spinner) {
      this.spinner.rotation.x += dt * 0.4;
      this.spinner.rotation.y += dt * 0.6;
    }
    if (world) {
      world.karts.forEach((k, i) => {
        const mesh = this.karts[i];
        if (!mesh) return;
        this.vz.set(
          -(k.prevFwd.x + (k.fwd.x - k.prevFwd.x) * alpha),
          -(k.prevFwd.y + (k.fwd.y - k.prevFwd.y) * alpha),
          -(k.prevFwd.z + (k.fwd.z - k.prevFwd.z) * alpha),
        ).normalize();
        this.vy.set(k.up.x, k.up.y, k.up.z);
        this.vx.crossVectors(this.vy, this.vz).normalize();
        this.vy.crossVectors(this.vz, this.vx);
        this.m.makeBasis(this.vx, this.vy, this.vz);
        this.m.setPosition(
          k.prevPos.x + (k.pos.x - k.prevPos.x) * alpha + k.up.x * 0.4,
          k.prevPos.y + (k.pos.y - k.prevPos.y) * alpha + k.up.y * 0.4,
          k.prevPos.z + (k.pos.z - k.prevPos.z) * alpha + k.up.z * 0.4,
        );
        mesh.matrix.copy(this.m);
      });
      const me = world.karts[this.localKart] ?? world.karts[0];
      if (me) {
        const back = this.mode === 'lookBack' ? -1 : 1;
        this.camera.up.set(me.up.x, me.up.y, me.up.z);
        this.camera.position.set(
          me.pos.x - me.fwd.x * 7 * back + me.up.x * 3.2,
          me.pos.y - me.fwd.y * 7 * back + me.up.y * 3.2,
          me.pos.z - me.fwd.z * 7 * back + me.up.z * 3.2,
        );
        this.camera.lookAt(me.pos.x + me.fwd.x * 5 * back, me.pos.y + me.fwd.y * 5 * back, me.pos.z + me.fwd.z * 5 * back);
      }
    }
    this.gl.render(this.scene, this.camera);
  }

  stats(): RenderStats {
    const info = this.gl.info.render;
    return { fps: this.fps, drawCalls: info.calls, triangles: info.triangles, quality: 'medium', resolutionScale: 1 };
  }

  dispose(): void {
    this.gl.dispose();
  }
}

export function createRenderer(canvas: HTMLCanvasElement, options: RendererOptions): GameRenderer {
  return new PlaceholderRenderer(canvas, options);
}
