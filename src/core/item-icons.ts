/**
 * Original icons for the nine items, as SVG markup on a 48 x 48 grid. Shared display data (like the
 * colours in catalog.ts): the HUD's item slot and the touch Item button both draw from here.
 * The strings are authored here and contain no outside text, so they are safe to set as markup.
 */
import { Item, type ItemId } from './types';

/** Dark outline that gives the icons their cartoon edge. */
const INK = '#0a0f2c';
const EDGE = `stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"`;

/** One turbo cell lying on its side, nose to the right, centred on 0,0. */
function cell(fill: string): string {
  return (
    `<path d="M-19 0l8-5v10z" fill="#ff5a1f" ${EDGE}/>` +
    `<rect x="-12" y="-8" width="24" height="16" rx="8" fill="${fill}" ${EDGE}/>` +
    `<rect x="9" y="-5" width="7" height="10" rx="2" fill="#fff3cf" ${EDGE}/>` +
    `<path d="M-6-4l4 4-4 4M0-4l4 4-4 4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

const MINE_SPIKES =
  'M24 5v8M24 35v8M5 24h8M35 24h8M10.6 10.6l5.6 5.6M31.8 31.8l5.6 5.6M37.4 10.6l-5.6 5.6M16.2 31.8l-5.6 5.6';

const BODIES: Record<ItemId, string> = {
  [Item.None]: '',
  [Item.Turbo]: `<g transform="translate(25 24) rotate(-32) scale(1.15)">${cell('#ffb020')}</g>`,
  [Item.TripleTurbo]:
    `<g transform="translate(26 11) rotate(-14) scale(0.72)">${cell('#ffc247')}</g>` +
    `<g transform="translate(24 24) rotate(-14) scale(0.72)">${cell('#ff9a1a')}</g>` +
    `<g transform="translate(22 37) rotate(-14) scale(0.72)">${cell('#ff7a1a')}</g>`,
  [Item.Bolt]:
    `<path d="M29 3L9 27h11l-4 18 22-26H26z" fill="#7dff6b" ${EDGE}/>` +
    `<path d="M26 10l-9 12h8" fill="none" stroke="#eaffdf" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  [Item.Seeker]:
    `<path d="M9 34l-5 8M39 34l5 8" fill="none" stroke="#ffb3c1" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M24 3l15 33-15-7-15 7z" fill="#ff4d6d" ${EDGE}/>` +
    `<circle cx="24" cy="20" r="5.5" fill="#fff" ${EDGE}/>` +
    `<circle cx="24" cy="19" r="2.2" fill="${INK}"/>` +
    `<path d="M17 38q7 6 14 0" fill="none" stroke="#ffd23f" stroke-width="3" stroke-linecap="round"/>`,
  [Item.Mine]:
    `<path d="${MINE_SPIKES}" fill="none" stroke="${INK}" stroke-width="6.5" stroke-linecap="round"/>` +
    `<path d="${MINE_SPIKES}" fill="none" stroke="#e3c2ff" stroke-width="2.5" stroke-linecap="round"/>` +
    `<circle cx="24" cy="24" r="12.5" fill="#c77dff" ${EDGE}/>` +
    `<path d="M16 21a9 9 0 0 1 7-6" fill="none" stroke="#f1e0ff" stroke-width="2.2" stroke-linecap="round"/>` +
    `<circle cx="24" cy="25" r="4.5" fill="#ff4d6d" ${EDGE}/>`,
  [Item.Shield]:
    `<circle cx="24" cy="24" r="19" fill="#4dd2ff" fill-opacity="0.32" stroke="${INK}" stroke-width="5"/>` +
    `<circle cx="24" cy="24" r="19" fill="none" stroke="#4dd2ff" stroke-width="2.6"/>` +
    `<path d="M11 22a14 14 0 0 1 10-11" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>` +
    `<path d="M24 14l8 4v7q0 6-8 10-8-4-8-10v-7z" fill="#bff0ff" fill-opacity="0.85" ${EDGE}/>`,
  [Item.Pulse]:
    `<circle cx="24" cy="24" r="19.5" fill="none" stroke="${INK}" stroke-width="5"/>` +
    `<circle cx="24" cy="24" r="19.5" fill="none" stroke="#ffe14d" stroke-width="2.4" stroke-dasharray="9 5"/>` +
    `<circle cx="24" cy="24" r="12.5" fill="none" stroke="#fff3a6" stroke-width="2.4"/>` +
    `<path d="M24 12l3 8 8-3-4 7 6 5-8 1 0 8-5-6-6 5 1-8-8-2 7-4-3-8 7 4z" fill="#ffe14d" ${EDGE}/>`,
  [Item.Comet]:
    `<path d="M45 3L24 13Q7 21 7 33a11 11 0 0 0 21 5q3-14 17-35z" fill="#5a8dff" ${EDGE}/>` +
    `<path d="M40 9L25 22M36 18l-8 12" fill="none" stroke="#cfe0ff" stroke-width="2.2" stroke-linecap="round"/>` +
    `<circle cx="18" cy="33" r="7" fill="#fff6d6" ${EDGE}/>` +
    `<circle cx="16" cy="31" r="1.8" fill="#ffb020"/><circle cx="21" cy="35.5" r="1.3" fill="#ffb020"/>`,
  [Item.Warp]:
    `<path d="M3 13h9M2 24h7M3 35h9" fill="none" stroke="#ffb8ee" stroke-width="2.6" stroke-linecap="round"/>` +
    `<ellipse cx="29" cy="24" rx="9" ry="19" fill="none" stroke="${INK}" stroke-width="6.5"/>` +
    `<ellipse cx="29" cy="24" rx="9" ry="19" fill="none" stroke="#ff4fd8" stroke-width="3"/>` +
    `<path d="M12 19h17v-8l16 13-16 13v-8H12z" fill="#fff" ${EDGE}/>` +
    `<path d="M38 24a9 19 0 0 1-9 19" fill="none" stroke="#ff4fd8" stroke-width="3" stroke-linecap="round"/>`,
};

/** A complete `<svg>` element for an item ('' for Item.None). Size it with CSS. */
export function itemIconSvg(item: ItemId): string {
  const body = BODIES[item];
  if (!body) return '';
  return `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">${body}</svg>`;
}
