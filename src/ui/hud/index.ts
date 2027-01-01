/**
 * The race HUD (design §5.3): place, lap, clock, item slot, minimap, speed meter, countdown,
 * warnings, messages and the finish strip. DOM and CSS over the game canvas, plus one small canvas
 * for the minimap. `update` runs every frame and writes to the DOM only when a shown value changed.
 */
import type { HudFrame, StandingRow } from '@/core/app';
import { ITEMS, SEAT_COLORS } from '@/core/catalog';
import type { TrackRuntime } from '@/core/track';
import { Item, ROLLABLE_ITEMS, type ItemId } from '@/core/types';
import { buildHud } from './dom';
import {
  Feed,
  ENDS_SOON_SECONDS,
  endsInSeconds,
  endsInText,
  formatTime,
  isNewBest,
  lapText,
  meterPercent,
  ordinal,
  ordinalSuffix,
  speedText,
  warningStep,
} from './format';
import { Minimap } from './minimap';
import './hud.css';
import './hud-parts.css';
import './hud-motion.css';
import './hud-layouts.css';

export interface Hud {
  /** Called when a race loads, so the minimap can draw the track outline. */
  setTrack(track: TrackRuntime | null): void;
  setVisible(visible: boolean): void;
  /** Per-frame update. Must be cheap: touch the DOM only when a value changed. */
  update(frame: HudFrame): void;
  /** A line in the message feed. */
  message(text: string): void;
  dispose(): void;
}

/** Seconds per icon while the item roulette spins. */
const ROULETTE_STEP = 0.075;
const LAP_FLASH_SECONDS = 3.5;
const FINAL_LAP_SECONDS = 2.8;

const nowSeconds = (): number => performance.now() / 1000;

export function createHud(root: HTMLElement): Hud {
  const minimap = new Minimap();
  const dom = buildHud(root, minimap.canvas);
  const feed = new Feed(3, 5);
  const feedLines = new Map<number, HTMLElement>();

  /** Root classes currently on, so a class is only toggled when its state flips. */
  const flags = new Map<string, boolean>();
  function flag(name: string, on: boolean): void {
    if (flags.get(name) === on) return;
    flags.set(name, on);
    dom.root.classList.toggle(name, on);
  }

  /** Restarts an element's entrance animation: the two values name identical keyframes. */
  function pop(node: HTMLElement): void {
    node.dataset.pop = node.dataset.pop === 'a' ? 'b' : 'a';
  }

  // What is on screen now. `update` compares against these.
  let primed = false;
  let rank = -1;
  let total = -1;
  let lap = -1;
  let laps = -1;
  let hundredths = -1;
  let lastLap = 0;
  let bestLap = 0;
  let lapFlashUntil = 0;
  let shownItem: ItemId = Item.None;
  let rolling = false;
  let rouletteIndex = 0;
  let rouletteAt = 0;
  let itemCount = -1;
  let percent = -1;
  let speed = '';
  let tier = -1;
  let countdown: number | null = null;
  let finalLap = false;
  /** Whole seconds on the "Race ends in" clock; -1 while it is off. */
  let endsIn = -1;
  let finalLapUntil = 0;
  let warning: HudFrame['warning'] = 'none';
  let warningLevel = -1;
  let finished = false;
  let standingsKey = '';
  /** The track whose outline the minimap holds (from setTrack or from the frame, whichever came last). */
  let track: TrackRuntime | null = null;

  function showItemIcon(next: ItemId): void {
    if (next === shownItem) return;
    dom.itemIcons.get(shownItem)?.setAttribute('hidden', '');
    dom.itemIcons.get(next)?.removeAttribute('hidden');
    shownItem = next;
  }

  function updateItem(frame: HudFrame, now: number): void {
    if (frame.rolling) {
      if (!rolling) {
        rolling = true;
        flag('is-rolling', true);
        dom.item.classList.remove('is-empty');
        dom.itemName.textContent = '';
        rouletteAt = 0;
      }
      if (now - rouletteAt >= ROULETTE_STEP) {
        rouletteAt = now;
        rouletteIndex = (rouletteIndex + 1) % ROLLABLE_ITEMS.length;
        showItemIcon(ROLLABLE_ITEMS[rouletteIndex] as ItemId);
      }
    } else if (rolling || frame.item !== shownItem) {
      const landed = rolling || shownItem === Item.None;
      rolling = false;
      flag('is-rolling', false);
      showItemIcon(frame.item);
      dom.item.classList.toggle('is-empty', frame.item === Item.None);
      dom.item.style.setProperty('--item-color', ITEMS[frame.item]?.color ?? '#ffffff');
      if (frame.item !== Item.None && landed) {
        dom.itemName.textContent = ITEMS[frame.item]?.name ?? '';
        pop(dom.item);
        pop(dom.itemName);
      } else if (frame.item === Item.None) {
        dom.itemName.textContent = '';
      }
    }
    const count = frame.rolling || frame.item === Item.None ? 0 : frame.itemCount;
    if (count !== itemCount) {
      itemCount = count;
      dom.itemCount.textContent = count > 1 ? `×${count}` : '';
    }
  }

  function updateStandings(rows: readonly StandingRow[]): void {
    let key = '';
    for (const row of rows)
      key += `${row.rank}|${row.seat}|${row.name}|${row.me ? 1 : 0}|${row.finished ? row.time.toFixed(2) : '-'};`;
    if (key === standingsKey) return;
    standingsKey = key;
    const nodes: HTMLElement[] = [];
    for (const row of [...rows].sort((a, b) => a.rank - b.rank)) {
      const line = document.createElement('div');
      line.className = `nd-hud-standing${row.me ? ' is-me' : ''}${row.human ? '' : ' is-cpu'}${row.finished ? ' is-done' : ''}`;
      const place = document.createElement('span');
      place.className = 'nd-hud-standing-rank';
      place.textContent = String(row.rank);
      const dot = document.createElement('span');
      dot.className = 'nd-hud-standing-dot';
      dot.style.background = SEAT_COLORS[row.seat % SEAT_COLORS.length] ?? '#ffffff';
      const name = document.createElement('span');
      name.className = 'nd-hud-standing-name';
      name.textContent = row.name; // a player-chosen name: text only, never markup
      const time = document.createElement('span');
      time.className = 'nd-hud-standing-time';
      time.textContent = row.finished ? formatTime(row.time) : '···';
      line.append(place, dot, name, time);
      nodes.push(line);
    }
    dom.standings.replaceChildren(...nodes);
  }

  function renderFeed(): void {
    const current = feed.current();
    const keep = new Set<number>();
    for (const line of current) {
      keep.add(line.id);
      if (feedLines.has(line.id)) continue;
      const node = document.createElement('div');
      node.className = 'nd-hud-feed-line';
      node.textContent = line.text; // may contain player names: text only
      feedLines.set(line.id, node);
      dom.feed.append(node);
    }
    for (const [id, node] of feedLines) {
      if (keep.has(id)) continue;
      node.remove();
      feedLines.delete(id);
    }
  }

  /** Forgets everything short-lived: a new race must not inherit banners or messages. */
  function resetTransient(): void {
    primed = false;
    lapFlashUntil = 0;
    finalLapUntil = 0;
    flag('show-lapflash', false);
    flag('show-finallap', false);
    feed.clear();
    renderFeed();
  }

  return {
    setTrack(next) {
      track = next;
      minimap.setTrack(next);
      resetTransient();
    },

    setVisible(visible) {
      if (dom.root.hidden === !visible) return;
      dom.root.hidden = !visible;
      if (visible) resetTransient();
    },

    update(frame) {
      const now = nowSeconds();

      // The frame names its track, so the outline is right even if nobody called setTrack.
      if (frame.track !== undefined && frame.track !== track) {
        track = frame.track;
        minimap.setTrack(track);
      }

      if (frame.rank !== rank || frame.total !== total) {
        const changed = primed && frame.rank !== rank;
        rank = frame.rank;
        total = frame.total;
        dom.placeNumber.textContent = String(rank);
        dom.placeSuffix.textContent = ordinalSuffix(rank);
        dom.placeTotal.textContent = `/${total}`;
        dom.place.dataset.rank = String(Math.min(rank, 4));
        if (changed) pop(dom.place);
        if (finished) dom.finishPlace.textContent = ordinal(rank);
      }

      if (frame.lap !== lap || frame.laps !== laps) {
        lap = frame.lap;
        laps = frame.laps;
        dom.lapValue.textContent = lapText(lap, laps);
      }

      const h = Math.floor(frame.time * 100 + 1e-6);
      if (h !== hundredths) {
        hundredths = h;
        dom.time.data = formatTime(frame.time);
      }

      // A lap was completed: flash its time, and say so if it beat the best before it.
      if (frame.lastLap !== lastLap) {
        if (primed && frame.lastLap > 0) {
          const best = isNewBest(frame.lastLap, bestLap);
          dom.lapFlashLabel.textContent = best ? 'BEST LAP' : 'LAP TIME';
          dom.lapFlashTime.textContent = formatTime(frame.lastLap);
          dom.lapFlash.classList.toggle('is-best', best);
          pop(dom.lapFlash);
          lapFlashUntil = now + LAP_FLASH_SECONDS;
          flag('show-lapflash', true);
        }
        lastLap = frame.lastLap;
      }
      bestLap = frame.bestLap;
      if (lapFlashUntil > 0 && now >= lapFlashUntil) {
        lapFlashUntil = 0;
        flag('show-lapflash', false);
      }

      updateItem(frame, now);

      const p = meterPercent(frame.speed, frame.topSpeed);
      if (p !== percent) {
        percent = p;
        dom.meterFill.style.transform = `scaleX(${p / 100})`;
      }
      const s = speedText(frame.speed);
      if (s !== speed) {
        speed = s;
        dom.meterSpeed.data = s;
      }
      if (frame.driftTier !== tier) {
        tier = frame.driftTier;
        dom.meter.dataset.tier = String(tier);
      }
      flag('is-boosting', frame.boosting);

      if (frame.countdown !== countdown) {
        countdown = frame.countdown;
        flag('show-countdown', countdown !== null);
        if (countdown !== null) {
          dom.countdown.textContent = countdown > 0 ? String(countdown) : 'GO!';
          dom.countdown.dataset.step = countdown > 0 ? 'count' : 'go';
          pop(dom.countdown);
        }
      }

      if (frame.finalLap !== finalLap) {
        finalLap = frame.finalLap;
        flag('is-finallap', finalLap);
        if (finalLap && primed && !frame.finished) {
          finalLapUntil = now + FINAL_LAP_SECONDS;
          flag('show-finallap', true);
        }
      }
      if (finalLapUntil > 0 && (now >= finalLapUntil || frame.finished)) {
        finalLapUntil = 0;
        flag('show-finallap', false);
      }

      flag('is-wrongway', frame.wrongWay && !frame.finished);

      const ends = frame.finished ? -1 : endsInSeconds(frame.endsIn);
      if (ends !== endsIn) {
        endsIn = ends;
        if (ends >= 0) dom.endsIn.textContent = endsInText(ends);
        flag('is-ending', ends >= 0);
        flag('is-ending-soon', ends >= 0 && ends <= ENDS_SOON_SECONDS);
      }

      const kind = frame.finished ? 'none' : frame.warning;
      if (kind !== warning) {
        if (warning !== 'none') dom.warningIcons.get(warning)?.setAttribute('hidden', '');
        warning = kind;
        if (kind !== 'none') {
          dom.warningIcons.get(kind)?.removeAttribute('hidden');
          dom.warningText.textContent = kind === 'seeker' ? 'SEEKER!' : 'COMET!';
        }
        dom.root.dataset.warn = kind;
      }
      const level = kind === 'none' ? 0 : warningStep(frame.warningLevel);
      if (level !== warningLevel) {
        warningLevel = level;
        dom.root.dataset.level = String(level);
      }

      if (frame.finished !== finished) {
        finished = frame.finished;
        flag('is-finished', finished);
        if (finished) dom.finishPlace.textContent = ordinal(frame.rank);
      }
      flag('is-spectating', frame.spectating);
      flag('is-hostlost', frame.hostSilent);

      if (frame.finished || frame.spectating) updateStandings(frame.standings);

      if (feed.expire(now)) renderFeed();
      minimap.draw(frame.dots, now);
      primed = true;
    },

    message(text) {
      if (!text) return;
      feed.push(text, nowSeconds());
      renderFeed();
    },

    dispose() {
      minimap.dispose();
      dom.root.remove();
    },
  };
}
