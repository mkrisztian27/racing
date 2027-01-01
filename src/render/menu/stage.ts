/**
 * The place behind the menus: a launch deck floating in the nebula, a ringed planet, a ring
 * station, a skyline of towers, a circuit that loops behind the deck with karts racing round it,
 * cargo drones drifting past, and the racers of the line-up idling on the apron.
 *
 * One stage is built per renderer and kept while the menus are on screen. A new line-up (another
 * pilot picked, somebody joining the room) only swaps the karts that changed; the deck, the sky
 * and the traffic stay, and the camera glides to the new framing instead of jumping.
 *
 * Draw calls: sky 3, planet 1, deck 2 (lit, lights), station 1, pads 1, name tags 1 (lobby), 2 per
 * racer, 2 per kart on the circuit (2 / 3 / 4 by tier) and 1 per drone (2 / 3 / 4). Nothing is
 * allocated per frame.
 */
import { Color, FogExp2, Group, Matrix4, Mesh, Quaternion, Scene, Vector2, Vector3, type BufferGeometry, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { KartState } from '@/core/sim';
import type { PilotId, Quality } from '@/core/types';
import { GeoBuilder } from '../karts/builder';
import { createKartVisual, type KartVisual } from '../karts';
import { createThemeSky, type ThemeSky } from '../sky';
import { buildCircuit, sampleCircuit, type Circuit, type P3 } from './circuit';
import { buildDeck, buildStation } from './deck';
import { idleKart, type MenuEntry } from './idle';
import { aimAt, beamLevel, distanceFor, HERO_MIN_ROOM, heroFraming, KART_CENTRE_Y, KART_HEIGHT, lobbyFraming, MAX_RACERS, roadLevel, rowSpan, scenicFraming, slotPosition, slotRoom, standFor, type Aim, type Framing, type FreeRect, type Stand } from './layout';
import { createDeckLights, type DeckLights } from './lights';
import { createPads, type Pads } from './pads';
import { createPlanet, type Planet } from './planet';
import { createDeckMaterial } from './surface';
import { createTags, type NameTag, type Tags } from './tags';

/** The home screen has a sky of its own: another seed and other gases than Halo Station's. */
const MENU_SKY_SEED = 0x5eed4e0;
/** The stage is turned by this much under the painted sky: it decides which nebula is behind the deck. */
const STAGE_YAW = 2.5;
/** Karts on the circuit by tier, always built at the Low tier: they are a few pixels tall. */
const TRAFFIC: Record<Quality, number> = { low: 2, medium: 3, high: 4 };
const DRONES: Record<Quality, number> = { low: 2, medium: 3, high: 4 };
const TRAFFIC_PILOTS: readonly PilotId[] = ['nova', 'zazz', 'pix', 'rook'];
/** Metres per second round the circuit. */
const TRAFFIC_SPEED = 30;
/** The karts on the circuit are drawn larger than life, or they would be specks. */
const TRAFFIC_SCALE = 1.9;

/**
 * The circuit: a tilted loop behind the deck, laid out for the home screen's camera. The far
 * straight crosses the band of sky above the menus from left to right, the road swoops down
 * past the right edge, dives under the deck's back edge (out of sight behind the menus' cards)
 * and climbs away again on the left.
 */
const CIRCUIT_POINTS: readonly P3[] = [
  [-50, 40, -84],
  [-14, 36, -80],
  [16, 32, -68],
  [36, 25, -50],
  [48, 15, -32],
  [40, 5, -19],
  [22, -4.5, -26],
  [0, -5.5, -29],
  [-24, -4.5, -28],
  [-44, 6, -36],
  [-62, 22, -55],
  [-66, 34, -76],
];

/** Seconds added to every stage's clock: previews and tests ask for "the picture at 12 s" without waiting for it. */
let clockOffset = 0;
export function setMenuClock(seconds: number): void {
  clockOffset = Number.isFinite(seconds) ? seconds : 0;
}

/**
 * What the menus tell the backdrop about themselves (optional; without it the backdrop goes by
 * the number of racers and by what the style sheets leave free today):
 *   screen  'lobby' when the line-up is a room's, even with one racer in it; 'home' otherwise
 *   free    the part of the screen the menus leave for the racers, CSS pixels
 */
export interface MenuRoom {
  screen?: 'home' | 'lobby';
  free?: FreeRect | null;
}
let room: MenuRoom = {};
let roomVersion = 0;
export function setMenuRoom(next: MenuRoom | null): void {
  const free = next?.free ? { left: next.free.left, top: next.free.top, right: next.free.right, bottom: next.free.bottom } : null;
  room = { screen: next?.screen, free };
  roomVersion++;
}

/** The box a screen keeps empty for the racer (see src/ui/screens/home.ts). */
const SLOT_SELECTOR = '[data-nd-hero-slot]';
/** How the page marks that the lobby is on show (see src/ui/index.ts). */
const LOBBY_SELECTOR = '[data-screen="lobby"]';
/** Seconds between two looks at it: a screen that comes or goes, a card that grows, a phone that turns. */
const SLOT_EVERY = 0.5;

interface Seat {
  visual: KartVisual | null;
  key: string;
  state: KartState;
  /** Seconds since this kart appeared, for the pop. */
  age: number;
  /** Metres from the deck to the top of the pilot. */
  tall: number;
  name: string;
  color: string;
}

interface Drone {
  mesh: Mesh;
  /** Start, direction and length of its straight run, and where on it it is. */
  from: Vector3;
  along: Vector3;
  span: number;
  speed: number;
  offset: number;
}

/** A cargo drone: a crate under a chunky body with four rotor rings and a lamp. */
function buildDrone(quality: Quality): { geometry: BufferGeometry; triangles: number } {
  const b = new GeoBuilder(quality === 'high' ? 'medium' : 'low', 'solid');
  b.rbox(1.9, 0.7, 1.3, 0.25, { color: '#e9ecff', at: [0, 0.2, 0], gloss: 0.8 }, 2);
  b.rbox(1.2, 0.3, 1.4, 0.1, { color: '#ff3fd2', at: [0, 0.5, 0], gloss: 0.7 });
  b.rbox(1.3, 1.0, 1.0, 0.1, { color: '#d8a21c', at: [0, -0.75, 0], gloss: 0.5 });
  b.box(1.34, 0.16, 1.04, { color: '#10132e', at: [0, -0.75, 0] });
  for (const x of [-1.35, 1.35]) {
    for (const z of [-0.85, 0.85]) {
      b.torus(0.48, 0.1, { color: '#39428c', at: [x, 0.35, z], rot: [Math.PI / 2, 0, 0] }, Math.PI * 2, 8, 3);
      b.cyl(0.4, 0.4, 0.04, { color: '#22e6ff', glow: 0.75, at: [x, 0.33, z], shade: false }, 8);
      b.box(Math.abs(x) - 0.4, 0.1, 0.12, { color: '#39428c', at: [x * 0.62, 0.3, z * 0.8], rot: [0, x * z > 0 ? -0.5 : 0.5, 0] });
    }
  }
  b.gem(0.16, { color: '#ffd23f', glow: 1, at: [0, 0.2, 0.7], shade: false });
  b.gem(0.14, { color: '#ff2a3c', glow: 1, at: [0, 0.2, -0.7], shade: false });
  return { geometry: b.build(false), triangles: b.triangles };
}

export class MenuStage {
  readonly scene = new Scene();
  /** How many menu scenes are using the stage; it is freed with the last one. */
  private users = 0;
  private disposed = false;

  private readonly root = new Group();
  private readonly sky: ThemeSky;
  private readonly planet: Planet;
  private readonly lights: DeckLights;
  private readonly deckMaterial = createDeckMaterial(0.5);
  /** The drones fly far from the apron: the same shading without the deck's dusk. */
  private readonly droneMaterial = createDeckMaterial(1);
  private readonly pads: Pads;
  private tags: Tags | null = null;
  private readonly tagList: NameTag[] = [];
  private readonly station: Mesh;
  private readonly stationTilt = new Quaternion();
  private readonly spin = new Quaternion();
  private readonly spinAxis = new Vector3(0, 0, 1);
  /** The line-up is a room's (a row with name tags), not the home screen's one hero. */
  private lobby = false;
  /** There is no room for the racers on this screen: they are not drawn. */
  private hidden = false;
  private tall = KART_HEIGHT;
  private framedRoom = -1;
  private framedTall = 0;
  /** What the screen on show keeps free for the hero, and the time until the next look at it. */
  private slotFree: FreeRect | null = null;
  private slotWait = 0;
  private framedSlot: FreeRect | null = null;
  /** The lobby is on show: a host who is alone there stands under its panel, with a name tag. */
  private inLobby = false;
  private framedInLobby = false;
  private readonly geometries: BufferGeometry[] = [];
  private readonly circuit: Circuit;
  private readonly seats: Seat[] = [];
  private count = 0;
  private rowCentre = 0;
  private rowWidth = 0;
  private readonly traffic: { visual: KartVisual; state: KartState; start: number }[] = [];
  private readonly drones: Drone[] = [];
  private time = 0;

  // the camera, in stage space: where it is and how it frames, eased toward the goal
  private framed = false;
  private framing: Framing | null = null;
  private framedWidth = 0;
  private framedHeight = 0;
  private framedCount = -1;
  private readonly eye = new Vector3();
  private readonly subject = new Vector3();
  private anchorX = 0.5;
  private anchorY = 0.5;
  private fov = 40;

  // scratch: nothing is allocated per frame
  private readonly size = new Vector2();
  private readonly goal = new Vector3();
  private readonly aim: Aim = { pitch: 0, yaw: 0 };
  private readonly stand: Stand = { side: 0, lift: 0 };
  private readonly slot = { x: 0, z: 0 };
  private readonly v3 = new Float32Array(9);
  private readonly ax = new Vector3();
  private readonly ay = new Vector3();
  private readonly az = new Vector3();
  private readonly basis = new Matrix4();
  readonly triangles: { deck: number; lights: number; drone: number; station: number };

  constructor(
    private readonly renderer: WebGLRenderer,
    readonly quality: Quality,
    readonly reducedMotion: boolean,
  ) {
    const scene = this.scene;
    this.sky = createThemeSky('menu', { quality, renderer, reducedMotion, seed: MENU_SKY_SEED });
    scene.fog = new FogExp2(this.sky.horizon, 0.0075);
    scene.background = new Color(this.sky.horizon);
    this.root.rotation.y = STAGE_YAW;
    scene.add(this.sky.group, this.root);

    // high on the right, above the racer card and the lobby's buttons
    const towards = new Vector3(0.471, 0.233, -0.85).normalize().applyAxisAngle(new Vector3(0, 1, 0), STAGE_YAW);
    this.planet = createPlanet(towards, 0.415, reducedMotion);
    scene.add(this.planet.mesh);

    this.circuit = buildCircuit(CIRCUIT_POINTS, quality === 'low' ? 192 : 256);
    const deck = buildDeck(quality, this.circuit);
    this.lights = createDeckLights(reducedMotion);
    const solid = new Mesh(deck.solid, this.deckMaterial);
    solid.name = 'menu-deck';
    const lit = new Mesh(deck.lights, this.lights.material);
    lit.name = 'menu-lights';
    lit.renderOrder = 2;
    // both span the whole stage: there is nothing to gain from testing them against the view
    solid.frustumCulled = false;
    lit.frustumCulled = false;
    this.geometries.push(deck.solid, deck.lights);
    this.pads = createPads(MAX_RACERS);
    this.root.add(solid, lit, this.pads.mesh);

    for (let i = 0; i < MAX_RACERS; i++) {
      this.seats.push({ visual: null, key: '', state: idleKart({ pilot: 'pix', seat: i, name: '' }, i, 0, 0), age: 10, tall: KART_HEIGHT, name: '', color: '#ffffff' });
    }

    // the ring station, far off on the left of the sky, turning slowly
    const station = buildStation(quality);
    this.geometries.push(station.geometry);
    this.station = new Mesh(station.geometry, this.droneMaterial);
    this.station.name = 'menu-station';
    this.station.position.set(-40, 58, -112);
    this.station.rotation.set(-1.08, 0.5, 0.2);
    this.stationTilt.copy(this.station.quaternion);
    this.root.add(this.station);

    const racers = TRAFFIC[quality];
    for (let i = 0; i < racers; i++) {
      const pilot = TRAFFIC_PILOTS[i % TRAFFIC_PILOTS.length] as PilotId;
      const seat = 7 - i;
      const visual = createKartVisual(pilot, seat, 'low', { reducedMotion });
      visual.object.scale.setScalar(TRAFFIC_SCALE);
      const state = idleKart({ pilot, seat, name: '' }, 100 + i, 0, 0);
      state.speed = reducedMotion ? 0 : TRAFFIC_SPEED;
      state.input.throttle = reducedMotion ? 0 : 1;
      this.root.add(visual.object);
      // a pack of two close together and the rest strung out
      this.traffic.push({ visual, state, start: i === 1 ? 0.035 : i * 0.27 });
    }

    const drone = buildDrone(quality);
    this.geometries.push(drone.geometry);
    // all of them high enough to cross the band of sky above the menus, never behind the title
    const runs: readonly [P3, P3, number][] = [
      [[-46, 19.5, -30], [60, 23, -44], 2.6],
      [[44, 18.5, -34], [-52, 21.5, -40], 1.9],
      [[-30, 24, -70], [50, 21, -52], 3.4],
      [[26, 3.5, 9], [-40, 6, -24], 1.5],
    ];
    for (let i = 0; i < DRONES[quality]; i++) {
      const [a, b, speed] = runs[i % runs.length] as [P3, P3, number];
      const mesh = new Mesh(drone.geometry, this.droneMaterial);
      mesh.name = 'menu-drone';
      mesh.scale.setScalar(i === 0 ? 1.7 : 1.25);
      const from = new Vector3(a[0], a[1], a[2]);
      const along = new Vector3(b[0], b[1], b[2]).sub(from);
      const span = along.length();
      along.normalize();
      mesh.rotation.y = Math.atan2(along.x, along.z);
      this.root.add(mesh);
      this.drones.push({ mesh, from, along, span, speed, offset: (i * 0.37 + 0.2) % 1 });
    }
    this.triangles = { deck: deck.triangles.solid, lights: deck.triangles.lights, drone: drone.triangles, station: station.triangles };
  }

  retain(): void {
    this.users++;
  }

  /** One user less; with the last one everything is freed. */
  release(): void {
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0) this.dispose();
  }

  get alive(): boolean {
    return !this.disposed;
  }

  /** Puts these racers on the apron. A seat whose pilot and colour did not change keeps its kart. */
  setLineup(lineup: readonly MenuEntry[]): void {
    const entries = lineup.slice(0, MAX_RACERS);
    for (let i = 0; i < MAX_RACERS; i++) {
      const seat = this.seats[i] as Seat;
      const entry = entries[i];
      const key = entry ? `${entry.pilot}:${entry.seat}` : '';
      slotPosition(i, this.slot);
      if (key !== seat.key) {
        if (seat.visual) {
          this.root.remove(seat.visual.object);
          seat.visual.dispose();
          seat.visual = null;
        }
        seat.key = key;
        if (entry) {
          seat.visual = createKartVisual(entry.pilot, entry.seat, this.quality, { reducedMotion: this.reducedMotion });
          seat.state = idleKart(entry, i, this.slot.x, this.slot.z);
          seat.visual.object.position.set(this.slot.x, 0.02, this.slot.z);
          this.root.add(seat.visual.object);
          // how tall this pilot stands in its kart (horns, antennae and all): the framing goes by it
          seat.tall = this.measure(seat.visual);
          // the very first racers are simply there; later ones pop in
          seat.age = this.framed && !this.reducedMotion ? 0 : 10;
        }
      }
      if (entry) {
        const color = SEAT_COLORS[((entry.seat % SEAT_COLORS.length) + SEAT_COLORS.length) % SEAT_COLORS.length] ?? '#ffffff';
        this.pads.set(i, this.slot.x, this.slot.z, entries.length === 1 ? 3.5 : 3.1, color);
        seat.name = entry.name;
        seat.color = color;
      }
    }
    this.count = entries.length;
    let tall = 0;
    for (let i = 0; i < this.count; i++) tall = Math.max(tall, (this.seats[i] as Seat).tall);
    this.tall = tall > 0 ? tall : KART_HEIGHT;
    // everything else about who is shown depends on the screen too: see reframe()
    this.framing = null;
    const row = rowSpan(this.count);
    this.rowCentre = row.centre;
    this.rowWidth = row.width;
  }

  update(dt: number, camera: PerspectiveCamera): void {
    if (this.disposed) return;
    const step = Math.min(Math.max(dt, 0), 0.1);
    this.time += step;
    const time = this.time + clockOffset;
    const calm = this.reducedMotion;

    this.frame(step, camera);

    // the racers: idle where they stand, turned toward the camera
    const hero = !this.lobby;
    for (let i = 0; i < this.count; i++) {
      const seat = this.seats[i] as Seat;
      const visual = seat.visual;
      if (!visual || this.hidden) continue;
      const object = visual.object;
      const facing = Math.atan2(this.eye.x - object.position.x, this.eye.z - object.position.z);
      if (hero) {
        // three-quarter view, swaying slowly as if on a turntable
        object.rotation.y = Math.PI + facing + 0.62 + (calm ? 0 : 0.3 * Math.sin(time * 0.27));
      } else {
        object.rotation.y = Math.PI + facing * 0.7 + (calm ? 0 : 0.06 * Math.sin(time * 0.4 + i * 1.7));
      }
      if (seat.age < 1) {
        seat.age += step;
        const t = seat.age;
        object.scale.setScalar(Math.max(0.05, 1 - Math.exp(-9 * t) * Math.cos(13 * t)));
      } else if (object.scale.x !== 1) {
        object.scale.setScalar(1);
      }
      visual.update(seat.state, step, time);
    }

    // the circuit
    const c = this.circuit;
    const lap = c.length / TRAFFIC_SPEED;
    const v = this.v3;
    for (let i = 0; i < this.traffic.length; i++) {
      const racer = this.traffic[i] as (typeof this.traffic)[number];
      const u = racer.start + (calm ? 0.02 : time / lap);
      sampleCircuit(c.pos, c.count, u, v, 0);
      sampleCircuit(c.dir, c.count, u, v, 3);
      sampleCircuit(c.up, c.count, u, v, 6);
      const object = racer.visual.object;
      object.position.set(v[0] as number, v[1] as number, v[2] as number);
      // the model looks along -Z
      this.az.set(-(v[3] as number), -(v[4] as number), -(v[5] as number)).normalize();
      this.ay.set(v[6] as number, v[7] as number, v[8] as number);
      this.ax.crossVectors(this.ay, this.az).normalize();
      this.ay.crossVectors(this.az, this.ax);
      object.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.ax, this.ay, this.az));
      // a burst of boost now and then, each kart in its own rhythm
      const burst = (time * 0.11 + i * 0.37) % 1;
      racer.state.boostT = !calm && burst < 0.4 ? 1 : 0;
      racer.state.boostMul = racer.state.boostT > 0 ? 1.3 : 1;
      racer.visual.update(racer.state, step, time);
    }

    // the drones: straight runs that start again at the far end, with a slow bob
    for (let i = 0; i < this.drones.length; i++) {
      const drone = this.drones[i] as Drone;
      const f = (drone.offset + (calm ? 0 : (time * drone.speed) / drone.span)) % 1;
      drone.mesh.position.copy(drone.from).addScaledVector(drone.along, f * drone.span);
      drone.mesh.position.y += 0.35 * Math.sin(time * 0.9 + i * 2.1);
      drone.mesh.rotation.z = 0.06 * Math.sin(time * 0.7 + i);
    }

    if (!calm) this.station.quaternion.copy(this.stationTilt).multiply(this.spin.setFromAxisAngle(this.spinAxis, time * 0.05));
    this.lights.update(time);
    this.pads.update(time);
    this.planet.update(camera, time);
    this.sky.follow(camera.position);
    this.sky.update(step);
  }

  /** Moves the camera: the subject stays at its place on the screen while the eye drifts a little. */
  private frame(dt: number, camera: PerspectiveCamera): void {
    this.renderer.getSize(this.size);
    const width = this.size.x > 0 ? this.size.x : 1;
    const height = this.size.y > 0 ? this.size.y : 1;
    this.slotWait -= dt;
    if (this.slotWait <= 0 || !this.framing || width !== this.framedWidth || height !== this.framedHeight) this.lookForSlot();
    // the framing only changes with the window or the line-up: nothing is worked out (or allocated) per frame
    if (!this.framing || width !== this.framedWidth || height !== this.framedHeight || this.count !== this.framedCount || roomVersion !== this.framedRoom || this.tall !== this.framedTall || this.slotFree !== this.framedSlot || this.inLobby !== this.framedInLobby) {
      this.framing = this.reframe(width, height);
      this.framedWidth = width;
      this.framedHeight = height;
      this.framedCount = this.count;
      this.framedRoom = roomVersion;
      this.framedTall = this.tall;
      this.framedSlot = this.slotFree;
      this.framedInLobby = this.inLobby;
    }
    const framing = this.framing;
    const distance = distanceFor(framing);
    const stand = standFor(framing, camera.aspect, this.stand);
    const calm = this.reducedMotion;
    const t = this.time + clockOffset;
    // a slow figure of eight, a few hand-widths across
    const driftX = calm ? 0 : Math.sin(t * 0.13) * 0.055 * distance;
    const driftY = calm ? 0 : Math.sin(t * 0.21 + 1) * 0.018 * distance;
    const driftZ = calm ? 0 : Math.sin(t * 0.09 + 2) * 0.03 * distance;
    const sx = this.lobby ? this.rowCentre : 0;
    this.goal.set(sx + stand.side * distance + driftX, KART_CENTRE_Y + stand.lift * distance + driftY, distance + driftZ);
    // the first frame and every frame with reduced motion: simply be there
    const k = !this.framed || calm ? 1 : 1 - Math.exp(-2.6 * dt);
    this.eye.lerp(this.goal, k);
    this.subject.x += (sx - this.subject.x) * k;
    this.subject.y = KART_CENTRE_Y;
    this.anchorX += (framing.x - this.anchorX) * k;
    this.anchorY += (framing.y - this.anchorY) * k;
    this.fov += (framing.fov - this.fov) * k;
    this.framed = true;

    if (Math.abs(camera.fov - this.fov) > 0.01) {
      camera.fov = this.fov;
      camera.updateProjectionMatrix();
    }
    aimAt(this.subject.x - this.eye.x, this.subject.y - this.eye.y, this.subject.z - this.eye.z, this.anchorX, this.anchorY, this.fov, camera.aspect, this.aim);
    // stage space to world space: the whole stage is turned about Y
    const cos = Math.cos(STAGE_YAW);
    const sin = Math.sin(STAGE_YAW);
    camera.position.set(this.eye.x * cos + this.eye.z * sin, this.eye.y, -this.eye.x * sin + this.eye.z * cos);
    camera.up.set(0, 1, 0);
    camera.rotation.set(this.aim.pitch, this.aim.yaw + STAGE_YAW, 0, 'YXZ');
  }

  /** Which screen is on show, and the room it keeps for the hero. Twice a second, not per frame: it asks the page for its layout. */
  private lookForSlot(): void {
    this.slotWait = SLOT_EVERY;
    const slot = typeof document === 'undefined' ? null : document.querySelector(SLOT_SELECTOR);
    this.slotFree = slot ? slotRoom(slot.getBoundingClientRect(), this.renderer.domElement.getBoundingClientRect(), this.slotFree) : null;
    this.inLobby = typeof document !== 'undefined' && document.querySelector(LOBBY_SELECTOR) !== null;
  }

  /**
   * Decides how this line-up is shown on this screen: the hero in the room the home screen leaves,
   * a row with name tags in the room the lobby leaves, or nobody where there is no room. Runs when
   * the window, the line-up or what the menus said changes, never per frame.
   */
  private reframe(width: number, height: number): Framing {
    this.lobby = room.screen ? room.screen === 'lobby' : this.inLobby || this.count > 1;
    const free = room.free ?? (this.lobby ? null : this.slotFree);
    const cramped = free !== null && free.bottom - free.top < HERO_MIN_ROOM;
    const framing = this.lobby ? lobbyFraming(width, height, this.rowWidth, this.tall, free) : cramped ? null : heroFraming(width, height, this.tall, free);
    this.hidden = framing === null || this.count === 0;
    for (let i = 0; i < MAX_RACERS; i++) {
      const visual = (this.seats[i] as Seat).visual;
      if (visual) visual.object.visible = !this.hidden;
    }
    // (no ring of light where the hero stands behind the title: the tagline lies across it)
    this.pads.setCount(this.hidden || framing?.quiet ? 0 : this.count);
    // the lights on the beam are dimmed where the title lies across it
    this.lights.setBeam(beamLevel(framing ?? scenicFraming(width, height), width, height, this.lobby));
    this.lights.setRoad(roadLevel(width, height, this.lobby));
    this.tagList.length = 0;
    if (this.lobby && !this.hidden) {
      for (let i = 0; i < this.count; i++) {
        const seat = this.seats[i] as Seat;
        slotPosition(i, this.slot);
        this.tagList.push({ name: seat.name, color: seat.color, x: this.slot.x, z: this.slot.z + 1.5 });
      }
      if (!this.tags) {
        this.tags = createTags(MAX_RACERS);
        this.root.add(this.tags.mesh);
      }
    }
    this.tags?.set(this.tagList);
    return framing ?? scenicFraming(width, height);
  }

  /** Metres from the deck to the top of this kart's pilot, from the model itself (its first mesh is the lit body). */
  private measure(visual: KartVisual): number {
    let top = 0;
    visual.object.traverse((child) => {
      const mesh = child as Mesh;
      if (top > 0 || !mesh.isMesh || !(mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) return;
      const geometry = mesh.geometry;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      top = geometry.boundingBox ? geometry.boundingBox.max.y : 0;
    });
    // (the kart hovers a hand above the deck)
    return top > 0 && Number.isFinite(top) ? Math.min(2.4, Math.max(1.1, top + 0.14)) : KART_HEIGHT;
  }

  /** A lost WebGL context came back. */
  restore(): void {
    if (!this.disposed) this.sky.repaint();
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const seat of this.seats) {
      seat.visual?.dispose();
      seat.visual = null;
      seat.key = '';
    }
    for (const racer of this.traffic) racer.visual.dispose();
    this.traffic.length = 0;
    for (const geometry of this.geometries) geometry.dispose();
    this.lights.material.dispose();
    this.deckMaterial.dispose();
    this.droneMaterial.dispose();
    this.pads.dispose();
    this.tags?.dispose();
    this.tags = null;
    this.planet.dispose();
    this.sky.dispose();
    this.scene.clear();
  }
}
