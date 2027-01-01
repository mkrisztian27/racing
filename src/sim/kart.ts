/**
 * Kart driving physics (design §8.3, §18.3). The model lives in ./kart/:
 *   step.ts     one tick of one kart
 *   drive.ts    steering, grip, drift, speed
 *   surface.ts  walls, open edges, floor, launch and landing
 *   special.ts  grid and start boost, rescue flight, warp, slipstream
 *   collide.ts  kart-to-kart bumps
 */
export { stepKart } from './kart/step';
export { collideKarts } from './kart/collide';
