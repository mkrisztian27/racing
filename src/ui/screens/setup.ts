/** Solo setup: pick a track (or the cup), a speed and how good the computer drivers are. */
import { art, button, el, enterFullscreen, setText } from '../components/dom';
import { ICON } from '../components/icons';
import { raceSettingsForm } from '../components/race-settings';
import type { ViewFactory } from './types';

export const setupScreen: ViewFactory = ({ actions, get }) => {
  const form = raceSettingsForm(actions, { withFill: false });
  const back = button([art(ICON.back), el('span', '', 'Back')], 'ghost', () => actions.goHome());
  const startLabel = el('span', '');
  const start = button([art(ICON.flag), startLabel], 'primary', () => {
    enterFullscreen(get().isTouch);
    actions.startRace();
  });
  start.classList.add('nd-btn--big');
  const gear = button(art(ICON.gear), 'icon', () => actions.setOverlay('settings'));
  gear.setAttribute('aria-label', 'Settings');

  const root = el(
    'section',
    'nd-screen nd-setup',
    el(
      'div',
      'nd-panel nd-setup__panel',
      el('header', 'nd-bar', back, el('h1', 'nd-heading', 'Solo race'), gear),
      form.el,
      el('footer', 'nd-setup__foot', start),
    ),
  );
  return {
    el: root,
    update(state) {
      form.update(state);
      setText(startLabel, state.room?.settings.mode === 'cup' ? 'Start the cup' : 'Start race');
    },
    primary: () => start,
    back: () => actions.goHome(),
  };
};
