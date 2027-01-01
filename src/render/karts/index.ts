/**
 * Kart and pilot models. PLACEHOLDER: a coloured box. The real models (design §6.5, §10) replace
 * the body; keep the exported names.
 *
 * Model space: origin on the ground under the kart's centre, +Y up, **-Z forward**, +X right,
 * sized for a kart about 1.6 m wide and 2.4 m long. The renderer sets `object`'s position and
 * orientation every frame; everything inside (wheels, lean, hop, spin-out, flames, shield bubble)
 * is animated by update().
 */
import { BoxGeometry, Color, Mesh, MeshLambertMaterial, type Object3D } from 'three';
import { SEAT_COLORS } from '@/core/catalog';
import type { KartState } from '@/core/sim';
import type { PilotId, Quality } from '@/core/types';

export interface KartVisual {
  readonly object: Object3D;
  /**
   * Animates the model from the kart's state. `dt` is real seconds since the last frame, `time`
   * the race time in seconds.
   */
  update(kart: KartState, dt: number, time: number): void;
  dispose(): void;
}

export function createKartVisual(_pilot: PilotId, seat: number, _quality: Quality): KartVisual {
  const geometry = new BoxGeometry(1.6, 0.8, 2.4);
  geometry.translate(0, 0.4, 0);
  const material = new MeshLambertMaterial({ color: new Color(SEAT_COLORS[seat % SEAT_COLORS.length]) });
  const object = new Mesh(geometry, material);
  return {
    object,
    update() {},
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
