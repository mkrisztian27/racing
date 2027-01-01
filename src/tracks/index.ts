/** The track list. Track files are data only; build a runtime with sim/track/build.ts. */
import type { TrackDef } from '@/core/track';
import type { TrackId } from '@/core/types';
import { alien } from './alien';
import { megacity } from './megacity';
import { orbital } from './orbital';

export const TRACK_DEFS: Record<TrackId, TrackDef> = { megacity, orbital, alien };

/** The Nebula Cup runs the tracks in this order: easiest first. */
export const CUP_TRACKS: readonly TrackId[] = ['megacity', 'orbital', 'alien'];

export function getTrackDef(id: TrackId): TrackDef {
  return TRACK_DEFS[id];
}
