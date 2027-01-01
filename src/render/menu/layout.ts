/**
 * Where things stand in the menu backdrop and where the camera puts them on the screen. Pure
 * numbers: no Three.js, no DOM, so the rules are tested in Node.
 *
 * The menus lie on top of the picture, so the racers go where the menus leave room (measured on
 * pictures of the real screens):
 *   - home, two columns (laptops; phones held sideways): title and buttons left, the racer card
 *     right. Free: a band along the top and the strip under the card. The hero stands under the
 *     card, bottom right.
 *   - home, one narrow column (a phone held upright): the menu covers nearly everything. The hero
 *     stands at the very top, behind and above the title.
 *   - home, one column on a wide window (960 x 540): the hero stands beside the column.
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
}

/** True where the home screen shows two columns (see src/ui/styles/home.css). */
export function twoColumns(width: number, height: number): boolean {
  return height <= 480 || (width >= 900 && height >= 600);
}

/** The home screen: one hero. `width` and `height` are the window's CSS pixels. */
export function heroFraming(width: number, height: number): Framing {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (twoColumns(w, h)) {
    // Laptops: the strip under the card is 28 % of the height. Sideways phones: 18 %, so the
    // hero is smaller and sits lower, with its underside at the very edge of the screen.
    if (h <= 480) return { x: 0.8, y: 0.885, size: 0.2, fov: 38 };
    return { x: 0.715, y: 0.855, size: 0.225, fov: 38 };
  }
  // one column, at most 440 px wide, in the middle
  const margin = (w - Math.min(440, w)) / 2;
  if (margin >= 150) {
    const size = Math.min(0.32, (margin * 0.86) / 1.5 / h);
    return { x: 1 - (margin * 0.5) / w, y: 0.66, size, fov: 38, turn: 19 * RAD };
  }
  // a phone held upright: the very top of the screen, the pilot looking out over the title
  return { x: 0.5, y: 0.07, size: 0.125, fov: 44 };
}

/** The lobby: `count` racers in a row, `rowWidth` metres from the first to the last. */
export function lobbyFraming(width: number, height: number, rowWidth: number): Framing {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const aspect = w / h;
  const upright = aspect < 1;
  const fov = upright ? 44 : 38;
  // as big as the free band allows, as small as it takes to show the whole row
  const most = upright ? 0.13 : h <= 480 ? 0.2 : 0.17;
  // the row, with half a kart of air at both ends, inside 94 % of the width
  const fit = (KART_HEIGHT * aspect * 0.94) / (rowWidth + SLOT_SPACING);
  const size = Math.min(most, fit);
  return { x: 0.5, y: upright ? 0.075 : 0.9, size, fov };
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
