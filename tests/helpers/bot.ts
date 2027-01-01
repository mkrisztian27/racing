/**
 * Test helpers for anything that needs karts driving: a simple pure-pursuit bot, plus fixtures to
 * build a world, skip the countdown and put a kart somewhere at speed.
 *
 * The bot is deliberately plain (it is a yardstick, not the game's computer driver): it aims at a
 * point ahead on the centre line and brakes for corners that are too tight for its speed.
 */
import type { InputState } from '@/core/input';
import { clamp, copy, cross, dot, rotateAround, scale, sub, vec3 } from '@/core/math';
import type { IWorld, KartSetup, KartState, RaceSetup, SimEvent } from '@/core/sim';
import { makeFrame, type ControlPoint, type TrackDef, type TrackRuntime } from '@/core/track';
import type { PilotId, SpeedClass, UpgradeId } from '@/core/types';
import { buildTrack } from '@/sim/track/build';
import { COUNTDOWN, TICK_RATE } from '@/sim/tuning';
import { createWorld, type World } from '@/sim/world';
import { makeOvalDef } from '@/tracks/placeholder';

const frame = makeFrame();
const aim = vec3();
const to = vec3();
const right = vec3();

export interface BotOptions {
  /** Lateral offset of the line the bot follows, metres (positive = right). */
  lane?: number;
  /** Multiplier on the speed it allows itself in corners. */
  cornerSpeed?: number;
}

/**
 * Fills `out` with this tick's input for a kart: steer toward a point ahead on the centre line,
 * full throttle, brake when the corner ahead is too tight for the current speed.
 */
export function botInput(
  world: IWorld,
  kartId: number,
  out: InputState,
  options: BotOptions = {},
): InputState {
  const k = world.karts[kartId]!;
  const track = world.track;
  const v = Math.max(0, k.speed);
  const here = track.mainS(k.at.ribbon, k.at.s);

  track.toWorld(0, here + 6 + 0.35 * v, options.lane ?? 0, 0, aim);
  sub(to, aim, k.pos);
  cross(right, k.fwd, k.up);
  const angle = Math.atan2(dot(to, right), dot(to, k.fwd));

  // The tightest bend within braking distance decides the speed (numbers from docs/research/kart-design.md §5).
  let tightest = 0;
  for (let ahead = 0; ahead < 12 + v * 1.3; ahead += 4) {
    tightest = Math.max(tightest, Math.abs(track.frameAt(0, here + ahead, frame).curvature));
  }
  const radius = 1 / Math.max(tightest, 1e-4);
  const limit = ((1.9 * radius) / (1 + radius / 63)) * (options.cornerSpeed ?? 1);

  out.steer = clamp(angle * 2.5, -1, 1);
  out.throttle = world.phase === 'countdown' ? 0 : v > limit ? 0 : 1;
  out.brake = v > limit * 1.08 ? 1 : 0;
  out.drift = false;
  out.item = false;
  out.lookBack = false;
  return out;
}

// ---- fixtures ------------------------------------------------------------------------------------

/** A track definition without hazards, pads or item boxes: nothing but road, edges and surfaces. */
export function bare(def: TrackDef): TrackDef {
  return { ...def, features: [] };
}

/** The three placeholder layouts of src/tracks (as first shipped), bare. They stay available here after the real tracks land. */
export function placeholderDefs(): TrackDef[] {
  return [
    bare(makeOvalDef('megacity', 'Neon Heights', 'megacity', { straight: 180, radius: 48, halfWidth: 9 })),
    bare(
      makeOvalDef('orbital', 'Halo Station', 'orbital', {
        straight: 150,
        radius: 42,
        halfWidth: 8,
        bank: 12,
      }),
    ),
    bare(
      makeOvalDef('alien', 'Glowmoss Canyon', 'alien', {
        straight: 130,
        radius: 36,
        halfWidth: 6.5,
        bank: 14,
        rise: 10,
      }),
    ),
  ];
}

/** A huge flat oval: room to drift in circles and to hit walls at any angle. Walls all round. */
export function plazaDef(): TrackDef {
  const def = bare(
    makeOvalDef('megacity', 'Plaza', 'megacity', {
      straight: 300,
      radius: 90,
      halfWidth: 40,
      bank: 0,
      rise: 0,
    }),
  );
  return { ...def, main: { points: def.main.points } };
}

export interface CircuitOptions {
  /** Corner radius on the centre line. */
  radius?: number;
  halfWidth?: number;
  /** Adds a ramp with a sharp drop behind it on the first straight. */
  ramp?: boolean;
  /** Marks the ramp as a launch span (without it karts stay glued over the crest). */
  launch?: boolean;
}

/**
 * A flat rounded rectangle driven clockwise: four 90° right-hand corners joined by long straights.
 * The first straight runs north (−Z) from the start; tags: 'start', 'c1in' … 'c4in' at corner entries.
 */
export function circuitDef(options: CircuitOptions = {}): TrackDef {
  const R = options.radius ?? 20;
  const A = 260;
  const B = 200;
  const points: ControlPoint[] = [];
  const arc = (
    cx: number,
    cz: number,
    fx: (a: number) => number,
    fz: (a: number) => number,
    tag: string,
  ): void => {
    for (const deg of [0, 30, 60, 90]) {
      const a = (deg * Math.PI) / 180;
      points.push({ p: [cx + R * fx(a), 0, cz + R * fz(a)], tag: deg === 0 ? tag : undefined });
    }
  };
  points.push({ p: [0, 0, A / 2], w: options.halfWidth ?? 9, tag: 'start' });
  if (options.ramp) {
    points.push({ p: [0, 0, 40], tag: 'rampIn' });
    points.push({ p: [0, 1.4, 24] });
    points.push({ p: [0, 3.4, 8], tag: 'lip' });
    points.push({ p: [0, 0, 0], tag: 'down' });
    points.push({ p: [0, 0, -50] });
  } else {
    points.push({ p: [0, 0, 0], tag: 'mid' });
  }
  arc(
    R,
    -A / 2,
    (a) => -Math.cos(a),
    (a) => -Math.sin(a),
    'c1in',
  );
  points.push({ p: [R + B / 2, 0, -A / 2 - R] });
  arc(
    R + B,
    -A / 2,
    (a) => Math.sin(a),
    (a) => -Math.cos(a),
    'c2in',
  );
  points.push({ p: [2 * R + B, 0, 0] });
  arc(
    R + B,
    A / 2,
    (a) => Math.cos(a),
    (a) => Math.sin(a),
    'c3in',
  );
  points.push({ p: [R + B / 2, 0, A / 2 + R] });
  arc(
    R,
    A / 2,
    (a) => -Math.sin(a),
    (a) => Math.cos(a),
    'c4in',
  );
  points.pop(); // the last arc point is the start point again

  const base = bare(makeOvalDef('megacity', 'Circuit', 'megacity'));
  return {
    ...base,
    main: {
      points,
      surfaces:
        options.ramp && options.launch
          ? [{ from: { tag: 'rampIn' }, to: { tag: 'down', m: 12 }, kind: 'launch' }]
          : [],
    },
    start: { tag: 'start', m: 40 },
  };
}

export interface WorldOptions {
  karts?: number;
  laps?: number;
  speed?: SpeedClass;
  seed?: number;
  pilots?: PilotId[];
  upgrades?: UpgradeId[][];
  /** Kart ids driven through world.setInput(); default: all of them. */
  local?: number[];
}

export function makeSetup(options: WorldOptions = {}): RaceSetup {
  const karts: KartSetup[] = [];
  for (let i = 0; i < (options.karts ?? 1); i++) {
    karts.push({
      id: i,
      seat: i,
      name: `K${i}`,
      pilot: options.pilots?.[i] ?? 'nova',
      human: true,
      entrant: `p${i}`,
      upgrades: options.upgrades?.[i] ?? [],
    });
  }
  return {
    raceId: 1,
    trackId: 'megacity',
    laps: options.laps ?? 3,
    speed: options.speed ?? 'race',
    cpu: 'normal',
    seed: options.seed ?? 7,
    karts,
  };
}

/** A world on `track` whose karts are all 'local' (driven by world.setInput) unless `local` says otherwise. */
export function makeWorld(track: TrackRuntime | TrackDef, options: WorldOptions = {}): World {
  const runtime = 'ribbons' in track ? track : buildTrack(track);
  const world = createWorld(makeSetup(options), runtime);
  for (const k of world.karts)
    if (!options.local || options.local.includes(k.id)) world.setControl(k.id, 'local');
  return world;
}

/** Steps through the countdown with whatever inputs are set, up to (not including) the first racing tick. */
export function skipCountdown(world: World): World {
  while (world.tick < COUNTDOWN * TICK_RATE) world.step();
  world.drainEvents();
  return world;
}

export function input(partial: Partial<InputState> = {}): InputState {
  return { steer: 0, throttle: 0, brake: 0, drift: false, item: false, lookBack: false, ...partial };
}

export interface Placement {
  /** Ribbon index: 0 (the main road) unless given. */
  ribbon?: number;
  s: number;
  d?: number;
  /** Heading relative to the track direction, radians, positive = pointing right. */
  angle?: number;
  speed?: number;
}

/** Puts a kart on the road (the main road unless a ribbon is given) at a place, pointing and moving as asked. Use after skipCountdown(). */
export function placeKart(world: World, kartId: number, at: Placement): KartState {
  const k = world.karts[kartId]!;
  const track = world.track;
  const ribbon = at.ribbon ?? 0;
  const f = track.frameAt(ribbon, at.s, frame);
  track.toWorld(ribbon, at.s, at.d ?? 0, 0, k.pos);
  k.at.ribbon = ribbon;
  k.at.s = at.s;
  k.at.d = at.d ?? 0;
  k.at.h = 0;
  rotateAround(k.fwd, f.t, f.n, -(at.angle ?? 0));
  copy(k.up, f.n);
  scale(k.vel, k.fwd, at.speed ?? 0);
  k.speed = at.speed ?? 0;
  k.grounded = true;
  k.airTime = 0;
  copy(k.prevPos, k.pos);
  copy(k.prevFwd, k.fwd);
  copy(k.prevUp, k.up);
  return k;
}

/** Steps the world `ticks` times and returns every event, in order. */
export function run(world: World, ticks: number, each?: (world: World) => void): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    each?.(world);
    world.step();
    events.push(...world.drainEvents());
  }
  return events;
}

export function seconds(s: number): number {
  return Math.round(s * TICK_RATE);
}
