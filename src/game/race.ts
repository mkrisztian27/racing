/**
 * One race on this device, from "the world is built" to "the results are showing": keeps the world
 * in step with the host's clock, feeds the local kart its input, passes events on, and decides the
 * camera and the HUD contents. Created by the app on raceInit, dropped when the race is torn down.
 */
import type { HudFrame } from '@/core/app';
import { neutralInput, type InputState } from '@/core/input';
import type { NetSession } from '@/core/net';
import type { IWorld, RaceSetup } from '@/core/sim';
import type { TrackRuntime } from '@/core/track';
import type { AudioEngine, CameraMode, GameRenderer, InputManager, UiHandle } from '@/core/view';
import { helpSteer } from '@/sim/assist';
import { COUNTDOWN, DT } from '@/sim/tuning';
import { buildHudFrame, EndClock, makeHudFrame, ThreatTracker, type Threat } from './hud';
import { messagesFor } from './messages';
import { interpolationAlpha, MAX_STEPS_PER_FRAME, planSteps, raceTimeAt } from './stepper';

/** A catch-up burst yields to the browser after this long, and carries on next frame. */
const CATCH_UP_BUDGET_MS = 24;
/** After a burst longer than this, its events are old news: no sounds, effects or messages. */
const STALE_EVENT_STEPS = 90;
/**
 * No frame for this long is a gap (the device slept, the browser stalled), not a slow frame. Well above
 * the slowest frame rate the game is expected to limp along at: a machine drawing one frame a second
 * must still keep race time, by catching up between the frames it draws.
 */
const GAP_MS = 3000;
/** After a gap the race carries on as if one ordinary frame had passed. */
const AFTER_GAP_SECONDS = MAX_STEPS_PER_FRAME * DT;

export interface RaceDeps {
  session: NetSession;
  renderer: GameRenderer;
  audio: AudioEngine;
  input: InputManager;
  /** The UI is mounted after the app is created, so it is looked up when needed. */
  ui: () => UiHandle | null;
  skipIntro: boolean;
  /** The local kart crossed the line: from here a computer driver has it. */
  onLocalFinish?: () => void;
  /** Something threw in the middle of a frame and was contained: told once per kind of fault. */
  onFault?: (text: string) => void;
}

export interface FrameResult {
  draw: boolean;
  alpha: number;
}

export class RaceRunner {
  /** The renderer has built the scene. Nothing is stepped or drawn before that. */
  loaded = false;
  /** Host time of GO, or null while waiting for everyone to load. */
  goAt: number | null = null;
  /** The results are in. The world keeps running as a backdrop, detached from the session. */
  ended = false;
  stepsLastFrame = 0;
  /** The local player drove the track's real distance: the result may count as a best time. */
  recordable = false;
  /** The player's "Steering help" setting (kept up to date by the shell). */
  steerHelp = false;
  readonly hud: HudFrame = makeHudFrame();

  private pausedAt: number | null = null;
  /** Host time of the previous frame() call. */
  private lastFrameAt: number | null = null;
  private cameBack = false;
  private attached = false;
  private camera: CameraMode | null = null;
  private handedOver = false;
  private disposed = false;
  private finalLap = false;
  private readonly threats = new ThreatTracker();
  private readonly threat: Threat = { warning: 'none', level: 0 };
  private readonly endClock = new EndClock();
  /** The kinds of fault already reported in this race. */
  private readonly faults = new Set<string>();
  private readonly input: InputState = neutralInput();
  /** What Steering help makes of `input`; the player's own input is never changed. */
  private readonly helped: InputState = neutralInput();

  constructor(
    readonly world: IWorld,
    readonly track: TrackRuntime,
    readonly setup: RaceSetup,
    /** The kart this device drives (or rides along with on autopilot); -1 for a spectator. */
    readonly myKart: number,
    private readonly deps: RaceDeps,
  ) {}

  attach(): void {
    this.deps.session.attachWorld(this.world);
    this.attached = true;
  }

  /** The local kart has finished and drives itself: there is nothing left to steer. */
  get localFinished(): boolean {
    return this.handedOver;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  /** Solo only: freezes the race clock, and on resume moves GO later by the time spent paused. */
  setPaused(paused: boolean): void {
    const now = this.deps.session.hostNow();
    if (paused && this.pausedAt === null) {
      this.pausedAt = now;
    } else if (!paused && this.pausedAt !== null) {
      if (this.goAt !== null) this.goAt += now - this.pausedAt;
      this.pausedAt = null;
    }
  }

  /** Race time the world should have reached by now. */
  targetTime(): number {
    if (this.goAt === null) return -Infinity;
    return raceTimeAt(this.pausedAt ?? this.deps.session.hostNow(), this.goAt);
  }

  /** The flyover: GO is scheduled but the countdown has not begun. */
  get inIntro(): boolean {
    return !this.deps.skipIntro && this.world.tick === 0 && this.targetTime() < -COUNTDOWN;
  }

  /** The results arrived. Every kart drives itself from here; the session lets go of the world. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const k of this.world.karts) this.world.setControl(k.id, 'ai');
    this.deps.audio.setFinalLap(false);
  }

  dispose(): void {
    this.disposed = true;
    this.detach();
    this.deps.audio.setFinalLap(false);
  }

  private detach(): void {
    if (!this.attached) return;
    this.attached = false;
    this.deps.session.attachWorld(null);
  }

  /**
   * One frame (or one timer tick while the page is hidden): steps the world up to the race clock,
   * then updates camera, HUD and effects. Returns whether the frame should be drawn, and how far
   * between two ticks the display is.
   */
  frame(dt: number, hidden: boolean): FrameResult {
    this.stepsLastFrame = 0;
    this.waitOutGap();
    if (!this.loaded) return { draw: false, alpha: 0 };
    // Detaching is done here, outside the session's own afterStep() call that reported the end.
    if (this.ended) this.detach();

    const { world, deps } = this;
    // The frame in which the results arrive still reports its events (the finish itself).
    const wasLive = !this.ended;
    const target = this.targetTime();
    const plan = planSteps(target, world.time, hidden);
    const canDrive = this.myKart >= 0 && !this.ended;
    if (canDrive) deps.input.read(this.input, dt);

    if (plan.steps > 0 && !this.paused) {
      const started = performance.now();
      for (let i = 0; i < plan.steps; i++) {
        // `ended` can flip inside afterStep(): re-read it every tick.
        const live = !this.ended;
        if (live) deps.session.beforeStep();
        if (canDrive) {
          // A fault in the help costs the help, never the player's own steering.
          let use = this.input;
          if (this.steerHelp) {
            this.guarded('steering help', () => {
              use = helpSteer(world, this.myKart, this.input, this.helped);
            });
          }
          world.setInput(this.myKart, use);
        }
        // A step that throws has not moved the clock: trying again this frame would only throw again.
        if (!this.guarded('simulation step', () => world.step())) break;
        if (live) deps.session.afterStep();
        this.stepsLastFrame++;
        if ((i & 15) === 15 && performance.now() - started > CATCH_UP_BUDGET_MS) break;
      }
      if (this.ended) this.detach();
    }
    // A session handler tore the race down in the middle of the frame (the room closed, the player
    // was removed): nothing of it may reach the HUD, the camera or the speakers any more.
    if (this.disposed) return { draw: false, alpha: 0 };

    this.followState();
    const events = world.drainEvents();
    if (hidden) return { draw: false, alpha: 0 };

    if (events.length > 0 && this.stepsLastFrame <= STALE_EVENT_STEPS) {
      // Each consumer on its own: a bad event may cost an effect, never the camera, the HUD or the draw.
      this.guarded('race effects', () => deps.renderer.handleEvents(events));
      if (wasLive) {
        this.guarded('race sounds', () => deps.audio.handleEvents(events, world, this.myKart));
        this.guarded('race warnings', () => this.threats.onEvents(events, this.myKart, world.time));
        const ui = deps.ui();
        if (ui)
          this.guarded('race messages', () => {
            for (const line of messagesFor(events, world, this.myKart)) ui.message(line);
          });
      }
    }

    this.updateCamera();
    this.updateHud();
    return { draw: plan.draw, alpha: interpolationAlpha(target, world.time) };
  }

  /**
   * Runs `work`; a throw is contained and reported once per kind of fault (it would otherwise be
   * reported sixty times a second). Returns false when it threw.
   */
  private guarded(what: string, work: () => void): boolean {
    try {
      work();
      return true;
    } catch (error) {
      if (!this.faults.has(what)) {
        this.faults.add(what);
        this.deps.onFault?.(`${what} failed: ${String(error)}`);
      }
      return false;
    }
  }

  /**
   * Solo only. A solo race shares its clock with nobody, so time the game did not see (a hidden
   * page gets no frames; a phone can sleep for minutes) is not caught up: the race carries on from
   * where the world stands. Without this, coming back after ten minutes away would fast-forward the
   * race with the player's kart parked. Multiplayer must catch up instead: the clock is everybody's.
   * (Once the results are in, the world is only a backdrop, and never worth catching up.)
   */
  private waitOutGap(): void {
    const now = this.deps.session.hostNow();
    const gap = this.cameBack || (this.lastFrameAt !== null && now - this.lastFrameAt >= GAP_MS);
    this.lastFrameAt = now;
    this.cameBack = false;
    if (!gap || (this.deps.session.role !== 'solo' && !this.ended)) return;
    if (this.goAt === null || this.pausedAt !== null) return;
    const ahead = raceTimeAt(now, this.goAt) - this.world.time;
    if (ahead > AFTER_GAP_SECONDS) this.goAt += (ahead - AFTER_GAP_SECONDS) * 1000;
  }

  /** The page is visible again after being hidden: however short that was, it is a gap. */
  pageShown(): void {
    this.cameBack = true;
  }

  /**
   * Things that follow from the state of the world, not from its events, so that they also
   * happen after a burst of ticks whose events were thrown away.
   */
  private followState(): void {
    const { world, deps } = this;
    const mine = world.karts[this.myKart];
    if (this.ended) return;
    // Once across the line a computer driver takes the kart round while the others finish.
    if (mine && mine.finished && !this.handedOver) {
      this.handedOver = true;
      world.setControl(mine.id, 'ai');
      deps.onLocalFinish?.();
    }
    const subject = mine ?? world.karts[world.ranking()[0] ?? 0];
    const finalLap =
      !!subject && world.setup.laps > 1 && subject.lap === world.setup.laps && !subject.finished;
    if (finalLap !== this.finalLap) {
      this.finalLap = finalLap;
      deps.audio.setFinalLap(finalLap);
    }
  }

  private updateCamera(): void {
    const mine = this.world.karts[this.myKart];
    let mode: CameraMode;
    if (!mine) mode = 'spectate';
    else if (this.ended || mine.finished) mode = 'finish';
    else if (this.inIntro) mode = 'intro';
    else if (this.input.lookBack) mode = 'lookBack';
    else mode = 'chase';
    if (mode !== this.camera) {
      this.camera = mode;
      this.deps.renderer.setCamera(mode);
    }
  }

  private updateHud(): void {
    const { world, deps, hud } = this;
    this.threats.read(world, this.myKart, this.threat);
    buildHudFrame(hud, world, {
      myKart: this.myKart,
      intro: this.inIntro,
      threat: this.threat,
      hostSilent: deps.session.status.hostSilent,
      // Once the results are in, the world is a backdrop: its clocks mean nothing.
      endsIn: this.ended ? null : this.endClock.read(world),
    });
    deps.ui()?.updateHud(hud);
    deps.input.setTouchHud({
      item: hud.item,
      itemCount: hud.itemCount,
      rolling: hud.rolling,
      driftTier: hud.driftTier,
    });
  }
}
