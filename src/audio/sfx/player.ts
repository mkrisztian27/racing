/** Plays effect recipes by name, and places sounds of other karts around the local one. */
import type { Vec3 } from '@/core/math';
import type { IWorld } from '@/core/sim';
import type { Mixer } from '../mixer';
import { place, type Placement } from '../spatial';
import { SfxKit } from './kit';
import { SFX, type SfxDef, type SfxName } from './recipes';

/** Sounds this quiet are not worth a slot. */
const AUDIBLE = 0.03;

export class SfxPlayer {
  readonly kit: SfxKit;
  /** Scratch result of the placement helpers: valid until the next call. */
  private readonly spot: Placement = { gain: 1, pan: 0 };

  constructor(mixer: Mixer) {
    this.kit = new SfxKit(mixer);
  }

  play(name: SfxName, gain = 1, pan = 0, a = 0): void {
    if (gain < AUDIBLE) return;
    const def: SfxDef = SFX[name];
    const slot = this.kit.begin(def.gain * gain, pan, def.verb ?? 0, def.priority === true);
    if (slot) def.make(this.kit, slot, a);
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
