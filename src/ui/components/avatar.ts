/**
 * Pilot faces: eight original drawings, one per pilot, in the catalog colours. They are drawn on a
 * 48-unit square with chunky shapes so each stays recognisable at 40 px.
 */
import { PILOTS, SEAT_COLORS } from '@/core/catalog';
import type { PilotId } from '@/core/types';
import { art, setStyleVar } from './dom';

const INK = '#0b1030';

type Draw = (color: string, trim: string) => string;

const FACES: Record<PilotId, Draw> = {
  // Boxy robot with an antenna.
  pix: (c, t) => `
    <line x1="24" y1="13" x2="24" y2="6" stroke="${t}" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="24" cy="5.5" r="3.2" fill="#ff4fd8"/>
    <rect x="4.5" y="20" width="5" height="10" rx="2.5" fill="${t}"/>
    <rect x="38.5" y="20" width="5" height="10" rx="2.5" fill="${t}"/>
    <rect x="8.5" y="12" width="31" height="28" rx="7" fill="${c}"/>
    <rect x="12.5" y="17" width="23" height="13" rx="4.5" fill="${INK}"/>
    <rect x="16" y="20" width="5.5" height="7" rx="1.8" fill="${t}"/>
    <rect x="26.5" y="20" width="5.5" height="7" rx="1.8" fill="${t}"/>
    <rect x="18" y="33.5" width="12" height="3" rx="1.5" fill="${INK}" opacity="0.55"/>`,
  // Three-eyed jelly.
  blip: (c, t) => `
    <path d="M7 35C7 16 13 7 24 7s17 9 17 28q-4 6-8.5 0q-4.25 6-8.5 0q-4.25 6-8.5 0Q11 41 7 35Z" fill="${c}"/>
    <ellipse cx="17" cy="12.5" rx="5" ry="2.2" fill="#fff" opacity="0.45" transform="rotate(-24 17 12.5)"/>
    <circle cx="14.5" cy="24" r="4.2" fill="#fff"/><circle cx="24" cy="20" r="5.2" fill="#fff"/><circle cx="33.5" cy="24" r="4.2" fill="#fff"/>
    <circle cx="15" cy="24.5" r="2" fill="${INK}"/><circle cx="24" cy="20.5" r="2.5" fill="${INK}"/><circle cx="33" cy="24.5" r="2" fill="${INK}"/>
    <path d="M19.5 30.5q4.5 3.5 9 0" fill="none" stroke="${t}" stroke-width="2.2" stroke-linecap="round"/>`,
  // Round one-eyed repair droid.
  sprocket: (c, t) => `
    <rect x="21.5" y="3.5" width="5" height="6" rx="1.5" fill="${t}"/>
    <circle cx="24" cy="25.5" r="17.5" fill="${c}"/>
    <path d="M8.5 33.5Q24 42 39.5 33.5" fill="none" stroke="${t}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="9.5" cy="24" r="2.2" fill="${t}"/><circle cx="38.5" cy="24" r="2.2" fill="${t}"/>
    <circle cx="24" cy="22.5" r="9.5" fill="${INK}"/>
    <circle cx="24" cy="22.5" r="6.3" fill="#29e6ff"/>
    <circle cx="24" cy="22.5" r="2.8" fill="${INK}"/>
    <circle cx="26.6" cy="19.8" r="1.6" fill="#fff"/>`,
  // Kid astronaut with a star on the visor.
  nova: (c, t) => `
    <rect x="20.5" y="3.5" width="7" height="7" rx="2.5" fill="${c}"/>
    <circle cx="6.5" cy="25.5" r="4.2" fill="${c}"/><circle cx="41.5" cy="25.5" r="4.2" fill="${c}"/>
    <circle cx="24" cy="24.5" r="18" fill="${t}"/>
    <rect x="10.5" y="14.5" width="27" height="18.5" rx="9.2" fill="#1a1440" stroke="${c}" stroke-width="2.4"/>
    <polygon points="24,17 25.65,21.23 30.18,21.49 26.66,24.37 27.82,28.76 24,26.3 20.18,28.76 21.34,24.37 17.82,21.49 22.35,21.23" fill="#ffe14d"/>
    <path d="M15 37.5q9 4 18 0" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>`,
  // Cat-eared alien in goggles.
  zazz: (c, t) => `
    <polygon points="8,22 9.5,4 22,13.5" fill="${c}"/><polygon points="40,22 38.5,4 26,13.5" fill="${c}"/>
    <polygon points="11.5,16 12,8.5 17,12.5" fill="${t}"/><polygon points="36.5,16 36,8.5 31,12.5" fill="${t}"/>
    <ellipse cx="24" cy="28" rx="16.5" ry="14.5" fill="${c}"/>
    <rect x="7.5" y="21.5" width="33" height="5" fill="${t}"/>
    <circle cx="16.8" cy="24.5" r="6.6" fill="#ffe14d" stroke="${t}" stroke-width="2.6"/>
    <circle cx="31.2" cy="24.5" r="6.6" fill="#ffe14d" stroke="${t}" stroke-width="2.6"/>
    <ellipse cx="16.8" cy="24.5" rx="1.4" ry="3.6" fill="${INK}"/><ellipse cx="31.2" cy="24.5" rx="1.4" ry="3.6" fill="${INK}"/>
    <path d="M21 36q3 2.5 3-1q0 3.5 3 1" fill="none" stroke="${t}" stroke-width="1.8" stroke-linecap="round"/>`,
  // Octopus in a water-bowl helmet.
  mimi: (c, t) => `
    <rect x="13.5" y="39" width="21" height="5.5" rx="2.7" fill="#bfefff"/>
    <circle cx="24" cy="22.5" r="18" fill="#7fd4ff" fill-opacity="0.26" stroke="#bfefff" stroke-width="2.2"/>
    <circle cx="14.5" cy="31" r="3.4" fill="${c}"/><circle cx="20.8" cy="33.5" r="3.4" fill="${c}"/>
    <circle cx="27.2" cy="33.5" r="3.4" fill="${c}"/><circle cx="33.5" cy="31" r="3.4" fill="${c}"/>
    <ellipse cx="24" cy="21.5" rx="11.5" ry="10.5" fill="${c}"/>
    <circle cx="19.5" cy="21" r="2.8" fill="${INK}"/><circle cx="28.5" cy="21" r="2.8" fill="${INK}"/>
    <circle cx="20.4" cy="20" r="0.9" fill="#fff"/><circle cx="29.4" cy="20" r="0.9" fill="#fff"/>
    <circle cx="15.8" cy="25.5" r="2" fill="${t}"/><circle cx="32.2" cy="25.5" r="2" fill="${t}"/>
    <path d="M21.5 26q2.5 2 5 0" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M10.5 15.5Q13.5 8.5 20.5 6.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity="0.75"/>`,
  // Horned bruiser in armour.
  rook: (c, t) => `
    <path d="M13 19Q3.5 15 5.5 3.5Q10.5 10.5 18 12.5Z" fill="${t}"/>
    <path d="M35 19Q44.5 15 42.5 3.5Q37.5 10.5 30 12.5Z" fill="${t}"/>
    <path d="M8.5 23Q8.5 10 24 10t15.5 13v9Q39.5 43 24 43T8.5 32Z" fill="${c}"/>
    <rect x="22.3" y="10" width="3.4" height="10.5" fill="${t}"/>
    <path d="M12.5 21.5h23l-3.2 7.5h-16.6Z" fill="${INK}"/>
    <polygon points="15.5,23 22.3,24.8 21.3,27.5 16.5,26.8" fill="#ffe14d"/>
    <polygon points="32.5,23 25.7,24.8 26.7,27.5 31.5,26.8" fill="#ffe14d"/>
    <path d="M17.5 34.5h13M20 38.5h8" fill="none" stroke="${t}" stroke-width="2.2" stroke-linecap="round"/>`,
  // Rock golem with glowing cracks.
  boulder: (c, t) => `
    <polygon points="9.5,18 18,7.5 31.5,6.5 40.5,16 42.5,30.5 34,41.5 15.5,42.5 5.5,32" fill="#6e5843" stroke="${t}" stroke-width="2" stroke-linejoin="round"/>
    <polygon points="18,7.5 31.5,6.5 28,14 20,14.5" fill="#8f765a"/>
    <path d="M18 7.5l2.5 8l-4 5M40.5 16l-6.5 3l2 5.5M15.5 42.5l3-7l7 2" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="14.5" y="22.5" width="7" height="4.6" rx="1" fill="${c}"/><rect x="26.5" y="22.5" width="7" height="4.6" rx="1" fill="${c}"/>
    <path d="M17 33l4-2l3.5 2l3.5-2l4 2" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
};

function faceMarkup(pilot: PilotId): string {
  const info = PILOTS[pilot];
  return `<svg viewBox="0 0 48 48" focusable="false">${FACES[pilot](info.color, info.trim)}</svg>`;
}

export function seatColor(seat: number): string {
  return SEAT_COLORS[((seat % SEAT_COLORS.length) + SEAT_COLORS.length) % SEAT_COLORS.length] as string;
}

/** A round avatar. The ring takes the seat colour when a seat is given, else the pilot's own. */
export function avatar(pilot: PilotId, seat?: number): HTMLSpanElement {
  const node = art('', 'nd-avatar');
  setAvatar(node, pilot, seat);
  return node;
}

/** Redraws only when the pilot changed. */
export function setAvatar(node: HTMLElement, wanted: PilotId, seat?: number): void {
  // A pilot id this build does not know (a newer host, a bad message) must not break a screen.
  const pilot: PilotId = wanted in FACES ? wanted : 'pix';
  if (node.dataset.pilot !== pilot) {
    node.dataset.pilot = pilot;
    node.innerHTML = faceMarkup(pilot);
  }
  setStyleVar(node, '--ring', seat === undefined ? PILOTS[pilot].color : seatColor(seat));
}
