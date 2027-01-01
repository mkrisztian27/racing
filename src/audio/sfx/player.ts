/** Plays effect recipes by name, and places sounds of other karts around the local one. */
import type { Vec3 } from '@/core/math';
import type { IWorld } from '@/core/sim';
import type { Mixer } from '../mixer';
import { place, type Placement } from '../spatial';
import { MAX_SFX, SfxKit } from './kit';
import { SFX, type SfxDef, type SfxName } from './recipes';

/** Sounds this quiet are not worth a slot. */
const AUDIBLE = 0.03;
/** From this loudness on a sound is the local kart's own (others never exceed OTHER_GAIN). */
const LOCAL_GAIN = 0.9;
/** So many effects may always sound before one of the player's own is dropped, whatever the budget says. */
const OWN_EFFECTS = 6;
/** Time constant of the music coming back after an effect. */
const DUCK_RECOVER = 0.12;
/** How many plays the test log remembers. */
const LOG_SIZE = 2048;

export class SfxPlayer {
  readonly kit: SfxKit;
  /** Scratch result of the placement helpers: valid until the next call. */
  private readonly spot: Placement = { gain: 1, pan: 0 };
  // A ring of what was played and when (audio clock), for the browser tests. Fixed size, no allocation.
  private readonly logNames: (SfxName | null)[] = new Array<SfxName | null>(LOG_SIZE).fill(null);
  private readonly logTimes = new Float64Array(LOG_SIZE);
  private logAt = 0;

  /**
   * How many effects may sound at once right now; the engine lowers it while the score and the
   * race sounds are busy, so the whole game stays within its voice budget. Important effects ignore it.
   */
  budget: (() => number) | null = null;
  /** When each effect last played and how loud, for the `gap` rule. */
  private readonly lastAt = new Map<SfxName, number>();
  private readonly lastGain = new Map<SfxName, number>();

  constructor(private readonly mixer: Mixer) {
    this.kit = new SfxKit(mixer);
  }

  /** The effects that actually got a slot, oldest first, as [name, audio time]. Tests only. */
  history(): [SfxName, number][] {
    const out: [SfxName, number][] = [];
    for (let i = 0; i < LOG_SIZE; i++) {
      const at = (this.logAt + i) % LOG_SIZE;
      const name = this.logNames[at];
      if (name) out.push([name, this.logTimes[at] as number]);
    }
    return out;
  }

  play(name: SfxName, gain = 1, pan = 0, a = 0): void {
    if (gain < AUDIBLE) return;
    const def: SfxDef = SFX[name];
    const now = this.mixer.ctx.currentTime;
    if (def.gap !== undefined) {
      // A clearly louder one (your own kart after a distant rival's) still gets through.
      if (now - (this.lastAt.get(name) ?? -1) < def.gap && gain <= (this.lastGain.get(name) ?? 0) * 1.5) return;
      this.lastAt.set(name, now);
      this.lastGain.set(name, gain);
    }
    // An important sound is only guaranteed its slot when it is the player's own.
    const must = def.priority === true && gain >= LOCAL_GAIN;
    const budget = this.budget ? this.budget() : MAX_SFX;
    // In a crowd the rivals' noises must not swallow the player's own boost.
    const limit = gain >= LOCAL_GAIN ? Math.max(OWN_EFFECTS, budget) : budget;
    const slot = this.kit.begin(def.gain * gain, pan, def.verb ?? 0, must, limit);
    if (!slot) return;
    def.make(this.kit, slot, a);
    // Only for the player's own sounds: a rival's pickup across the track is no reason to dip the score.
    if (def.duck !== undefined && gain >= LOCAL_GAIN) this.mixer.duckMusic(def.duck, Math.max(0.2, slot.end - slot.t - 0.1), DUCK_RECOVER);
    this.logNames[this.logAt] = name;
    this.logTimes[this.logAt] = slot.t;
    this.logAt = (this.logAt + 1) % LOG_SIZE;
  }

  /** Full volume and centred for the local kart; quieter and panned for the others. */
  atKart(world: IWorld, local: number, kart: number): Placement {
    const spot = this.spot;
    const source = world.karts[kart];
    if (kart === local || !source) {
      spot.gain = source ? 1 : 0;
      spot.pan = 0;
      return spot;
    }
    return this.atPoint(world, local, source.pos);
  }

  atPoint(world: IWorld, local: number, pos: Vec3): Placement {
    const spot = this.spot;
    const listener = world.karts[local];
    if (!listener) {
      spot.gain = 0.5;
      spot.pan = 0;
      return spot;
    }
    return place(listener.pos, listener.fwd, listener.up, pos, spot);
  }

  playAtKart(name: SfxName, world: IWorld, local: number, kart: number, a = 0): void {
    const spot = this.atKart(world, local, kart);
    this.play(name, spot.gain, spot.pan, a);
  }

  playAtPoint(name: SfxName, world: IWorld, local: number, pos: Vec3, a = 0): void {
    const spot = this.atPoint(world, local, pos);
    // Blasts carry further than kart noises.
    this.play(name, Math.min(1, spot.gain * 1.6), spot.pan, a);
  }
}
