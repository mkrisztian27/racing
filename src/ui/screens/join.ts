/** The card a friend sees after tapping a shared link. */
import { RELOAD_TO_PLAY, type JoinWait } from '@/core/net';
import { art, button, el, enterFullscreen, setShown, setText } from '../components/dom';
import { ICON } from '../components/icons';
import { profileBlock } from '../components/pilot-picker';
import type { ViewFactory } from './types';

/** What someone reads while the join keeps trying. Each is true of what is known at that moment. */
const WAIT_TEXT: Record<JoinWait, string> = {
  asleep: "The host's page is asleep. Ask them to come back to the game - you will get in by yourself.",
  absent: 'The host is not here right now. Ask them to come back to the game - you will get in by yourself.',
  network:
    'The host is there, but your two networks cannot connect directly. Still trying - the same Wi-Fi or another network may help.',
  service: 'The meeting service does not answer. Still trying - check your connection.',
  offline: 'This device is offline. Still trying…',
};

export function joinWaitText(why: JoinWait | null | undefined): string {
  return why ? WAIT_TEXT[why] : 'Waiting for the host to open the room…';
}

type Stage = 'form' | 'connecting' | 'waiting' | 'failed';

export const joinScreen: ViewFactory = ({ actions, get }) => {
  const code = el('b', 'nd-code');
  const heading = el('h1', 'nd-heading', 'Join the race');
  const profile = profileBlock(actions);

  const join = button([art(ICON.flag), el('span', '', 'Join')], 'primary', () => {
    const roomCode = get().joinCode;
    // The one tap a friend makes before racing: it is also the gesture that may take the whole screen.
    enterFullscreen(get().isTouch);
    if (roomCode) actions.joinRoom(roomCode);
  });
  const statusText = el('p', 'nd-join__status');
  const spinner = el('span', 'nd-spinner');
  const status = el('div', 'nd-join__busy', spinner, statusText);
  status.setAttribute('role', 'status');
  const retry = button('Try again', 'primary', () => {
    const roomCode = get().joinCode;
    if (roomCode) actions.joinRoom(roomCode);
  });
  // A page older than the site cannot fetch the multiplayer code: trying again cannot work.
  const reload = button('Reload', 'primary', () => window.location.reload());
  const solo = button('Race solo', 'plain', () => actions.openSolo());
  const cancel = button('Cancel', 'ghost', () => actions.leaveRoom());
  const home = button([art(ICON.back), el('span', '', 'Home')], 'ghost', () => actions.goHome());

  const form = el('div', 'nd-join__form', profile.el);
  const buttons = el('div', 'nd-join__actions', join, retry, reload, solo, cancel, home);
  const root = el(
    'section',
    'nd-screen nd-join',
    el(
      'div',
      'nd-panel nd-join__card',
      el('header', 'nd-join__head', heading, el('span', 'nd-join__room', 'Room ', code)),
      form,
      status,
      buttons,
    ),
  );

  let stage: Stage = 'form';
  let stale = false;
  return {
    el: root,
    update(state) {
      const net = state.net.state;
      stage =
        net === 'failed'
          ? 'failed'
          : net === 'connecting' || net === 'reconnecting'
            ? 'connecting'
            : net === 'online'
              ? 'waiting'
              : 'form';
      root.dataset.stage = stage;
      setText(code, state.joinCode ?? '');
      profile.update(state);

      setShown(form, stage === 'form');
      setShown(status, stage !== 'form');
      setShown(spinner, stage === 'connecting' || stage === 'waiting');
      setText(
        statusText,
        stage === 'connecting'
          ? state.net.waitingForHost
            ? joinWaitText(state.net.waitingWhy)
            : 'Connecting…'
          : stage === 'waiting'
            ? 'You are in! Waiting for the host…'
            : stage === 'failed'
              ? (state.net.error ?? 'Could not reach that race. It may be full or already over.')
              : '',
      );
      setShown(join, stage === 'form');
      // A dead link must not be a dead end on a phone, where there is no Esc key.
      setShown(home, stage === 'form' || stage === 'failed');
      stale = stage === 'failed' && state.net.error === RELOAD_TO_PLAY;
      setShown(retry, stage === 'failed' && !stale);
      setShown(reload, stale);
      setShown(solo, stage === 'failed');
      setShown(cancel, stage === 'connecting' || stage === 'waiting');
    },
    primary: () => (stage === 'form' ? join : stage === 'failed' ? (stale ? reload : retry) : null),
    back: () => (stage === 'form' || stage === 'failed' ? actions.goHome() : actions.leaveRoom()),
  };
};
