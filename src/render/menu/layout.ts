/**
 * Where things stand in the menu backdrop and where the camera puts them on the screen. Pure
 * numbers: no Three.js, no DOM, so the rules are tested in Node.
 *
 * The menus lie on top of the picture, so the racers go where the menus leave room (measured on
 * pictures of the real screens):
 *   - home: the screen keeps an empty box for the hero and the stage measures it (slotRoom). Two
 *     columns (laptops; phones held sideways): under the racer card, bottom right. One column
 *     (phones and tablets held upright): between the title and the card.
 *   - setup and join, and a lobby with one racer in it: no box; the hero stands where the older
 *     home screen left room (the numbers in heroFraming).
 *   - lobby: one panel over the middle of the screen. The racers line up along the bottom edge.
 * Stage space: +Y up, the line-up along X at z = 0 facing +Z, the deck stretching away to -Z.
 */

/** Seats in the line-up. */
export const MAX_RACERS = 8;
/** Metres between two karts standing side by side. */
export const SLOT_SPACING = 2.35;
/** Height of the point of a kart the camera frames: about the pilot's chest. */
export const KART_CENTRE_Y = 0.72;
/** What "one kart tall" means for sizing: a kart with its pilot, antennae and all. */
export const KART_HEIGHT = 1.55;

const RAD = Math.PI / 180;

export interface Framing {
  /** Where the subject's centre lands on the screen: 0 left .. 1 right, 0 top .. 1 bottom. */
  x: number;
  y: number;
  /** Height of one kart as a fraction of the screen's height. */
  size: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /**
   * Radians the camera looks to the left of "straight down the deck" (default 0). It slides the
   * gantry with its start lights and its hologram to the right on the screen: out from behind a
   * title that sits in the middle, to above a hero that stands on the right.
   */
  turn?: number;
  /** The subject stands behind text: it gets no ring of light under it. */
  quiet?: boolean;
}

/** True where the home screen shows two columns (see src/ui/styles/home.css). */
export function twoColumns(width: number, height: number): boolean {
  return width >= 900 || (width >= 560 && height <= 699) || (width >= 480 && height <= 480);
}

/** A part of the screen the menus leave free, in CSS pixels from the top left corner. */
export interface FreeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A hero in a room lower than this would be a toy: the menus have the screen to themselves (split screens, the smallest phones). */
export const HERO_MIN_ROOM = 48;

/** A box as getBoundingClientRect() gives it. */
type Box = Readonly<FreeRect>;

/** An edge further off than this many pixels is a new room; less is rounding or the screen's little slide as it appears. */
const ROOM_STEP = 1.5;

/**
 * The room a menu screen marks for the racer (its box `slot`, the canvas' box `canvas`, both in the
 * page's coordinates) as a free rectangle on the canvas. `before` itself when nothing moved; null
 * when the box has no size: its screen is not on show.
 */
export function slotRoom(slot: Box, canvas: Box, before: FreeRect | null): FreeRect | null {
  const left = slot.left - canvas.left;
  const top = slot.top - canvas.top;
  const right = slot.right - canvas.left;
  const bottom = slot.bottom - canvas.top;
  if (!(right - left >= 1 && bottom - top >= 1)) return null;
  if (
    before &&
    Math.abs(left - before.left) < ROOM_STEP &&
    Math.abs(top - before.top) < ROOM_STEP &&
    Math.abs(right - before.right) < ROOM_STEP &&
    Math.abs(bottom - before.bottom) < ROOM_STEP
  ) {
    return before;
  }
  return { left, top, right, bottom };
}

/** Metres the hero's ring of light reaches below the kart on the screen (the camera looks down a little). */
const HERO_DROP = 0.4;
/** The same for a racer in the lobby: its ring and the name tag that stands in front of it. */
const LOBBY_DROP = 0.42;

/**
 * Fits one racer, `tall` metres from the deck to the top of its pilot, into `room`: the whole
 * figure with its ring, standing on the room's lower edge, as large as the room allows.
 */
function fitHero(w: number, h: number, room: FreeRect, tall: number, fov: number, airTop = 10, airBottom = 14, drop = HERO_DROP): Framing {
  const roomH = Math.max(16, room.bottom - room.top - airTop - airBottom);
  const roomW = Math.max(16, room.right - room.left);
  const pxPerM = Math.min(roomH / (tall + drop), (roomW * 0.94) / 3.2, (0.34 * h) / KART_HEIGHT);
  // spare height is shared above and below
  const spare = roomH - (tall + drop) * pxPerM;
  const ground = room.bottom - airBottom - drop * pxPerM - spare * 0.5;
  return { x: (room.left + room.right) / 2 / w, y: (ground - KART_CENTRE_Y * pxPerM) / h, size: (KART_HEIGHT * pxPerM) / h, fov };
}

/**
 * The home screen: one hero, `tall` metres from the deck to the top of its pilot (horns and
 * antennae included). `width` and `height` are the window's CSS pixels. `free` is the room the
 * menus leave for the hero when the menus say so or the screen marks it (slotRoom); without it the
 * hero stands in a room assumed for the size of the window.
 */
export function heroFraming(width: number, height: number, tall = KART_HEIGHT, free: FreeRect | null = null): Framing {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (free) {
    // (in the upper half the camera stands low: the ring is a thin line under the kart)
    const high = free.top + free.bottom < h;
    // the small pilots are not blown up to the tall ones' size: big racers look big
    return fitHero(w, h, free, Math.max(tall, 1.7), w < h ? 44 : 38, 4, 4, high ? 0.22 : HERO_DROP);
  }
  // Without a measured room every pilot is framed as if it were at least this tall: the deck and
  // the gantry keep their place on the screen when the player tries one pilot after another.
  const fit = Math.max(tall, 1.85);
  if (h <= 480 || (w >= 900 && h >= 600)) {
    // Sideways phones: only the strip under the racer card is free, 18 % of the height.
    if (h <= 480) return fitHero(w, h, { left: w * 0.52, top: h * 0.818, right: w, bottom: h }, fit, 38, 3, 3, 0.14);
    // Laptops: the card is 316 px tall and centred; the hero stands under it.
    const left = w * 0.525;
    return fitHero(w, h, { left, top: h / 2 + 158, right: Math.min(w, left + 540), bottom: h }, fit, 38);
  }
  // one column, at most 440 px wide, in the middle
  const margin = (w - Math.min(440, w)) / 2;
  if (margin >= 150) {
    const size = Math.min(0.32, (margin * 0.86) / 1.5 / h) * Math.min(1, (KART_HEIGHT + 0.15) / tall);
    return { x: 1 - (margin * 0.5) / w, y: 0.66, size, fov: 38, turn: 19 * RAD };
  }
  // A phone held upright: the column is centred, so the same band is free above and below it.
  const band = (h - (h > 700 ? 606 : 572)) / 2;
  if (band >= 96) return fitHero(w, h, { left: 0, top: 0, right: w, bottom: band - 2 }, tall, 44, 8, 6, 0.2);
  // No room at all: the pilot looks out over the title, its head just under the top edge.
  const pxPerM = (0.125 * h) / KART_HEIGHT;
  return { x: 0.5, y: (8 + (tall - KART_CENTRE_Y) * pxPerM) / h, size: 0.125, fov: 44, quiet: true };
}

/**
 * The lobby: a row of racers, `rowWidth` metres from the first to the last, the tallest `tall`
 * metres high. `free` as for the hero; without it the room is the strip under the lobby panel.
 * null: there is no room for a row (phones, where the panel covers the screen); the racers are
 * not shown rather than peeking out from behind the panel.
 */
export function lobbyFraming(width: number, height: number, rowWidth: number, tall = KART_HEIGHT, free: FreeRect | null = null): Framing | null {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const upright = w < h;
  let room = free;
  if (!room) {
    // the panel is about 394 px tall and centred
    if (upright || h <= 480 || h / 2 - 200 < 96) return null;
    room = { left: 0, top: h / 2 + 200, right: w, bottom: h };
  }
  const roomH = Math.max(16, room.bottom - room.top - 8 - 12);
  const roomW = Math.max(16, room.right - room.left);
  // the row with half a kart of air at both ends inside 94 % of the width; never larger than the hero
  const pxPerM = Math.min(roomH / (tall + LOBBY_DROP), (roomW * 0.94) / (rowWidth + SLOT_SPACING), (0.3 * h) / KART_HEIGHT);
  const spare = roomH - (tall + LOBBY_DROP) * pxPerM;
  const ground = room.bottom - 12 - LOBBY_DROP * pxPerM - spare * 0.5;
  return { x: (room.left + room.right) / 2 / w, y: (ground - KART_CENTRE_Y * pxPerM) / h, size: (KART_HEIGHT * pxPerM) / h, fov: upright ? 44 : 38 };
}

/** The view when nobody is shown: from above the apron, down the deck to the gantry. */
export function scenicFraming(width: number, height: number): Framing {
  return { x: 0.5, y: 1.42, size: 0.2, fov: width < height ? 44 : 38 };
}

/** Height of the neon along the lower edge of the gantry's beam and how far down the deck the gantry stands (see deck.ts). */
const BEAM_NEON_Y = 13.9;
const BEAM_Z = -18.4;

/**
 * Brightness of the neon on the gantry's beam, 0..1: full where the beam shows in the sky above
 * the menus, low where the title (home) or the panel (lobby) lies across it.
 */
export function beamLevel(framing: Framing, width: number, height: number, lobby: boolean): number {
  const h = Math.max(1, height);
  const tanV = Math.tan((framing.fov * RAD) / 2);
  const d = distanceFor(framing);
  const stand = standFor(framing, Math.max(1, width) / h, { side: 0, lift: 0 });
  // a camera that looks down instead of standing high (the hero at the top of an upright phone) shows no sky at all
  if (framing.y < 0.5) return 0.3;
  const rise = Math.atan((BEAM_NEON_Y - KART_CENTRE_Y - stand.lift * d) / (d - BEAM_Z)) - AXIS_RISE;
  const y = (0.5 - Math.tan(rise) / tanV / 2) * h;
  // the top of the title or of the lobby's panel
  const top = lobby ? h / 2 - 200 : twoColumns(width, h) ? (h <= 480 ? h * 0.1 : h / 2 - 218) : h * 0.07;
  return y < top - 6 ? 1 : 0.28;
}

/** Brightness of the circuit's walls of light, 0..1: low on a sideways phone, where the road swings in behind the title. */
export function roadLevel(width: number, height: number, lobby: boolean): number {
  return !lobby && height <= 480 && width > height ? 0.3 : 1;
}

/** The sky's band above the menus is composed for a camera that looks this far above level, straight down the deck. */
export const AXIS_RISE = 2.5 * RAD;

export interface Stand {
  /** Where the camera stands, in metres per metre of depth: to the side of its subject and above it. */
  side: number;
  lift: number;
}

/**
 * Where the camera must stand so that it looks straight down the deck (or `turn` to the left of
 * that, and AXIS_RISE above level) while its subject sits at the framing's place on the screen. That keeps the deck, the
 * gantry and the sky where they were composed on every screen; only the subject's place changes.
 * A subject near the top of the screen would need a camera under the deck: it stays just above
 * the subject's own height and looks down instead.
 */
export function standFor(framing: Framing, aspect: number, out: Stand): Stand {
  const tanV = Math.tan((framing.fov * RAD) / 2);
  out.side = -Math.tan(Math.atan((2 * framing.x - 1) * tanV * aspect) - (framing.turn ?? 0));
  const below = Math.atan((2 * framing.y - 1) * tanV);
  out.lift = Math.max(0.07, Math.tan(below - AXIS_RISE));
  return out;
}

/** Depth in front of the camera at which one kart has the framing's size. */
export function distanceFor(framing: Framing): number {
  return KART_HEIGHT / (framing.size * 2 * Math.tan((framing.fov * RAD) / 2));
}

/**
 * Sideways place of seat `index` in the line-up: the first racer in the middle, the next to its
 * right, then left, and so on outward. A seat never moves when somebody joins or leaves further
 * out; the camera follows the middle of the row instead.
 */
export function slotOffset(index: number): number {
  const step = Math.ceil(index / 2);
  if (step === 0) return 0;
  return index % 2 === 1 ? step : -step;
}

/** Stage position of seat `index`: a shallow arc that opens toward the camera. */
export function slotPosition(index: number, out: { x: number; z: number }): { x: number; z: number } {
  const x = slotOffset(index) * SLOT_SPACING;
  out.x = x;
  out.z = -0.012 * x * x;
  return out;
}

/** The middle of a row of `count` racers and its width, along X. */
export function rowSpan(count: number): { centre: number; width: number } {
  let min = 0;
  let max = 0;
  for (let i = 0; i < Math.min(count, MAX_RACERS); i++) {
    const x = slotOffset(i) * SLOT_SPACING;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  return { centre: (min + max) / 2, width: max - min };
}

export interface Aim {
  /** Rotation about X then about Y (Euler order YXZ), radians. */
  pitch: number;
  yaw: number;
}

/**
 * The camera's heading that puts the direction (dx, dy, dz) from the camera to its subject at
 * the screen point (x, y) (fractions as in Framing), for a vertical field of view and an aspect.
 * The horizon stays level.
 */
export function aimAt(dx: number, dy: number, dz: number, x: number, y: number, fovDeg: number, aspect: number, out: Aim): Aim {
  const tanV = Math.tan((fovDeg * RAD) / 2);
  // the subject's direction in the camera's own frame (it looks along -Z)
  let cx = (2 * x - 1) * tanV * aspect;
  let cy = (1 - 2 * y) * tanV;
  let cz = -1;
  const cl = Math.hypot(cx, cy, cz);
  cx /= cl;
  cy /= cl;
  cz /= cl;
  const wl = Math.hypot(dx, dy, dz) || 1;
  const wx = dx / wl;
  const wy = dy / wl;
  const wz = dz / wl;
  // pitch: after turning about X the height must already be right
  const a = Math.hypot(cy, cz);
  const pitch = -Math.acos(Math.max(-1, Math.min(1, wy / a))) - Math.atan2(cz, cy);
  const vz = cy * Math.sin(pitch) + cz * Math.cos(pitch);
  // yaw: turn about Y until the rest agrees
  out.pitch = pitch;
  out.yaw = Math.atan2(wx, wz) - Math.atan2(cx, vz);
  return out;
}
