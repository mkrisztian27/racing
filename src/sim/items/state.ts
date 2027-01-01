/** What the item module remembers per World between ticks. Kept off the World so its shape stays ours. */
import type { World } from '../world';

export interface ItemsState {
  /** Item button on the previous tick, index = kart id: items act on the press edge. */
  prevItem: boolean[];
  startShieldsGiven: boolean;
  /**
   * Entity id -> race time it was removed here. Events from different devices can overtake each
   * other, so a 'spawn' that arrives after its own 'gone' must not bring the entity back.
   */
  gone: Map<number, number>;
  /** Pulse entity id -> bit mask of the karts its ring has already reached. */
  pulseSeen: Map<number, number>;
}

const states = new WeakMap<World, ItemsState>();

export function itemsState(world: World): ItemsState {
  let st = states.get(world);
  if (!st) {
    st = {
      prevItem: world.karts.map(() => false),
      startShieldsGiven: false,
      gone: new Map(),
      pulseSeen: new Map(),
    };
    states.set(world, st);
  }
  return st;
}
