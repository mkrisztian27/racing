/** Field-of-view rules. Pure. */

/** Vertical, degrees. Narrower than most chase cameras: the kart is the hero, not the road's edges. */
export const BASE_FOV = 62;
/** The kick while a boost burns: enough to feel, not so much that the kart shrinks away. */
export const BOOST_FOV = 69;
/** In portrait the vertical field of view widens so the horizontal one never drops below this. */
export const MIN_HORIZONTAL_FOV = 60;

const RAD = Math.PI / 180;

export function horizontalFov(verticalDeg: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((verticalDeg * RAD) / 2) * aspect)) / RAD;
}

/**
 * The vertical field of view to give the camera: `desired`, unless the viewport is so narrow
 * that the horizontal view would fall under MIN_HORIZONTAL_FOV (a phone held upright).
 */
export function verticalFovFor(desired: number, aspect: number): number {
  if (!(aspect > 0)) return desired;
  const needed = (2 * Math.atan(Math.tan((MIN_HORIZONTAL_FOV * RAD) / 2) / aspect)) / RAD;
  return Math.min(130, Math.max(desired, needed));
}
