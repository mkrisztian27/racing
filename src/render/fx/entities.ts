/**
 * Draws what the items put into the world. Visuals are created when an entity appears in
 * world.entities and released when it is gone; each is drawn at the pose interpolated between the
 * last two ticks, standing on its own track frame.
 */
import type { Vec3 } from '@/core/math';
import type { IWorld } from '@/core/sim';
import type { FxContext } from './context';
import { EntityPainter, type EntityVisual } from './entity-painter';
import type { BodyKind, BodyPool, Detail } from './models';
import { ENTITY, type Rgb } from './palette';

const MAX_VISUALS = 64;
const RECENT = 8;

export class EntityLayer {
  readonly bodies: Record<BodyKind, BodyPool>;
  private readonly painter: EntityPainter;
  private readonly free: EntityVisual[] = [];
  private readonly active: EntityVisual[] = [];
  private readonly byId = new Map<number, EntityVisual>();
  // Normals of the last few entities to disappear: their "gone" event may arrive after the list changed.
  private readonly recentId = new Int32Array(RECENT).fill(-1);
  private readonly recentNormal = new Float32Array(RECENT * 3);
  private recentCursor = 0;

  constructor(detail: Detail = 1) {
    this.painter = new EntityPainter(detail);
    this.bodies = this.painter.bodies;
    for (let i = 0; i < MAX_VISUALS; i++)
      this.free.push({
        id: -1,
        kind: 'bolt',
        shown: 0,
        seen: false,
        trailAcc: 0,
        bounces: 0,
        squashT: 0,
        nx: 0,
        ny: 1,
        nz: 0,
      });
  }

  /** Triangles the bodies will draw this frame. */
  get triangles(): number {
    const b = this.bodies;
    return (
      b.bolt.count * b.bolt.triangles +
      b.seeker.count * b.seeker.triangles +
      b.mine.count * b.mine.triangles +
      b.comet.count * b.comet.triangles +
      b.rock.count * b.rock.triangles
    );
  }

  /** Rocks thrown out of a comet impact. */
  throwDebris(at: Vec3, up: Vec3, count: number): void {
    this.painter.throwChunks(at, up, count, ENTITY.comet, 0.45, 12);
  }

  /** Solid chunks thrown out of anything that breaks (see EntityPainter.throwChunks). */
  throwChunks(
    at: Vec3,
    up: Vec3,
    count: number,
    color: Rgb,
    size: number,
    speed: number,
    flat = 1,
    inherit: Vec3 | null = null,
  ): void {
    this.painter.throwChunks(at, up, count, color, size, speed, flat, inherit);
  }

  /** Entities currently being drawn. */
  get count(): number {
    return this.active.length;
  }

  has(id: number): boolean {
    return this.byId.has(id);
  }

  /** The surface normal under an entity that exists or has just gone. False if it was never seen. */
  normalOf(id: number, out: Vec3): boolean {
    const v = this.byId.get(id);
    if (v) {
      out.x = v.nx;
      out.y = v.ny;
      out.z = v.nz;
      return true;
    }
    for (let i = 0; i < RECENT; i++) {
      if (this.recentId[i] !== id) continue;
      out.x = this.recentNormal[i * 3]!;
      out.y = this.recentNormal[i * 3 + 1]!;
      out.z = this.recentNormal[i * 3 + 2]!;
      return true;
    }
    return false;
  }

  reset(): void {
    while (this.active.length > 0) this.free.push(this.active.pop()!);
    this.byId.clear();
    this.recentId.fill(-1);
    this.painter.clearDebris();
  }

  update(ctx: FxContext, world: IWorld, alpha: number, dt: number): void {
    for (let i = 0; i < this.active.length; i++) this.active[i]!.seen = false;
    this.painter.setEye(ctx.eye.x, ctx.eye.y, ctx.eye.z);
    this.painter.begin(dt);

    const list = world.entities;
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      let v = this.byId.get(e.id);
      if (!v) {
        v = this.free.pop();
        if (!v) continue; // more entities than the pool: the extra ones go undrawn this frame
        v.id = e.id;
        v.kind = e.kind;
        v.shown = 0;
        v.trailAcc = 0;
        v.bounces = e.bounces;
        v.squashT = 0;
        this.active.push(v);
        this.byId.set(e.id, v);
      }
      v.seen = true;
      v.shown += dt;
      this.painter.draw(ctx, world, e, v, alpha, dt);
    }

    for (let i = this.active.length - 1; i >= 0; i--) {
      const v = this.active[i]!;
      if (v.seen) continue;
      const slot = this.recentCursor;
      this.recentCursor = (slot + 1) % RECENT;
      this.recentId[slot] = v.id;
      this.recentNormal[slot * 3] = v.nx;
      this.recentNormal[slot * 3 + 1] = v.ny;
      this.recentNormal[slot * 3 + 2] = v.nz;
      this.byId.delete(v.id);
      this.active[i] = this.active[this.active.length - 1]!;
      this.active.pop();
      this.free.push(v);
    }

    this.painter.end();
  }

  dispose(): void {
    this.painter.dispose();
  }
}
