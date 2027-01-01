/** Builds the HUD's elements. No behaviour here: index.ts drives them. */
import { itemIconSvg } from '@/core/item-icons';
import { Item, ROLLABLE_ITEMS, type ItemId } from '@/core/types';

function el(className: string, parent?: HTMLElement, text?: string): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
}

const WRONG_WAY_ICON =
  '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M34 42V22a10 10 0 0 0-20 0v6" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><path d="M5 24l9 11 9-11" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export interface HudDom {
  root: HTMLDivElement;
  place: HTMLDivElement;
  placeNumber: HTMLDivElement;
  placeSuffix: HTMLDivElement;
  placeTotal: HTMLDivElement;
  lap: HTMLDivElement;
  lapValue: HTMLDivElement;
  item: HTMLDivElement;
  /** One pre-built icon per item; exactly one is shown at a time. */
  itemIcons: Map<ItemId, HTMLDivElement>;
  itemCount: HTMLDivElement;
  itemName: HTMLDivElement;
  feed: HTMLDivElement;
  time: Text;
  lapFlash: HTMLDivElement;
  lapFlashLabel: HTMLDivElement;
  lapFlashTime: HTMLDivElement;
  mapBox: HTMLDivElement;
  meter: HTMLDivElement;
  meterFill: HTMLDivElement;
  meterSpeed: Text;
  countdown: HTMLDivElement;
  finalLap: HTMLDivElement;
  endsIn: HTMLDivElement;
  warning: HTMLDivElement;
  warningIcons: Map<'seeker' | 'comet', HTMLDivElement>;
  warningText: HTMLDivElement;
  finishPlace: HTMLDivElement;
  standings: HTMLDivElement;
}

export function buildHud(parent: HTMLElement, mapCanvas: HTMLCanvasElement): HudDom {
  const root = el('nd-hud');
  root.hidden = true;

  // Top left: place, lap, item slot, and the message feed below them.
  const left = el('nd-hud-left', root);
  const row = el('nd-hud-row', left);
  const placeBox = el('nd-hud-placebox', row);
  const place = el('nd-hud-place', placeBox);
  const placeNumber = el('nd-hud-place-n', place);
  const placeSuffix = el('nd-hud-place-s', place);
  const placeTotal = el('nd-hud-place-t', place);
  const lap = el('nd-hud-lap', placeBox);
  el('nd-hud-lap-label', lap, 'LAP');
  const lapValue = el('nd-hud-lap-value', lap);

  const itemBox = el('nd-hud-itembox', row);
  const item = el('nd-hud-item is-empty', itemBox);
  const itemIcons = new Map<ItemId, HTMLDivElement>();
  for (const id of ROLLABLE_ITEMS) {
    const icon = el('nd-hud-item-icon', item);
    icon.innerHTML = itemIconSvg(id);
    icon.hidden = true;
    itemIcons.set(id, icon);
  }
  const itemCount = el('nd-hud-item-count', item);
  const itemName = el('nd-hud-item-name', itemBox);
  const feed = el('nd-hud-feed', left);

  // Top centre: the clock, and the short-lived things that belong with it.
  const centre = el('nd-hud-centre', root);
  const clock = el('nd-hud-time', centre);
  const time = document.createTextNode('0:00.00');
  clock.append(time);
  const lapFlash = el('nd-hud-lapflash', centre);
  const lapFlashLabel = el('nd-hud-lapflash-label', lapFlash);
  const lapFlashTime = el('nd-hud-lapflash-time', lapFlash);
  el('nd-hud-spectating', centre, 'SPECTATING');
  // Shown after two seconds of silence, which is usually a stall that passes: "lost" is only said
  // (by the game, on the home screen) once the connection has really gone.
  el('nd-hud-host', centre, 'Waiting for the host…');

  const mapBox = el('nd-hud-map', root);
  mapBox.append(mapCanvas);

  const meter = el('nd-hud-meter', root);
  const speedBox = el('nd-hud-meter-speed', meter);
  const meterSpeed = document.createTextNode('0');
  speedBox.append(meterSpeed);
  const bar = el('nd-hud-meter-bar', meter);
  const meterFill = el('nd-hud-meter-fill', bar);
  el('nd-hud-meter-mark', bar);
  const pips = el('nd-hud-meter-pips', meter);
  for (let tier = 1; tier <= 3; tier++) el(`nd-hud-pip nd-hud-pip-${tier}`, pips);

  // Alerts sit in the sky above the road, never over the kart.
  const alerts = el('nd-hud-alerts', root);
  // The clock that ends the race for those still driving: first in the column, so it never jumps.
  const endsIn = el('nd-hud-endsin', alerts);
  endsIn.setAttribute('role', 'timer');
  const wrongWay = el('nd-hud-wrongway', alerts);
  wrongWay.innerHTML = WRONG_WAY_ICON;
  el('', wrongWay, 'WRONG WAY');
  const warning = el('nd-hud-warning', alerts);
  const warningIcons = new Map<'seeker' | 'comet', HTMLDivElement>();
  for (const [kind, id] of [
    ['seeker', Item.Seeker],
    ['comet', Item.Comet],
  ] as const) {
    const icon = el('nd-hud-warning-icon', warning);
    icon.innerHTML = itemIconSvg(id);
    icon.hidden = true;
    warningIcons.set(kind, icon);
  }
  const warningText = el('nd-hud-warning-text', warning);
  const finalLap = el('nd-hud-finallap', alerts, 'FINAL LAP');

  const countdown = el('nd-hud-countdown', root);

  const finish = el('nd-hud-finish', root);
  el('nd-hud-finish-title', finish, 'FINISH!');
  const finishPlace = el('nd-hud-finish-place', finish);
  const standings = el('nd-hud-standings', root);

  parent.append(root);
  return {
    root,
    place,
    placeNumber,
    placeSuffix,
    placeTotal,
    lap,
    lapValue,
    item,
    itemIcons,
    itemCount,
    itemName,
    feed,
    time,
    lapFlash,
    lapFlashLabel,
    lapFlashTime,
    mapBox,
    meter,
    meterFill,
    meterSpeed,
    countdown,
    finalLap,
    endsIn,
    warning,
    warningIcons,
    warningText,
    finishPlace,
    standings,
  };
}
