import { button, el, setShown, setText } from '../components/dom';
import { TRACK_CARDS } from '../components/tracks';
import type { ViewFactory } from './types';

export const loadingScreen: ViewFactory = ({ actions }) => {
  const track = el('h1', 'nd-heading nd-loading__track');
  const text = el('p', 'nd-loading__text');
  // Opening a room waits on the network, and a weak connection can keep it waiting: there is
  // always a way back. (A race that is loading needs none; it starts within a moment.)
  const cancel = button('Cancel', 'ghost', () => actions.goHome());
  cancel.classList.add('nd-loading__cancel');
  const status = el('div', 'nd-loading__status', el('span', 'nd-spinner nd-spinner--big'), track, text);
  status.setAttribute('role', 'status');
  const root = el('section', 'nd-screen nd-loading', el('div', 'nd-loading__box', status, cancel));
  let opening = false;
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
      opening = state.net.state === 'connecting';
      setShown(cancel, opening);
    },
    back: () => {
      if (opening) actions.goHome();
    },
  };
};
