/** The menu over a running race. Solo play really pauses; a multiplayer race carries on underneath. */
import { button, el, setShown, setText } from '../components/dom';
import type { ViewFactory } from './types';

export const pauseOverlay: ViewFactory = ({ actions }) => {
  const title = el('h1', 'nd-heading');
  const note = el('p', 'nd-pause__note', 'The race keeps going while this menu is open.');
  const resume = button('Resume', 'primary', () => actions.resume());
  const keepRacing = button('Keep racing', 'primary', () => actions.setOverlay('none'));
  const restart = button('Restart', 'plain', () => actions.restartRace());
  const settings = button('Settings', 'plain', () => actions.setOverlay('settings'));
  const quit = button('Quit', 'ghost', () => actions.quitRace());
  const leave = button('Leave race', 'ghost', () => actions.leaveRoom());

  const root = el(
    'section',
    'nd-overlay nd-pause',
    el(
      'div',
      'nd-panel nd-pause__panel',
      title,
      note,
      el('div', 'nd-pause__buttons', resume, keepRacing, restart, settings, quit, leave),
    ),
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  let solo = true;
  return {
    el: root,
    update(state) {
      solo = state.mode === 'solo';
      setText(title, solo ? 'Paused' : 'Race menu');
      setShown(note, !solo);
      setShown(resume, solo);
      setShown(restart, solo);
      setShown(quit, solo);
      setShown(keepRacing, !solo);
      setShown(leave, !solo);
    },
    primary: () => (solo ? resume : keepRacing),
    // Esc during a race belongs to the input layer (onPause), which the game turns into pause or
    // resume; handling it here too would toggle twice.
  };
};
