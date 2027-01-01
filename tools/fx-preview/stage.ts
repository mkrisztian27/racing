/**
 * The stand-in race for the effects preview: a road, the real kart models driven along it at a
 * steady speed, the real item boxes, and entities moved by simple stand-in rules. Nothing here
 * is game logic — it only produces the state and the events the effects are fed in a real race.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { EntityKind, EntityState, KartSetup, KartState, RaceSetup, SimEvent } from '@/core/sim';
import { makeFrame, type TrackDef, type TrackRuntime } from '@/core/track';
import { PILOT_IDS, type Quality, type ThemeId } from '@/core/types';
import { createKartVisual, type KartVisual } from '@/render/karts';
import { PALETTES } from '@/render/core/palette';
import { createSurfaceItemBoxes, createSurfaceKit, type SurfaceItemBoxes, type SurfaceKit } from '@/render/surface';
import { buildTrack } from '@/sim/track/build';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

export const DT = 1 / 60;
const COMET_LOCK = 0.55;

/** The placeholder oval, turned rigidly about the start straight: 180° hangs the whole road upside-down. */
export function tiltedOval(degrees: number, theme: ThemeId = 'megacity'): TrackDef {
  const def = makeOvalDef('megacity', 'FX Preview', theme);
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const turn = (p: readonly [number, number, number]): [number, number, number] => [
    p[0] * c - p[1] * s,
    p[0] * s + p[1] * c,
    p[2],
  ];
  const up = turn([0, 1, 0]);
  return {
    ...def,
    main: { ...def.main, points: def.main.points.map((pt) => ({ ...pt, p: turn(pt.p), up })) },
  };
}

/** Stand-ins for the three worlds: what the effects have to read against. */
export type Backdrop = 'city' | 'space' | 'jungle';

export const BACKDROPS: Record<
  Backdrop,
  { sky: number; dark: number; light: number; edges: [number, number]; theme: ThemeId }
> = {
  // Dark neon megacity: navy road, neon kerbs.
  city: { sky: 0x070a1a, dark: 0x141a38, light: 0x1d2650, edges: [0x29e6ff, 0xff4fd8], theme: 'megacity' },
  // Orbital station: black space, a white deck.
  space: { sky: 0x000004, dark: 0xc9cfdd, light: 0xe6e9f2, edges: [0x4dd2ff, 0xffb020], theme: 'orbital' },
  // Alien jungle: green everywhere, a pale earth road.
  jungle: { sky: 0x1f6a3a, dark: 0x6e8a4a, light: 0x82a055, edges: [0xd6ff6b, 0xff8a4d], theme: 'alien' },
};

function roadMesh(track: TrackRuntime, backdrop: Backdrop): Group {
  const group = new Group();
  const rb = track.main;
  const rows = rb.n + 1;
  const road = new Float32Array(rows * 2 * 3);
  const colors = new Float32Array(rows * 2 * 3);
  const edges: Float32Array[] = [new Float32Array(rows * 2 * 3), new Float32Array(rows * 2 * 3)];
  const look = BACKDROPS[backdrop];
  const dark = new Color(look.dark);
  const light = new Color(look.light);
  for (let row = 0; row < rows; row++) {
    const i = row % rb.n;
    const w = rb.halfWidth[i]!;
    // Alternating bands every few metres so speed is readable.
    const band = Math.floor((i * rb.step) / 6) % 2 === 0 ? dark : light;
    for (let side = 0; side < 2; side++) {
      const sgn = side === 0 ? -1 : 1;
      for (let c = 0; c < 3; c++) {
        const centre = rb.pos[i * 3 + c]!;
        const right = rb.right[i * 3 + c]!;
        const up = rb.up[i * 3 + c]!;
        road[(row * 2 + side) * 3 + c] = centre + right * w * sgn;
        // Edge strips: side 0 of each strip is the road edge, side 1 is 0.5 m further in, slightly raised.
        edges[side]![row * 2 * 3 + c] = centre + right * w * sgn + up * 0.03;
        edges[side]![(row * 2 + 1) * 3 + c] = centre + right * (w - 0.5) * sgn + up * 0.03;
      }
      colors[(row * 2 + side) * 3] = band.r;
      colors[(row * 2 + side) * 3 + 1] = band.g;
      colors[(row * 2 + side) * 3 + 2] = band.b;
    }
  }
  const index: number[] = [];
  for (let row = 0; row < rows - 1; row++) {
    const a = row * 2;
    index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(road, 3));
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.setIndex(index);
  group.add(new Mesh(geo, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide })));
  edges.forEach((positions, side) => {
    const strip = new BufferGeometry();
    strip.setAttribute('position', new BufferAttribute(positions, 3));
    strip.setIndex(index);
    group.add(new Mesh(strip, new MeshBasicMaterial({ color: look.edges[side]!, side: DoubleSide })));
  });
  return group;
}

function kartMesh(seat: number): Mesh {
  const body = new BoxGeometry(1.6, 0.6, 2.4);
  body.translate(0, 0.45, 0);
  const mesh = new Mesh(
    body,
    new MeshBasicMaterial({ color: new Color(SEAT_COLORS[seat % SEAT_COLORS.length]) }),
  );
  const cab = new BoxGeometry(1.0, 0.5, 1.0);
  cab.translate(0, 1.0, 0.2);
  mesh.add(new Mesh(cab, new MeshBasicMaterial({ color: 0x101428 })));
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Where each preview kart sits relative to the local one: metres ahead, metres to the right. */
const FORMATION: readonly (readonly [number, number])[] = [
  [0, 0],
  [9, -3.5],
  [13, 3.5],
  [20, 0],
  [27, -4],
  [31, 4],
  [38, -1],
  [44, 2],
];

export interface Driver {
  s: number;
  d: number;
  speed: number;
  /** Height above the road and vertical speed, for jumps. */
  h: number;
  vh: number;
}

export class Stage {
  readonly track: TrackRuntime;
  readonly world: World;
  readonly group = new Group();
  readonly drivers: Driver[] = [];
  /** Events produced since the last drain, exactly as a race would hand them to the effects. */
  private events: SimEvent[] = [];
  private readonly karts: Mesh[] = [];
  /** The real kart models (absent with karts=box). */
  private readonly visuals: KartVisual[] = [];
  private readonly boxes: SurfaceItemBoxes;
  /** The road shaders' shared state: the item boxes draw with it, as in a race. */
  private readonly kit: SurfaceKit;
  private clock = 0;
  private readonly frame = makeFrame();
  /** Entities whose clock is stopped, so a showcase can hold one moment of their life. */
  readonly frozen = new Set<EntityState>();
  private nextEntity = 1;
  private readonly m = new Matrix4();
  private readonly vx = new Vector3();
  private readonly vy = new Vector3();
  private readonly vz = new Vector3();

  constructor(
    tilt: number,
    speed: number,
    backdrop: Backdrop = 'city',
    quality: Quality = 'high',
    realKarts = true,
  ) {
    this.track = buildTrack(tiltedOval(tilt, BACKDROPS[backdrop].theme));
    const list: KartSetup[] = FORMATION.map((_, i) => ({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: PILOT_IDS[i]!,
      human: i === 0,
      entrant: `e${i}`,
      upgrades: [],
    }));
    const setup: RaceSetup = {
      raceId: 1,
      trackId: 'megacity',
      laps: 3,
      speed: 'race',
      cpu: 'normal',
      seed: 1,
      karts: list,
    };
    this.world = createWorld(setup, this.track);
    this.group.add(roadMesh(this.track, backdrop));
    const theme = BACKDROPS[backdrop].theme;
    this.kit = createSurfaceKit(theme, PALETTES[theme], quality);
    this.boxes = createSurfaceItemBoxes(this.track, this.kit.ctx);
    this.group.add(this.boxes.group);
    FORMATION.forEach(([ahead, d], i) => {
      this.drivers.push({ s: 25 + ahead, d, speed, h: 0, vh: 0 });
      const mesh = kartMesh(i);
      this.karts.push(mesh);
      if (realKarts) {
        // The box only carries the pose; the model the game draws rides on it.
        const visual = createKartVisual(PILOT_IDS[i]!, i, quality);
        this.visuals.push(visual);
        mesh.geometry.dispose();
        mesh.geometry = new BufferGeometry();
        mesh.children[0]!.visible = false;
        mesh.add(visual.object);
      }
      this.group.add(mesh);
    });
    // Two steps so prevPos and pos are both valid before the first frame.
    this.step(0);
    this.step(0);
  }

  emit(ev: SimEvent): void {
    this.events.push(ev);
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  kart(i: number): KartState {
    return this.world.karts[i]!;
  }

  /** Puts a fabricated entity on the road `ahead` metres in front of a kart. */
  spawn(
    kind: EntityKind,
    owner: number,
    ahead: number,
    d: number,
    extra: Partial<EntityState> = {},
  ): EntityState {
    const drv = this.drivers[owner]!;
    const s = (drv.s + ahead + this.track.length) % this.track.length;
    const pos = this.track.toWorld(0, s, d, 0, { x: 0, y: 0, z: 0 });
    const e: EntityState = {
      id: owner * 4096 + this.nextEntity++,
      kind,
      owner,
      at: { ribbon: 0, s, d, h: 0 },
      vs: 0,
      vd: 0,
      age: 0,
      ttl: 6,
      bounces: 0,
      target: -1,
      phase: 0,
      radius: 1,
      pos,
      prevPos: { ...pos },
      ...extra,
    };
    this.world.entities.push(e);
    this.emit({ type: 'entitySpawn', id: e.id, kind, owner });
    return e;
  }

  /** Advances the stand-in race by dt: karts glide along the road, timers run down, entities move. */
  step(dt: number): void {
    const track = this.track;
    this.world.karts.forEach((k, i) => {
      const drv = this.drivers[i]!;
      k.prevPos = { ...k.pos };
      k.prevFwd = { ...k.fwd };
      k.prevUp = { ...k.up };
      const moving =
        k.respawnT > 0
          ? 0
          : k.spinT > 0
            ? drv.speed * 0.35
            : drv.speed * (k.boostT > 0 ? 1.25 : 1) * (k.warpT > 0 ? 1.6 : 1);
      drv.s = (drv.s + moving * dt) % track.length;
      if (drv.h > 0 || drv.vh > 0) {
        drv.vh -= 24 * dt;
        drv.h += drv.vh * dt;
        if (drv.h <= 0) {
          drv.h = 0;
          drv.vh = 0;
          this.emit({ type: 'land', kart: i, airTime: k.airTime });
        }
      }
      k.grounded = drv.h <= 0;
      k.airTime = k.grounded ? 0 : k.airTime + dt;
      const f = track.frameAt(0, drv.s, this.frame);
      track.toWorld(0, drv.s, drv.d, drv.h, k.pos);
      // A drifting kart points into the turn while it slides along the road.
      const yaw = k.driftDir * 0.32;
      const c = Math.cos(yaw);
      const s = Math.sin(yaw);
      k.fwd = { x: f.t.x * c + f.r.x * s, y: f.t.y * c + f.r.y * s, z: f.t.z * c + f.r.z * s };
      k.up = { ...f.n };
      k.vel = { x: f.t.x * moving, y: f.t.y * moving, z: f.t.z * moving };
      k.speed = moving;
      k.at = { ribbon: 0, s: drv.s, d: drv.d, h: drv.h };
      for (const timer of ['boostT', 'spinT', 'warpT', 'invulnT', 'shieldT'] as const)
        k[timer] = Math.max(0, k[timer] - dt);
      if (k.respawnT > 0) {
        k.respawnT = Math.max(0, k.respawnT - dt);
        if (k.respawnT === 0) this.emit({ type: 'respawn', kart: i });
      }
    });
    this.stepEntities(dt);
  }

  private stepEntities(dt: number): void {
    const track = this.track;
    const list = this.world.entities;
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i]!;
      e.prevPos = { ...e.pos };
      if (!this.frozen.has(e)) e.age += dt;
      e.at.s = (e.at.s + e.vs * dt + track.length) % track.length;
      e.at.d += e.vd * dt;
      const half = track.frameAt(0, e.at.s, this.frame).halfWidth - 1;
      if (e.kind === 'bolt' && Math.abs(e.at.d) > half) {
        e.at.d = Math.sign(e.at.d) * half;
        e.vd = -e.vd;
        e.bounces++;
      }
      if (e.kind === 'comet') {
        const locked = e.age >= e.ttl - COMET_LOCK;
        const target = this.drivers[e.target];
        if (!locked && target) {
          // Chase the point the target will have reached at impact.
          e.at.s = (target.s + target.speed * (e.ttl - e.age)) % track.length;
          e.at.d = target.d;
        }
        e.phase = locked ? 1 : 0;
      }
      if (e.kind === 'pulse') e.phase = (e.radius * e.age) / e.ttl;
      track.toWorld(0, e.at.s, e.at.d, e.at.h, e.pos);
      if (e.age >= e.ttl) {
        list.splice(i, 1);
        if (e.kind === 'comet') this.emit({ type: 'cometImpact', pos: { ...e.pos } });
        this.emit({ type: 'entityGone', id: e.id, kind: e.kind, why: 'expired', pos: { ...e.pos } });
      }
    }
  }

  /** Removes an entity as if it had hit something. */
  destroy(e: EntityState, why: 'hit' | 'blocked'): void {
    const i = this.world.entities.indexOf(e);
    if (i < 0) return;
    this.world.entities.splice(i, 1);
    this.emit({ type: 'entityGone', id: e.id, kind: e.kind, why, pos: { ...e.pos } });
  }

  /** The item box the "pickup" scenes use: the first one near the middle of the road. */
  get box(): { index: number; s: number; d: number } {
    const list = this.track.itemBoxes;
    let index = 0;
    for (let i = 0; i < list.length; i++) if (Math.abs(list[i]!.d) < Math.abs(list[index]!.d)) index = i;
    const b = list[index];
    return b ? { index, s: b.s, d: b.d } : { index: -1, s: 0, d: 0 };
  }

  /** Advances the kart models' own animation (lean, flames, bubble) by one step. */
  animate(dt: number): void {
    this.clock += dt;
    this.world.time = this.clock;
    this.visuals.forEach((visual, i) => visual.update(this.world.karts[i]!, dt, this.clock));
    this.kit.update(this.clock, dt);
    this.boxes.update(this.world, dt);
  }

  /** Moves the karts to the pose between the last two steps. */
  pose(alpha: number): void {
    this.world.karts.forEach((k, i) => {
      const mesh = this.karts[i]!;
      this.vz.set(-k.fwd.x, -k.fwd.y, -k.fwd.z);
      this.vy.set(k.up.x, k.up.y, k.up.z);
      this.vx.crossVectors(this.vy, this.vz).normalize();
      this.vz.crossVectors(this.vx, this.vy);
      this.m.makeBasis(this.vx, this.vy, this.vz);
      this.m.setPosition(
        k.prevPos.x + (k.pos.x - k.prevPos.x) * alpha,
        k.prevPos.y + (k.pos.y - k.prevPos.y) * alpha,
        k.prevPos.z + (k.pos.z - k.prevPos.z) * alpha,
      );
      mesh.matrix.copy(this.m);
      mesh.visible = k.respawnT <= 0 || Math.floor(k.respawnT * 12) % 2 === 0;
    });
  }

  dispose(): void {
    for (const visual of this.visuals) {
      visual.object.removeFromParent();
      visual.dispose();
    }
    this.boxes.group.removeFromParent();
    this.boxes.dispose();
    this.kit.dispose();
    this.group.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
    });
  }
}
