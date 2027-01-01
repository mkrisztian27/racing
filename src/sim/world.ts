/**
 * The race simulation: owns the karts, the entities and the race clock, and runs one fixed tick
 * at a time. It is pure (no DOM, no timers, no randomness outside `rng`) so it runs in Node tests.
 *
 * The World itself only orchestrates. The work is done by the modules it calls, in this order:
 *   ai.ts      aiInput()      — inputs for 'ai' karts
 *   kart.ts    stepKart()     — driving physics for owned karts ('local' and 'ai')
 *   kart.ts    collideKarts() — kart-to-kart bumps
 *   hazards.ts stepHazards()  — pillars, sweepers, gates, geysers, boost pads
 *   items.ts   stepItems()    — item boxes, roulette, item use, entities, hits
 *   race.ts    stepRace()     — progress, laps, ranking, finish, race end
 */
import { copyInput, neutralInput, type InputState } from '@/core/input';
import { copy, vec3 } from '@/core/math';
import { Rng } from '@/core/rng';
import {
  KF_BOOST,
  KF_BRAKE,
  KF_DRIFT_L,
  KF_DRIFT_R,
  KF_FINISHED,
  KF_GROUNDED,
  KF_INVULN,
  KF_OFFROAD,
  KF_RESPAWN,
  KF_ROULETTE,
  KF_SHIELD,
  KF_SPIN,
  KF_STALL,
  KF_WARP,
  type EntityState,
  type IWorld,
  type KartNetState,
  type KartState,
  type NetEvent,
  type RaceResult,
  type RaceSetup,
  type SimEvent,
  type WorldPhase,
} from '@/core/sim';
import { makeFrame, type TrackRuntime } from '@/core/track';
import type { ItemId, KartControl } from '@/core/types';
import { aiInput, prepareDrivers } from './ai';
import { applyHazardEvent, stepHazards } from './hazards';
import { applyItemEvent, stepItems } from './items';
import { collideKarts, stepKart } from './kart';
import { buildMods } from './mods';
import { applyRaceEvent, computeResults, finishEveryone, raceAbandoned, seeRemoteFinished, stepRace } from './race';
import { COUNTDOWN, DT, RACE, TICK_RATE } from './tuning';

const scratchFrame = makeFrame();

/** A remote kart that moved further than this in one snapshot (metres) jumped; less is driving. */
const REMOTE_GLIDE = 12;

function makeKart(setup: RaceSetup, index: number, track: TrackRuntime): KartState {
  const ks = setup.karts[index]!;
  const slot = track.grid[ks.id % track.grid.length]!;
  const f = track.frameAt(0, slot.s, scratchFrame);
  const pos = track.toWorld(0, slot.s, slot.d, 0, vec3());
  let progress = slot.s - track.startS;
  if (progress > track.length / 2) progress -= track.length;
  if (progress < -track.length / 2) progress += track.length;
  const at = { ribbon: 0, s: slot.s, d: slot.d, h: 0 };
  return {
    id: ks.id,
    setup: ks,
    mods: buildMods(ks.pilot, ks.upgrades),
    control: 'ai',
    pos,
    vel: vec3(),
    fwd: copy(vec3(), f.t),
    up: copy(vec3(), f.n),
    prevPos: copy(vec3(), pos),
    prevFwd: copy(vec3(), f.t),
    prevUp: copy(vec3(), f.n),
    at,
    grounded: true,
    airTime: 0,
    speed: 0,
    steer: 0,
    yawRate: 0,
    offroad: false,
    driftDir: 0,
    driftCharge: 0,
    driftTier: 0,
    hopT: 0,
    boostT: 0,
    boostMul: 1,
    spinT: 0,
    invulnT: 0,
    shieldT: 0,
    stallT: 0,
    warpT: 0,
    respawnT: 0,
    slipT: 0,
    trickArmed: false,
    item: 0,
    itemCount: 0,
    rouletteT: 0,
    progress,
    maxProgress: progress,
    lap: 1,
    lapStartTime: 0,
    lastLapTime: 0,
    bestLapTime: 0,
    finished: false,
    finishTime: 0,
    rank: ks.id + 1,
    wrongWay: false,
    lastSafe: { ...at },
    input: neutralInput(),
  };
}

export class World implements IWorld {
  readonly track: TrackRuntime;
  readonly setup: RaceSetup;
  readonly karts: KartState[];
  readonly entities: EntityState[] = [];
  readonly boxTimers: Float32Array;
  /** Deterministic randomness for everything this device decides. */
  readonly rng: Rng;
  /**
   * One stream per kart (index = kart id), for what is decided per kart: item rolls, lucky
   * upgrades. Every device has the same seed and decides only for its own karts, so with a single
   * shared stream the n-th roll of every guest would use the same random number.
   */
  readonly kartRng: Rng[];
  time = -COUNTDOWN;
  tick = 0;
  phase: WorldPhase = 'countdown';
  /** Race time at which the first human finished, or -1. */
  firstHumanFinish = -1;
  /** Per-kart counters for entity ids. */
  readonly entityCounters: number[];
  /** Free per-kart scratch space for the modules (AI memory, item timers …), index = kart id. */
  readonly scratch: Record<string, unknown>[];

  private events: SimEvent[] = [];
  private netEvents: NetEvent[] = [];
  private readonly pending: InputState[];
  private overAnnounced = false;
  /** Remote karts (by id) moved by a snapshot since the last step: their previous pose is set. */
  private readonly remoteMoved: Uint8Array;

  constructor(setup: RaceSetup, track: TrackRuntime) {
    this.setup = setup;
    this.track = track;
    this.rng = new Rng(setup.seed);
    this.karts = setup.karts.map((_, i) => makeKart(setup, i, track));
    // Kart ids must equal array indices: everything indexes karts by id.
    this.karts.sort((a, b) => a.id - b.id);
    this.karts.forEach((k, i) => {
      if (k.id !== i) throw new Error(`kart ids must be 0..n-1 without gaps (got ${k.id} at ${i})`);
    });
    this.pending = this.karts.map(() => neutralInput());
    this.boxTimers = new Float32Array(track.itemBoxes.length);
    this.entityCounters = this.karts.map(() => 0);
    this.scratch = this.karts.map(() => ({}));
    this.kartRng = this.karts.map((k) => new Rng((setup.seed ^ Math.imul(k.id + 1, 0x9e3779b1)) >>> 0));
    this.remoteMoved = new Uint8Array(this.karts.length);
  }

  // ---- for the sim modules -----------------------------------------------------------------------

  emit(ev: SimEvent): void {
    this.events.push(ev);
  }

  /** Queues a replicated event. Call only for karts this device owns (or host decisions). */
  emitNet(ev: NetEvent): void {
    this.netEvents.push(ev);
  }

  /** True when this device simulates the kart and decides what happens to it. */
  owns(kart: KartState): boolean {
    return kart.control !== 'remote';
  }

  nextEntityId(owner: number): number {
    const n = (this.entityCounters[owner] = (this.entityCounters[owner] ?? 0) + 1);
    return owner * 4096 + (n % 4096);
  }

  // ---- IWorld ------------------------------------------------------------------------------------

  setInput(kart: number, input: InputState): void {
    const p = this.pending[kart];
    if (p) copyInput(p, input);
  }

  step(): void {
    const countdownTick = COUNTDOWN * TICK_RATE;
    if (this.tick <= countdownTick && this.tick % TICK_RATE === 0) {
      this.emit({ type: 'countdown', n: (COUNTDOWN - this.tick / TICK_RATE) as 3 | 2 | 1 | 0 });
    }
    if (this.tick === countdownTick && this.phase === 'countdown') this.phase = 'racing';

    for (const k of this.karts) {
      if (this.remoteMoved[k.id]) {
        // applyRemoteKart has already moved this kart for the tick and kept where it came from.
        this.remoteMoved[k.id] = 0;
      } else {
        copy(k.prevPos, k.pos);
        copy(k.prevFwd, k.fwd);
        copy(k.prevUp, k.up);
      }
      if (k.control === 'local') copyInput(k.input, this.pending[k.id]!);
      else if (k.control === 'ai') aiInput(this, k, k.input);
    }
    for (const k of this.karts) if (this.owns(k)) stepKart(this, k, DT);
    collideKarts(this, DT);
    stepHazards(this, DT);
    stepItems(this, DT);
    stepRace(this, DT);

    this.tick++;
    this.time = this.tick * DT - COUNTDOWN;

    if (this.phase === 'racing' && this.isOver()) {
      this.phase = 'over';
      if (!this.overAnnounced) {
        this.overAnnounced = true;
        this.emit({ type: 'raceOver' });
      }
    }
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  drainNetEvents(): NetEvent[] {
    const out = this.netEvents;
    this.netEvents = [];
    return out;
  }

  setControl(kart: number, control: KartControl): void {
    const k = this.karts[kart];
    if (k) k.control = control;
  }

  getNetState(kart: number, out: KartNetState): KartNetState {
    const k = this.karts[kart]!;
    copy(out.pos, k.pos);
    copy(out.vel, k.vel);
    copy(out.fwd, k.fwd);
    out.steer = k.steer;
    out.yawRate = k.yawRate;
    out.progress = k.progress;
    out.flags =
      (k.grounded ? KF_GROUNDED : 0) |
      (k.driftDir < 0 ? KF_DRIFT_L : 0) |
      (k.driftDir > 0 ? KF_DRIFT_R : 0) |
      (k.boostT > 0 ? KF_BOOST : 0) |
      (k.spinT > 0 ? KF_SPIN : 0) |
      (k.shieldT > 0 ? KF_SHIELD : 0) |
      (k.invulnT > 0 ? KF_INVULN : 0) |
      (k.finished ? KF_FINISHED : 0) |
      (k.warpT > 0 ? KF_WARP : 0) |
      (k.respawnT > 0 ? KF_RESPAWN : 0) |
      (k.input.brake > 0.1 ? KF_BRAKE : 0) |
      (k.offroad ? KF_OFFROAD : 0) |
      (k.stallT > 0 ? KF_STALL : 0) |
      (k.rouletteT > 0 ? KF_ROULETTE : 0);
    out.driftTier = k.driftTier;
    out.item = k.item;
    out.lap = k.lap;
    out.ribbon = k.at.ribbon;
    return out;
  }

  applyRemoteKart(kart: number, s: KartNetState): void {
    const k = this.karts[kart];
    if (!k || k.control !== 'remote') return;
    const jx = s.pos.x - k.pos.x;
    const jy = s.pos.y - k.pos.y;
    const jz = s.pos.z - k.pos.z;
    // (Not Math.hypot: on V8 it allocates on every call, and this runs per remote kart per tick.)
    const jump = Math.sqrt(jx * jx + jy * jy + jz * jz);
    // The renderer draws between the previous pose and this one, like for the karts stepped here.
    // A long move is a teleport (rescue, first snapshot): nothing to draw in between.
    if (jump < REMOTE_GLIDE && !this.remoteMoved[kart]) {
      copy(k.prevPos, k.pos);
      copy(k.prevFwd, k.fwd);
      copy(k.prevUp, k.up);
      this.remoteMoved[kart] = 1;
    }
    copy(k.pos, s.pos);
    copy(k.vel, s.vel);
    copy(k.fwd, s.fwd);
    k.steer = s.steer;
    k.yawRate = s.yawRate;
    k.progress = s.progress;
    if (s.progress > k.maxProgress) k.maxProgress = s.progress;
    k.lap = s.lap;
    const f = s.flags;
    k.grounded = (f & KF_GROUNDED) !== 0;
    k.driftDir = f & KF_DRIFT_L ? -1 : f & KF_DRIFT_R ? 1 : 0;
    k.driftTier = Math.max(0, Math.min(3, s.driftTier)) as 0 | 1 | 2 | 3;
    // Timers of a remote kart are only on/off here: a small positive value means "active".
    k.boostT = f & KF_BOOST ? 0.2 : 0;
    k.spinT = f & KF_SPIN ? 0.2 : 0;
    k.shieldT = f & KF_SHIELD ? 0.2 : 0;
    k.invulnT = f & KF_INVULN ? 0.2 : 0;
    k.warpT = f & KF_WARP ? 0.2 : 0;
    k.respawnT = f & KF_RESPAWN ? 0.2 : 0;
    k.stallT = f & KF_STALL ? 0.2 : 0;
    k.rouletteT = f & KF_ROULETTE ? 0.2 : 0;
    k.offroad = (f & KF_OFFROAD) !== 0;
    k.input.brake = f & KF_BRAKE ? 1 : 0;
    k.item = s.item as ItemId;
    k.speed = k.vel.x * k.fwd.x + k.vel.y * k.fwd.y + k.vel.z * k.fwd.z;
    // Small moves on the same ribbon use the cheap local search; anything else searches everywhere.
    if (s.ribbon === k.at.ribbon && jump < REMOTE_GLIDE)
      this.track.locate(k.at.ribbon, k.at.s, k.pos, k.at, 12);
    else this.track.locateGlobal(k.pos, k.at);
    const fr = this.track.frameAt(k.at.ribbon, k.at.s, scratchFrame);
    if (k.grounded) copy(k.up, fr.n);
    if (f & KF_FINISHED) seeRemoteFinished(this, k);
  }

  applyRemoteEvent(ev: NetEvent): void {
    if (applyRaceEvent(this, ev)) return;
    if (applyHazardEvent(this, ev)) return;
    applyItemEvent(this, ev);
  }

  ranking(): number[] {
    return this.karts
      .slice()
      .sort((a, b) => a.rank - b.rank)
      .map((k) => k.id);
  }

  results(): RaceResult[] {
    return computeResults(this);
  }

  isOver(): boolean {
    if (this.phase === 'over') return true;
    if (this.phase !== 'racing') return false;
    const humans = this.karts.filter((k) => k.setup.human);
    const watched = humans.length > 0 ? humans : this.karts;
    if (watched.every((k) => k.finished)) return true;
    if (this.firstHumanFinish >= 0 && this.time - this.firstHumanFinish >= RACE.finishGrace) return true;
    // Nobody at the controls and the computer drivers all home: see raceAbandoned().
    return humans.length > 0 && raceAbandoned(this);
  }

  forceFinish(): void {
    finishEveryone(this);
    this.phase = 'over';
    if (!this.overAnnounced) {
      this.overAnnounced = true;
      this.emit({ type: 'raceOver' });
    }
  }
}

export function createWorld(setup: RaceSetup, track: TrackRuntime): World {
  // Any kart may end up with a computer driver (a player who leaves hands theirs over), and the
  // race must not hitch when one does: the drivers' reading of the track is part of set-up.
  prepareDrivers(track, setup.speed);
  return new World(setup, track);
}
