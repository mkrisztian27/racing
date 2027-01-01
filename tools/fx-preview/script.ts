/**
 * What the effects preview can fire, and its scripted scenarios. Each action changes the stand-in
 * race the way the simulation would (a timer, an entity) and emits the matching SimEvent.
 */
import type { EntityState, SimEvent } from '@/core/sim';
import { Item, type ItemId } from '@/core/types';
import type { Stage } from './stage';

export function createActions(stage: Stage, speed: number): Record<string, () => void> {
  let lastBolt: EntityState | null = null;
  let lastSeeker: EntityState | null = null;
  let lastMine: EntityState | null = null;

  function driftTier(tier: 1 | 2 | 3): void {
    stage.kart(0).driftDir = 1;
    stage.kart(0).driftTier = tier;
    stage.emit({ type: 'driftTier', kart: 0, tier });
  }

  function boost(kart: number, kind: Extract<SimEvent, { type: 'boost' }>['kind'], tier = 0): void {
    const k = stage.kart(kart);
    k.boostT = 1.3;
    k.boostMul = 1.3;
    stage.emit({ type: 'boost', kart, kind, tier });
  }

  function useItem(kart: number, item: ItemId): void {
    stage.emit({ type: 'itemUsed', kart, item });
  }

  return {
    // boosts
    'boost-pad': () => boost(0, 'pad'),
    'boost-drift1': () => boost(0, 'drift', 1),
    'boost-drift2': () => boost(0, 'drift', 2),
    'boost-drift3': () => boost(0, 'drift', 3),
    'boost-turbo': () => boost(0, 'turbo'),
    'boost-start': () => boost(0, 'start'),
    'boost-slip': () => boost(0, 'slip'),
    'boost-trick': () => boost(0, 'trick'),
    'boost-warp': () => boost(0, 'warp'),
    'boost-others': () => {
      boost(1, 'pad');
      boost(2, 'turbo');
      boost(3, 'trick');
    },
    'use-turbo': () => {
      useItem(0, Item.Turbo);
      boost(0, 'turbo');
    },
    'use-triple': () => {
      useItem(0, Item.TripleTurbo);
      boost(0, 'turbo');
      stage.kart(0).boostMul = 1.5;
    },
    // driving
    offroad: () => {
      stage.kart(0).offroad = true;
      stage.kart(2).offroad = true;
    },
    'drift-start': () => {
      stage.kart(0).driftDir = 1;
      stage.kart(0).driftTier = 0;
      stage.emit({ type: 'driftStart', kart: 0, dir: 1 });
    },
    'drift-tier1': () => driftTier(1),
    'drift-tier2': () => driftTier(2),
    'drift-tier3': () => driftTier(3),
    'drift-end': () => {
      const tier = stage.kart(0).driftTier;
      stage.kart(0).driftDir = 0;
      stage.kart(0).driftTier = 0;
      stage.emit({ type: 'driftEnd', kart: 0, tier });
      if (tier > 0) boost(0, 'drift', tier);
    },
    'drift-others': () => {
      stage.kart(1).driftDir = -1;
      stage.kart(1).driftTier = 2;
      stage.kart(2).driftDir = 1;
      stage.kart(2).driftTier = 3;
    },
    jump: () => {
      stage.drivers[0]!.vh = 9;
      stage.emit({ type: 'jump', kart: 0 });
    },
    'jump-others': () => {
      stage.drivers[1]!.vh = 8;
      stage.emit({ type: 'jump', kart: 1 });
    },
    land: () => stage.emit({ type: 'land', kart: 0, airTime: 1 }),
    'wall-soft': () => stage.emit({ type: 'wallHit', kart: 1, strength: 0.25 }),
    'wall-hard': () => stage.emit({ type: 'wallHit', kart: 2, strength: 1 }),
    bump: () => stage.emit({ type: 'bump', kart: 1, other: 2, strength: 0.8 }),
    stall: () => stage.emit({ type: 'stall', kart: 0 }),
    slip: () => {
      stage.kart(0).slipT = 1.2;
    },
    'slip-off': () => {
      stage.kart(0).slipT = 0;
    },
    // items
    box: () => stage.emit({ type: 'boxTaken', kart: 1, box: -1 }),
    'item-got': () => stage.emit({ type: 'itemGot', kart: 1, item: Item.Seeker }),
    // The local kart drives through a real item box (main.ts lines the karts up on it).
    'box-take': () => {
      const box = stage.box.index;
      if (box >= 0) stage.world.boxTimers[box] = 6;
      stage.emit({ type: 'boxTaken', kart: 0, box });
    },
    'item-got-local': () => stage.emit({ type: 'itemGot', kart: 0, item: Item.Shield }),
    'land-others': () => {
      stage.emit({ type: 'land', kart: 3, airTime: 1 });
    },
    'blast-ahead': () => {
      const mine = stage.spawn('mine', 0, 20, 0, { ttl: 40, radius: 1.3, age: 1 });
      stage.destroy(mine, 'hit');
    },
    'use-shield': () => {
      stage.kart(1).shieldT = 8;
      useItem(1, Item.Shield);
    },
    'shield-pop': () => {
      stage.kart(1).shieldT = 0;
      stage.emit({ type: 'shieldPop', kart: 1 });
    },
    'use-warp': () => {
      stage.kart(0).warpT = 4;
      useItem(0, Item.Warp);
      stage.emit({ type: 'boost', kart: 0, kind: 'warp', tier: 0 });
    },
    'warp-off': () => {
      stage.kart(0).warpT = 0;
    },
    hit: () => {
      stage.kart(1).spinT = 1.1;
      stage.emit({ type: 'hit', kart: 1, by: 'seeker', attacker: 0 });
    },
    'hit-local': () => {
      stage.kart(0).spinT = 1.1;
      stage.emit({ type: 'hit', kart: 0, by: 'bolt', attacker: 1 });
    },
    'hits-all': () => {
      const by = ['bolt', 'mine', 'comet', 'seeker', 'pulse'] as const;
      by.forEach((kind, i) => {
        stage.kart(i + 1).spinT = 1.1;
        stage.emit({ type: 'hit', kart: i + 1, by: kind, attacker: 0 });
      });
    },
    'shield-local': () => {
      stage.kart(0).shieldT = 8;
      useItem(0, Item.Shield);
    },
    'targeted-seeker': () => stage.emit({ type: 'targeted', kart: 1, by: 'seeker' }),
    'targeted-comet': () => stage.emit({ type: 'targeted', kart: 3, by: 'comet' }),
    // entities
    bolt: () => {
      lastBolt = stage.spawn('bolt', 0, 3, 0, { vs: speed + 25, vd: 6, ttl: 6, radius: 1 });
      useItem(0, Item.Bolt);
    },
    'bolt-hit': () => lastBolt && stage.destroy(lastBolt, 'hit'),
    seeker: () => {
      lastSeeker = stage.spawn('seeker', 0, 4, 1.5, { vs: speed + 12, ttl: 12, target: 3, radius: 1.1 });
      useItem(0, Item.Seeker);
    },
    'seeker-hit': () => lastSeeker && stage.destroy(lastSeeker, 'hit'),
    mine: () => {
      lastMine = stage.spawn('mine', 0, 14, -1, { ttl: 40, radius: 1.3 });
      useItem(0, Item.Mine);
    },
    'mine-field': () => {
      stage.spawn('mine', 0, 18, 3, { ttl: 40, radius: 1.3 });
      stage.spawn('mine', 0, 26, -4, { ttl: 40, radius: 1.3, age: 2 });
    },
    'mine-hit': () => lastMine && stage.destroy(lastMine, 'hit'),
    'mine-blocked': () => lastMine && stage.destroy(lastMine, 'blocked'),
    comet: () => {
      stage.spawn('comet', 0, 20, 0, { ttl: 3.05, target: 3, radius: 9 });
      useItem(0, Item.Comet);
      stage.emit({ type: 'targeted', kart: 3, by: 'comet' });
    },
    pulse: () => {
      const k = stage.kart(0);
      stage.spawn('pulse', 0, 0, stage.drivers[0]!.d, { ttl: 0.45, radius: 20, vs: 0 });
      useItem(0, Item.Pulse);
      stage.emit({ type: 'pulse', kart: 0, pos: { ...k.pos } });
    },
    // showcase: each item body held still in front of the camera
    'show-mine': () => {
      stage.spawn('mine', 0, 15, -4.5, { ttl: 40, radius: 1.3, age: 1 });
    },
    'show-seeker': () => {
      stage.spawn('seeker', 0, 15, 0, { vs: speed, ttl: 40, target: 3, radius: 1.1 });
    },
    'show-bolt': () => {
      stage.spawn('bolt', 0, 15, 4.5, { vs: speed, ttl: 40, radius: 1 });
    },
    'ahead-items': () => {
      stage.spawn('mine', 0, 22, -1.8, { ttl: 40, radius: 1.3, age: 1 });
      stage.spawn('seeker', 0, 15, 1.8, { vs: speed, ttl: 40, target: 3, radius: 1.1 });
      stage.spawn('bolt', 0, 12, 0, { vs: speed, ttl: 40, radius: 1 });
    },
    'show-comet': () => {
      // Held a moment before it lands: 6 m up, a little way ahead along the road.
      const e = stage.spawn('comet', 0, 30, 0, { ttl: 3, age: 2.88, phase: 1, target: -1, radius: 9 });
      stage.frozen.add(e);
    },
    'bolt-bounce': () => {
      if (lastBolt) lastBolt.bounces++;
    },
    'comet-impact': () => stage.emit({ type: 'cometImpact', pos: { ...stage.kart(3).pos } }),
    // track and race
    geyser: () => {
      const g = stage.track.features.find((f) => f.type === 'geyser');
      if (g) stage.emit({ type: 'geyser', feature: g.id, kart: -1 });
    },
    fall: () => {
      stage.kart(1).respawnT = 1.3;
      stage.emit({ type: 'fall', kart: 1 });
    },
    'fall-local': () => {
      stage.kart(0).respawnT = 1.3;
      stage.emit({ type: 'fall', kart: 0 });
    },
    lap: () => {
      stage.emit({ type: 'lap', kart: 0, lap: 2, lapTime: 31.2, best: true });
    },
    finish: () => {
      stage.emit({ type: 'finish', kart: 0, time: 95, rank: 1 });
      stage.emit({ type: 'finish', kart: 1, time: 96, rank: 2 });
    },
    'rank-up': () => stage.emit({ type: 'rankChange', kart: 1, from: 3, to: 2 }),
    'rank-down': () => stage.emit({ type: 'rankChange', kart: 2, from: 2, to: 3 }),
    'rank-local': () => stage.emit({ type: 'rankChange', kart: 0, from: 4, to: 3 }),
  };
}

/** Scripted scenarios: [seconds, action]. */
export const SCENES: Record<string, [number, string][]> = {
  idle: [],
  showcase: [
    [0.0, 'show-mine'],
    [0.0, 'show-seeker'],
    [0.0, 'show-bolt'],
  ],
  'showcase-comet': [[0.0, 'show-comet']],
  ahead: [[0.0, 'ahead-items']],
  boosts: [
    [0.1, 'boost-turbo'],
    [0.1, 'boost-others'],
  ],
  drift: [
    [0.05, 'drift-start'],
    [0.05, 'drift-others'],
    [0.4, 'drift-tier1'],
    [0.8, 'drift-tier2'],
    [1.2, 'drift-tier3'],
    [1.6, 'drift-end'],
  ],
  knocks: [
    [0.1, 'wall-soft'],
    [0.1, 'wall-hard'],
    [0.12, 'bump'],
    [0.1, 'stall'],
    [0.0, 'jump'],
    [0.0, 'jump-others'],
  ],
  // The item box: still for the first 0.5 s (15 m ahead of the local kart), then taken.
  pickup: [
    [0.5, 'box-take'],
    [0.55, 'item-got-local'],
  ],
  blast: [[0.3, 'blast-ahead']],
  items: [
    [0.1, 'box'],
    [0.15, 'item-got'],
    [0.3, 'use-shield'],
    [0.9, 'shield-pop'],
    [1.3, 'hit'],
    [1.3, 'targeted-seeker'],
  ],
  projectiles: [
    [0.1, 'mine'],
    [0.1, 'mine-field'],
    [0.3, 'seeker'],
    [0.6, 'bolt'],
    [1.5, 'bolt-hit'],
    [1.9, 'mine-hit'],
  ],
  comet: [[0.1, 'comet']],
  turbo: [[0.1, 'use-turbo']],
  start: [[0.1, 'boost-start']],
  triple: [[0.1, 'use-triple']],
  hits: [[0.1, 'hits-all']],
  'hit-local': [[0.1, 'hit-local']],
  bounce: [
    [0.1, 'bolt'],
    [0.5, 'bolt-bounce'],
  ],
  offroad: [[0.0, 'offroad']],
  shield: [[0.1, 'shield-local']],
  rank: [[0.1, 'rank-local']],
  pulse: [[0.1, 'pulse']],
  geyser: [[0.25, 'geyser']],
  rescue: [
    [0.1, 'fall'],
    [0.1, 'rank-up'],
    [0.1, 'rank-down'],
    [0.1, 'targeted-comet'],
  ],
  finish: [
    [0.1, 'finish'],
    [0.1, 'rank-local'],
  ],
  lap: [[0.1, 'lap']],
  slip: [[0.0, 'slip']],
  warp: [[0.1, 'use-warp']],
  // Everything on screen at once, for the draw-call count.
  all: [
    [0.0, 'slip'],
    [0.05, 'drift-others'],
    [0.1, 'mine'],
    [0.1, 'mine-field'],
    [0.1, 'comet'],
    [0.2, 'seeker'],
    [0.3, 'use-shield'],
    [0.5, 'fall'],
    [0.6, 'boost-others'],
    [0.7, 'use-warp'],
    [0.8, 'hit'],
    [0.8, 'rank-down'],
    [0.9, 'bolt'],
    [0.95, 'finish'],
    [1.0, 'pulse'],
    [1.0, 'wall-hard'],
    [1.05, 'comet-impact'],
    [1.05, 'box'],
  ],
};
