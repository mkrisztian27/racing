/**
 * Dev harness for the HUD and the input module: a fake HudFrame walked through every state, the
 * real touch controls on top, and the live InputState printed in the middle.
 *
 *   /tools/hud-preview/index.html                  tour of all states, a few seconds each
 *   ?state=NAME                                    hold one state (names: window.__hud.states)
 *   ?state=live                                    the HUD follows your input
 *   ?scheme=pad|buttons|tilt   ?auto=0|1           touch scheme, auto-accelerate
 *   ?readout=0                                     hide the input readout
 *   ?icons=1                                       the nine item icons, large and small
 *   ?track=megacity|orbital|alien
 */
import type { HudFrame, MinimapDot, StandingRow, TouchScheme } from '@/core/app';
import { ITEMS } from '@/core/catalog';
import { neutralInput } from '@/core/input';
import { itemIconSvg } from '@/core/item-icons';
import { Item, ROLLABLE_ITEMS, TRACK_IDS, type ItemId, type TrackId } from '@/core/types';
import { createInput } from '@/input';
import { buildTrack } from '@/sim/track/build';
import { getTrackDef } from '@/tracks';
import { createHud } from '@/ui/hud';

const params = new URLSearchParams(location.search);
const ui = document.querySelector<HTMLElement>('#ui')!;
const readout = document.querySelector<HTMLElement>('#pv-readout')!;

const trackParam = params.get('track') as TrackId | null;
const track = buildTrack(getTrackDef(trackParam && TRACK_IDS.includes(trackParam) ? trackParam : 'megacity'));

const NAMES = ['Moon Noodle', 'Blip', 'Captain Zoom', 'Rook', 'Star Pickle', 'Pix', 'Laser Llama', 'Boulder'];
const HUMANS = [true, false, true, false, true, false, true, false];
const ME = 2;

function dots(t: number): MinimapDot[] {
  const out: MinimapDot[] = [];
  const point: [number, number] = [0, 0];
  for (let seat = 0; seat < 8; seat++) {
    const s = (track.length * (0.1 + seat * 0.045) + t * 28) % track.length;
    track.minimap.project(0, s, ((seat % 3) - 1) * 3, point);
    out.push({ x: point[0], y: point[1], seat, me: seat === ME, human: HUMANS[seat] === true });
  }
  return out;
}

function standings(finishedCount: number, myRank: number): StandingRow[] {
  const order = [5, 0, ME, 3, 6, 1, 4, 7];
  // Put "me" at the wanted rank.
  order.splice(order.indexOf(ME), 1);
  order.splice(myRank - 1, 0, ME);
  return order.map((seat, index) => ({
    name: NAMES[seat] as string,
    seat,
    rank: index + 1,
    me: seat === ME,
    human: HUMANS[seat] === true,
    finished: index < finishedCount,
    time: index < finishedCount ? 118.42 + index * 1.873 : -1,
  }));
}

function baseFrame(t: number): HudFrame {
  return {
    countdown: null,
    rank: 3,
    total: 8,
    lap: 1,
    laps: 3,
    time: 20 + t,
    lastLap: 0,
    bestLap: 0,
    item: Item.None,
    itemCount: 0,
    rolling: false,
    speed: 27.5 + Math.sin(t * 2) * 1.2,
    topSpeed: 29,
    boosting: false,
    driftTier: 0,
    wrongWay: false,
    warning: 'none',
    warningLevel: 0,
    finalLap: false,
    finished: false,
    spectating: false,
    hostSilent: false,
    dots: dots(t),
    standings: [],
  };
}

interface State {
  /** Shown for one frame first, so that the state's own frame is a change (lap flash, banners). */
  before?: (frame: HudFrame) => void;
  apply: (frame: HudFrame, t: number) => void;
  enter?: () => void;
}

const grid = (frame: HudFrame): void => {
  frame.time = 0;
  frame.speed = 0;
  frame.rank = 6;
};

const STATES: Record<string, State> = {
  countdown3: { apply: (f) => (grid(f), (f.countdown = 3)) },
  countdown2: { apply: (f) => (grid(f), (f.countdown = 2)) },
  countdown1: { apply: (f) => (grid(f), (f.countdown = 1)) },
  go: { apply: (f) => ((f.countdown = 0), (f.time = 0.3), (f.speed = 6), (f.rank = 6)) },
  racing: { apply: () => {} },
  first: { before: () => {}, apply: (f) => (f.rank = 1) },
  rolling: { apply: (f) => (f.rolling = true) },
  'item-bolt': { before: (f) => (f.rolling = true), apply: (f) => ((f.item = Item.Bolt), (f.itemCount = 1)) },
  'item-triple': {
    before: (f) => (f.rolling = true),
    apply: (f) => ((f.item = Item.TripleTurbo), (f.itemCount = 3)),
  },
  'item-shield': { apply: (f) => ((f.item = Item.Shield), (f.itemCount = 1)) },
  drift1: { apply: (f) => (f.driftTier = 1) },
  drift2: { apply: (f) => (f.driftTier = 2) },
  drift3: { apply: (f) => ((f.driftTier = 3), (f.item = Item.Mine), (f.itemCount = 1)) },
  boost: { apply: (f) => ((f.boosting = true), (f.speed = 35.5)) },
  wrongway: { apply: (f) => ((f.wrongWay = true), (f.speed = 9)) },
  'seeker-far': { apply: (f) => ((f.warning = 'seeker'), (f.warningLevel = 0.1)) },
  'seeker-near': {
    apply: (f) => (
      (f.warning = 'seeker'),
      (f.warningLevel = 0.95),
      (f.item = Item.Shield),
      (f.itemCount = 1)
    ),
  },
  comet: { apply: (f) => ((f.warning = 'comet'), (f.warningLevel = 0.6), (f.rank = 1)) },
  'lap-time': {
    before: () => {},
    apply: (f) => ((f.lap = 2), (f.time = 62 + (f.time % 5)), (f.lastLap = 61.87), (f.bestLap = 61.87)),
  },
  'best-lap': {
    before: (f) => ((f.lap = 2), (f.laps = 5), (f.lastLap = 61.87), (f.bestLap = 61.87)),
    apply: (f) => (
      (f.lap = 3),
      (f.laps = 5),
      (f.time = 121 + (f.time % 5)),
      (f.lastLap = 59.04),
      (f.bestLap = 59.04)
    ),
  },
  'final-lap': {
    before: (f) => (f.lap = 2),
    apply: (f) => (
      (f.lap = 3),
      (f.finalLap = true),
      (f.time = 125 + (f.time % 5)),
      (f.lastLap = 62.31),
      (f.bestLap = 59.04),
      (f.rank = 2)
    ),
  },
  messages: {
    apply: (f) => ((f.item = Item.Seeker), (f.itemCount = 1)),
    enter: () => {
      hud.message('Blip hit you with a Seeker!');
      hud.message('Captain Zoom was hit by a Comet Strike');
      hud.message('You blocked a Zap Bolt');
    },
  },
  finished: {
    before: (f) => ((f.lap = 3), (f.finalLap = true)),
    apply: (f) => (
      (f.finished = true),
      (f.lap = 3),
      (f.finalLap = true),
      (f.rank = 2),
      (f.time = 120.29),
      (f.standings = standings(3, 2))
    ),
  },
  'finished-all': {
    before: (f) => ((f.lap = 3), (f.finalLap = true)),
    apply: (f) => (
      (f.finished = true),
      (f.lap = 3),
      (f.finalLap = true),
      (f.rank = 5),
      (f.time = 125.91),
      (f.standings = standings(8, 5))
    ),
  },
  spectating: { apply: (f) => ((f.spectating = true), (f.lap = 2), (f.standings = standings(0, 4))) },
  'host-lost': { apply: (f) => (f.hostSilent = true) },
  // Everything that can be on screen at once during a race: the worst case for overlaps.
  busy: {
    before: (f) => (f.lap = 2),
    apply: (f) => {
      f.lap = 3;
      f.finalLap = true;
      f.lastLap = 59.04;
      f.bestLap = 59.04;
      f.item = Item.TripleTurbo;
      f.itemCount = 3;
      f.driftTier = 3;
      f.boosting = true;
      f.speed = 35;
      f.wrongWay = true;
      f.warning = 'seeker';
      f.warningLevel = 0.9;
      f.hostSilent = true;
      f.time = 185.3;
    },
    enter: () => {
      hud.message('Laser Llama hit you with a Seeker!');
      hud.message('Star Pickle used a Shock Pulse');
      hud.message('WWWWWWWWWWWWWW hit WWWWWWWWWWWWWW with a Comet Strike');
    },
  },
};

const hud = createHud(ui);
const input = createInput(ui);
hud.setTrack(track);
hud.setVisible(true);

const scheme = params.get('scheme') as TouchScheme | null;
input.setOptions({
  touchScheme: scheme === 'buttons' || scheme === 'tilt' ? scheme : 'pad',
  autoAccel: params.has('auto') ? params.get('auto') !== '0' : input.isTouch,
});
input.setRaceControlsVisible(true);

const state = neutralInput();
const hook = {
  states: Object.keys(STATES),
  /** The live, merged input: what the game would read this frame. */
  input: state,
  pauses: 0,
  isTouch: input.isTouch,
  state: '',
  set(name: string): void {
    current = name;
    entered = false;
  },
  message: (text: string): void => hud.message(text),
  dispose(): void {
    stopped = true;
    hud.dispose();
    input.dispose();
  },
};
input.onPause = () => {
  hook.pauses += 1;
};
(window as unknown as { __hud: typeof hook }).__hud = hook;

let current = params.get('state') ?? 'tour';
let entered = false;
let stopped = false;
const TOUR_SECONDS = 2.6;
const showReadout = params.get('readout') !== '0';

// ---- "live": the HUD follows the input, a toy stand-in for the simulation ----
const live = {
  speed: 0,
  drift: 0,
  boost: 0,
  item: Item.None as ItemId,
  count: 0,
  roll: 0,
  itemHeld: false,
  time: 0,
};

function applyLive(frame: HudFrame, dt: number): void {
  live.time += dt;
  const target = state.brake > 0 ? 0 : state.throttle * 29 * (live.boost > 0 ? 1.22 : 1);
  live.speed += (target - live.speed) * Math.min(1, dt * 1.8);
  if (state.drift && Math.abs(state.steer) > 0.1) live.drift += dt;
  else {
    if (live.drift > 0.6) live.boost = live.drift > 2.4 ? 2 : live.drift > 1.4 ? 1.3 : 0.7;
    live.drift = 0;
  }
  live.boost = Math.max(0, live.boost - dt);
  if (state.item && !live.itemHeld) {
    if (live.item === Item.None && live.roll <= 0) live.roll = 1.6;
    else if (live.item !== Item.None && --live.count <= 0) live.item = Item.None;
  }
  live.itemHeld = state.item;
  if (live.roll > 0) {
    live.roll -= dt;
    if (live.roll <= 0) {
      live.item = ROLLABLE_ITEMS[Math.floor(live.time * 7) % ROLLABLE_ITEMS.length] as ItemId;
      live.count = live.item === Item.TripleTurbo ? 3 : 1;
    }
  }
  frame.time = live.time;
  frame.speed = live.speed;
  frame.boosting = live.boost > 0;
  frame.driftTier = live.drift > 2.4 ? 3 : live.drift > 1.4 ? 2 : live.drift > 0.6 ? 1 : 0;
  frame.item = live.item;
  frame.itemCount = live.count;
  frame.rolling = live.roll > 0;
}

function showIcons(): void {
  const sheet = document.createElement('div');
  sheet.className = 'pv-icons';
  for (const item of ROLLABLE_ITEMS) {
    const figure = document.createElement('figure');
    const big = document.createElement('div');
    big.innerHTML = itemIconSvg(item);
    const small = document.createElement('div');
    small.className = 'pv-small';
    small.innerHTML = itemIconSvg(item);
    const caption = document.createElement('figcaption');
    caption.textContent = ITEMS[item].name;
    figure.append(big, small, caption);
    sheet.append(figure);
  }
  document.body.append(sheet);
}
if (params.get('icons') === '1') showIcons();

let last = performance.now();
const start = last;
function tick(now: number): void {
  if (stopped) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t = (now - start) / 1000;

  input.read(state, dt);

  let name = current;
  if (current === 'tour') {
    const next = hook.states[Math.floor(t / TOUR_SECONDS) % hook.states.length] as string;
    if (next !== hook.state) entered = false;
    name = next;
  }
  const frame = baseFrame(t);
  const chosen = STATES[name];
  if (chosen) {
    if (!entered) {
      // A fresh race, then the frame before the change, then (below) the state itself.
      hud.setTrack(track);
      const before = baseFrame(t);
      chosen.before?.(before);
      hud.update(before);
      chosen.enter?.();
      entered = true;
    }
    chosen.apply(frame, t);
  } else {
    applyLive(frame, dt);
  }
  hook.state = name;
  hud.update(frame);
  input.setTouchHud({
    item: frame.item,
    itemCount: frame.itemCount,
    rolling: frame.rolling,
    driftTier: frame.driftTier,
  });

  if (showReadout) {
    const text =
      `${name}\n` +
      `steer    ${state.steer.toFixed(2).padStart(5)}\n` +
      `throttle ${state.throttle.toFixed(2).padStart(5)}\n` +
      `brake    ${state.brake.toFixed(2).padStart(5)}\n` +
      `drift ${state.drift ? 'ON ' : 'off'}  item ${state.item ? 'ON ' : 'off'}  back ${state.lookBack ? 'ON ' : 'off'}\n` +
      `pauses ${hook.pauses}  touch ${input.isTouch}`;
    if (readout.textContent !== text) readout.textContent = text;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
