import { el, setText } from '../components/dom';
import { TRACK_CARDS } from '../components/tracks';
import type { ViewFactory } from './types';

export const loadingScreen: ViewFactory = () => {
  const track = el('h1', 'nd-heading nd-loading__track');
  const text = el('p', 'nd-loading__text');
  const root = el(
    'section',
    'nd-screen nd-loading',
    el('div', 'nd-loading__box', el('span', 'nd-spinner nd-spinner--big'), track, text),
  );
  root.setAttribute('role', 'status');
  return {
    el: root,
    update(state) {
      const room = state.room;
      const trackId = room
        ? room.cup
          ? (room.cup.tracks[room.cup.raceIndex] ?? room.settings.track)
          : room.settings.track
        : null;
      const raceLabel = room?.cup ? `Race ${room.cup.raceIndex + 1} of ${room.cup.tracks.length} · ` : '';
      setText(track, trackId ? `${raceLabel}${TRACK_CARDS[trackId].name}` : '');
      setText(text, state.loadingText ?? 'Warming up the engines…');
    },
  };
};
