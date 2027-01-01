/** The room before a race: who is here, what will be raced, and the link that brings friends in. */
import { MAX_PLAYERS, type LobbyPlayer } from '@/core/net';
import type { AppState } from '@/core/app';
import { avatar, seatColor, setAvatar } from '../components/avatar';
import { art, button, el, setShown, setStyleVar, setText } from '../components/dom';
import { ICON } from '../components/icons';
import { guestWaitingText, splitLink } from '../components/moments';
import { profileBlock } from '../components/pilot-picker';
import { raceSettingsForm } from '../components/race-settings';
import type { UiContext, ViewFactory } from './types';

const SHARE_LABEL = 'Share link';

function selectText(node: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.addRange(range);
}

interface SeatRow {
  el: HTMLElement;
  patch(player: LobbyPlayer | null, state: AppState): void;
}

function seatRow(seat: number, ctx: UiContext, editProfile: () => void): SeatRow {
  const portrait = avatar('pix', seat);
  const name = el('span', 'nd-seat__name');
  const host = art(ICON.crown, 'nd-seat__host');
  host.setAttribute('aria-hidden', 'false');
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', 'Host');
  const offline = art(ICON.offline, 'nd-seat__offline');
  let playerId = '';
  const kick = button(art(ICON.kick), 'icon', () => ctx.actions.kick(playerId));
  kick.classList.add('nd-seat__btn');
  const edit = button(art(ICON.pencil), 'icon', editProfile);
  edit.classList.add('nd-seat__btn');
  edit.setAttribute('aria-label', 'Change your name and pilot');
  // The host's crown sits on the corner of the face, so the name keeps the width.
  const face = el('span', 'nd-seat__face', portrait, host);
  const row = el('li', 'nd-seat', face, name, offline, edit, kick);
  setStyleVar(row, '--seat', seatColor(seat));
  return {
    el: row,
    patch(player, state) {
      const kind = player ? 'human' : state.room?.settings.fillCpu ? 'cpu' : 'open';
      row.dataset.kind = kind;
      const mine = player !== null && player.id === state.myPlayerId;
      row.classList.toggle('nd-seat--me', mine);
      row.classList.toggle('nd-seat--away', player !== null && !player.connected);
      setShown(face, player !== null);
      if (player) {
        playerId = player.id;
        setAvatar(portrait, player.pilot, seat);
        kick.setAttribute('aria-label', `Remove ${player.name}`);
      }
      setText(name, player ? player.name : kind === 'cpu' ? 'CPU' : 'Open seat');
      setShown(host, player !== null && player.host);
      setShown(offline, player !== null && !player.connected);
      setShown(edit, mine);
      setShown(kick, player !== null && !mine && state.canControl);
    },
  };
}

export const lobbyScreen: ViewFactory = (ctx) => {
  const { actions, toast } = ctx;
  const code = el('b', 'nd-code');
  const status = el('span', 'nd-lobby__net');
  const leave = button([art(ICON.back), el('span', '', 'Leave')], 'ghost', () => actions.leaveRoom());
  const gear = button(art(ICON.gear), 'icon', () => actions.setOverlay('settings'));
  gear.setAttribute('aria-label', 'Settings');

  const shareLabel = el('span', '', SHARE_LABEL);
  let labelTimer = 0;
  const share = button([art(ICON.share), shareLabel], 'hot', () => {
    void actions.share().then((outcome) => {
      if (outcome === 'copied') {
        toast('Link copied — paste it to your friends');
        setText(shareLabel, 'Link copied!');
        window.clearTimeout(labelTimer);
        labelTimer = window.setTimeout(() => setText(shareLabel, SHARE_LABEL), 2200);
      } else if (outcome === 'failed') {
        // No share sheet and no clipboard (or the player closed the sheet): the link is on screen,
        // so mark it ready to be copied by hand.
        selectText(link);
        link.classList.add('nd-lobby__link--pick');
      }
      ctx.shared?.();
    });
  });
  share.classList.add('nd-btn--big');
  // The link itself, always readable: sharing must work even where the browser offers no share
  // sheet and no clipboard. One tap selects all of it.
  // The scheme is part of the text (so it is copied) but takes no room: the rest then fits on one
  // line of the narrowest phone.
  const linkScheme = el('span', 'nd-lobby__link-scheme');
  const linkRest = el('span', '');
  const link = el('p', 'nd-lobby__link', linkScheme, linkRest);
  link.setAttribute('aria-label', 'Link to this race');
  link.addEventListener('click', () => selectText(link));
  const hint = el('p', 'nd-lobby__hint');

  // A small sheet for changing your own name and pilot without leaving the lobby.
  const profile = profileBlock(actions);
  const sheet = el('div', 'nd-sheet');
  const closeSheet = (): void => setShown(sheet, false);
  const done = button('Done', 'primary', closeSheet);
  sheet.append(el('div', 'nd-panel nd-sheet__card', el('h2', 'nd-heading', 'Your racer'), profile.el, done));
  sheet.hidden = true;
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) closeSheet();
  });
  const openSheet = (): void => {
    setShown(sheet, true);
    done.focus({ preventScroll: true });
  };

  const seats: SeatRow[] = [];
  const list = el('ul', 'nd-seats');
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    const row = seatRow(seat, ctx, openSheet);
    seats.push(row);
    list.append(row.el);
  }

  const form = raceSettingsForm(actions, { withFill: true });
  const startLabel = el('span', '');
  const start = button([art(ICON.flag), startLabel], 'primary', () => actions.startRace());
  start.classList.add('nd-btn--big');
  const waitingText = el('span', '');
  const waiting = el('p', 'nd-lobby__waiting', el('span', 'nd-spinner'), waitingText);

  const root = el(
    'section',
    'nd-screen nd-lobby',
    el(
      'div',
      'nd-panel nd-lobby__panel',
      el(
        'header',
        'nd-bar',
        leave,
        el('h1', 'nd-heading nd-lobby__room', el('span', 'nd-lobby__room-label', 'Room'), code),
        status,
        gear,
      ),
      el('div', 'nd-lobby__players', list),
      el('div', 'nd-lobby__settings', form.el),
      el('div', 'nd-lobby__invite', share, link, hint),
      el('div', 'nd-lobby__start', start, waiting),
    ),
    sheet,
  );

  let canStart = false;
  return {
    el: root,
    update(state) {
      const room = state.room;
      if (!room) return;
      setText(code, room.roomCode);
      const net = state.net.state;
      setText(
        status,
        net === 'reconnecting' ? 'Reconnecting…' : state.net.hostSilent ? 'Host is not answering…' : '',
      );
      setShown(status, status.textContent !== '');

      const bySeat = new Map(room.players.map((p) => [p.seat, p]));
      seats.forEach((row, seat) => row.patch(bySeat.get(seat) ?? null, state));
      form.update(state);
      profile.update(state);

      const host = state.canControl;
      const alone = room.players.length <= 1;
      canStart = host;
      setShown(share, state.shareUrl !== null || host);
      const [scheme, rest] = splitLink(state.shareUrl ?? '');
      setText(linkScheme, scheme);
      setText(linkRest, rest);
      setShown(link, state.shareUrl !== null);
      root.classList.toggle('nd-lobby--link', state.shareUrl !== null);
      setShown(start, host);
      setShown(waiting, !host);
      // Someone who arrives mid-race sits in the lobby until it ends: say so, or it looks stuck.
      setText(waitingText, guestWaitingText(room.phase));
      setText(startLabel, room.settings.mode === 'cup' ? 'Start the cup' : 'Start race');
      setText(
        hint,
        !host
          ? ''
          : alone
            ? room.settings.fillCpu
              ? 'Just you so far. Share the link, or race the CPUs.'
              : 'Just you so far. Share the link to bring friends in.'
            : `${room.players.length} racers ready. Anyone with the link can still join.`,
      );
      setShown(hint, hint.textContent !== '');
    },
    primary: () => (!sheet.hidden ? done : canStart ? start : null),
    // Esc only closes the sheet: leaving a room full of friends should take a deliberate tap.
    back: () => closeSheet(),
    dispose: () => window.clearTimeout(labelTimer),
  };
};
