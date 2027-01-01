/** Title screen: who you are, and the two ways to play. */
import { art, button, el, enterFullscreen, setShown, setText } from '../components/dom';
import { ICON } from '../components/icons';
import { profileBlock } from '../components/pilot-picker';
import type { ViewFactory } from './types';

export const homeScreen: ViewFactory = ({ actions, get }) => {
  const title = el('h1', 'nd-title', el('span', 'nd-title__a', 'NEBULA'), el('span', 'nd-title__b', 'DASH'));
  title.setAttribute('aria-label', 'Nebula Dash');
  const tagline = el('p', 'nd-tagline', 'Kart racing among the stars');

  const profile = profileBlock(actions);
  const solo = button([art(ICON.solo), el('span', '', 'Play solo')], 'primary', () => actions.openSolo());
  const friends = button([art(ICON.friends), el('span', '', 'Race with friends')], 'hot', () =>
    actions.createRoom(),
  );
  const joinLabel = el('span', '');
  const join = button([art(ICON.flag), joinLabel], 'hot', () => {
    const code = get().joinCode;
    enterFullscreen(get().isTouch);
    if (code) actions.joinRoom(code);
  });
  const settings = button([art(ICON.gear), el('span', '', 'Settings')], 'ghost', () =>
    actions.setOverlay('settings'),
  );
  const howto = button([art(ICON.help), el('span', '', 'How to play')], 'ghost', () =>
    actions.setOverlay('howto'),
  );

  // The room this layout keeps free for the racer on the deck behind the menus: an empty box the
  // backdrop looks up and fits the racer into (src/render/menu). Nothing is ever drawn in it here.
  const hero = el('div', 'nd-home__hero');
  hero.setAttribute('data-nd-hero-slot', '');
  hero.setAttribute('aria-hidden', 'true');

  const root = el(
    'section',
    'nd-screen nd-home',
    el('header', 'nd-home__head', title, tagline),
    el(
      'div',
      'nd-home__side',
      hero,
      el('div', 'nd-panel nd-home__profile', el('h2', 'nd-label', 'Your racer'), profile.el),
    ),
    el('div', 'nd-home__play', join, solo, friends),
    el('footer', 'nd-home__foot', settings, howto),
  );

  return {
    el: root,
    update(state) {
      profile.update(state);
      // Someone who came by link and backed out can still get into that race from here.
      setShown(join, state.joinCode !== null);
      root.classList.toggle('nd-home--link', state.joinCode !== null);
      setText(joinLabel, state.joinCode ? `Join race ${state.joinCode}` : '');
    },
    primary: () => (get().joinCode ? join : solo),
  };
};
