/** The room before a race: who is here, what will be raced, and the link that brings friends in. */
import { MAX_PLAYERS, type CupState, type LobbyPlayer, type LobbyState } from '@/core/net';
import type { AppState } from '@/core/app';
import { avatar, seatColor, setAvatar } from '../components/avatar';
import { art, button, el, enterFullscreen, setShown, setStyleVar, setText } from '../components/dom';
import { ICON } from '../components/icons';
import { splitLink } from '../components/moments';
import { profileBlock } from '../components/pilot-picker';
import { qrSheet } from '../components/qr-sheet';
import { raceSettingsForm } from '../components/race-settings';
import type { UiContext, ViewFactory } from './types';

const SHARE_LABEL = 'Share link';
/** What a host who is alone must know: a phone puts a page to sleep while another app is open. */
const ALONE_TEXT = 'Share the link, then come back here: friends can only get in while this page is open.';

/** A cup that waits in the lobby: its race was interrupted when the host left, and Start runs it again. */
function cupOnHold(room: LobbyState): CupState | null {
  return room.phase === 'lobby' && room.cup && !room.cup.finished && room.settings.mode === 'cup'
    ? room.cup
    : null;
}

const raceOf = (cup: CupState): string =>
  `race ${Math.min(cup.raceIndex + 1, cup.tracks.length)} of ${cup.tracks.length}`;

/**
 * True when the player has, or will be given, a kart in the cup's next race: its racers, and as many
 * newcomers (by seat) as there are free places on the grid, and computer drivers, or racers who
 * left for good, to replace.
 */
function seatInCup(room: LobbyState, cup: CupState, playerId: string | null): boolean {
  if (cup.entrants.some((e) => e.id === playerId)) return true;
  const staying = cup.entrants.filter((e) => e.human && room.players.some((p) => p.id === e.id)).length;
  const waiting = room.players
    .filter((p) => p.connected && !cup.entrants.some((e) => e.id === p.id))
    .sort((a, b) => a.seat - b.seat);
  const place = waiting.findIndex((p) => p.id === playerId);
  return place >= 0 && staying + place < MAX_PLAYERS;
}

/**
 * The line under the lobby's spinner (guests) or under its link (host). Someone who arrives while a
 * race or a cup is on waits in the lobby: what they read must be true in every phase, or the lobby
 * looks stuck. '' when there is nothing to say.
 */
export function lobbyStatusText(room: LobbyState, myPlayerId: string | null, host: boolean): string {
  const { phase, cup } = room;
  if (phase === 'lobby') {
    const held = cupOnHold(room);
    if (held)
      return host
        ? `Cup: ${raceOf(held)} - Start runs it again.`
        : `Cup: ${raceOf(held)} - waiting for the host to run it again…`;
    return host ? '' : 'Waiting for the host to start…';
  }
  const NEXT = ' You are in the next one!';
  if (!cup) return (phase === 'results' ? 'The race just finished.' : 'A race is on.') + NEXT;
  const last = cup.raceIndex >= cup.tracks.length - 1;
  if (cup.finished || phase === 'podium' || (phase === 'results' && last))
    return `The cup just finished.${NEXT}`;
  if (last && phase !== 'draft') return `The last cup race is on.${NEXT}`;
  const what =
    phase === 'draft'
      ? 'The racers are picking upgrades.'
      : `Cup ${raceOf(cup)} ${phase === 'results' ? 'just finished' : 'is on'}.`;
  return `${what} ${seatInCup(room, cup, myPlayerId) ? 'You are in the next race!' : 'The cup is full: you race when it ends.'}`;
}

/** What the Start button says. */
export function startLabel(room: LobbyState): string {
  const held = cupOnHold(room);
  if (held) return `Start ${raceOf(held)}`;
  return room.settings.mode === 'cup' ? 'Start the cup' : 'Start race';
}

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

function seatRow(
  seat: number,
  editProfile: () => void,
  askRemove: (playerId: string, name: string) => void,
): SeatRow {
  const portrait = avatar('pix', seat);
  const name = el('span', 'nd-seat__name');
  const host = art(ICON.crown, 'nd-seat__host');
  host.setAttribute('aria-hidden', 'false');
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', 'Host');
  const offline = art(ICON.offline, 'nd-seat__offline');
  let playerId = '';
  let playerName = '';
  // Removing someone is for good (they cannot come back to this room), so this only asks.
  const kick = button(art(ICON.kick), 'icon', () => askRemove(playerId, playerName));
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
        playerName = player.name;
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
  // For friends in the same room: no chat app, no typing, just the camera.
  const qr = qrSheet(() => holdPanel());
  const qrOpen = button([art(ICON.qr), el('span', 'nd-lobby__qr-label', 'QR code')], 'ghost', qr.open);
  qrOpen.classList.add('nd-lobby__qr');
  qrOpen.setAttribute('aria-label', 'Show the link as a QR code');

  const shareLabel = el('span', '', SHARE_LABEL);
  let labelTimer = 0;
  const share = button([art(ICON.share), shareLabel], 'hot', () => {
    void actions.share().then((outcome) => {
      if (outcome === 'copied') {
        toast('Link copied — send it, then come back here');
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
  const closeSheet = (): void => {
    setShown(sheet, false);
    holdPanel();
  };
  const done = button('Done', 'primary', closeSheet);
  sheet.append(el('div', 'nd-panel nd-sheet__card', el('h2', 'nd-heading', 'Your racer'), profile.el, done));
  sheet.hidden = true;
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) closeSheet();
  });
  const openSheet = (): void => {
    setShown(sheet, true);
    holdPanel();
    done.focus({ preventScroll: true });
  };

  // Removing a friend cannot be undone in this room, and the button is small: ask first, by name,
  // with two large buttons. Cancel is the one under the thumb (and under Enter).
  let removeId = '';
  const removeSheet = el('div', 'nd-sheet nd-remove');
  const removeTitle = el('h2', 'nd-heading');
  const closeRemove = (): void => {
    removeId = '';
    setShown(removeSheet, false);
    holdPanel();
  };
  const keep = button('Cancel', 'primary', closeRemove);
  const remove = button('Remove', 'hot', () => {
    const id = removeId;
    closeRemove();
    if (id) actions.kick(id);
  });
  remove.classList.add('nd-remove__yes');
  removeSheet.append(
    el(
      'div',
      'nd-panel nd-sheet__card',
      removeTitle,
      el('p', 'nd-remove__note', 'They will not be able to come back to this room.'),
      el('div', 'nd-remove__buttons', remove, keep),
    ),
  );
  removeSheet.hidden = true;
  removeSheet.setAttribute('role', 'alertdialog');
  removeSheet.addEventListener('click', (event) => {
    if (event.target === removeSheet) closeRemove();
  });
  const askRemove = (playerId: string, name: string): void => {
    if (!playerId) return;
    removeId = playerId;
    setText(removeTitle, `Remove ${name}?`);
    setShown(removeSheet, true);
    holdPanel();
    keep.focus({ preventScroll: true });
  };

  const seats: SeatRow[] = [];
  const list = el('ul', 'nd-seats');
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    const row = seatRow(seat, openSheet, askRemove);
    seats.push(row);
    list.append(row.el);
  }
  // Where the list is tight (phones) the empty seats fold into one line, and the racers who are
  // here get rows tall enough to tap. Large screens show all eight seats (see lobby.css).
  const restText = el('span', 'nd-seat__name');
  const restRow = el('li', 'nd-seat nd-seat--rest', restText);
  list.append(restRow);

  const form = raceSettingsForm(actions, { withFill: true });
  const startText = el('span', '');
  const start = button([art(ICON.flag), startText], 'primary', () => {
    enterFullscreen(ctx.get().isTouch);
    actions.startRace();
  });
  start.classList.add('nd-btn--big');
  const waitingText = el('span', '');
  const waiting = el('p', 'nd-lobby__waiting', el('span', 'nd-spinner'), waitingText);

  const panel = el(
    'div',
    'nd-panel nd-lobby__panel',
    el(
      'header',
      'nd-bar',
      leave,
      el('h1', 'nd-heading nd-lobby__room', el('span', 'nd-lobby__room-label', 'Room'), code),
      status,
      qrOpen,
      gear,
    ),
    el('div', 'nd-lobby__players', list),
    el('div', 'nd-lobby__settings', form.el),
    el('div', 'nd-lobby__invite', share, link, hint),
    el('div', 'nd-lobby__start', start, waiting),
  );
  const root = el('section', 'nd-screen nd-lobby', panel, sheet, removeSheet, qr.el);
  /** Under an open sheet nothing of the panel takes the focus or a key. */
  function holdPanel(): void {
    panel.inert = !(sheet.hidden && removeSheet.hidden && qr.el.hidden);
  }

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
      // (the same place in the bar: while the line to the host is down nobody can come in anyway)
      qr.setLink(state.shareUrl);
      setShown(qrOpen, qr.ready() && status.textContent === '');

      const bySeat = new Map(room.players.map((p) => [p.seat, p]));
      seats.forEach((row, seat) => row.patch(bySeat.get(seat) ?? null, state));
      const empty = MAX_PLAYERS - bySeat.size;
      setText(
        restText,
        room.settings.fillCpu
          ? `+ ${empty} CPU ${empty === 1 ? 'racer' : 'racers'}`
          : `${empty} open ${empty === 1 ? 'seat' : 'seats'}`,
      );
      restRow.dataset.kind = room.settings.fillCpu ? 'cpu' : 'open';
      restRow.classList.toggle('nd-seat--none', empty === 0);
      const rows = bySeat.size + (empty > 0 ? 1 : 0);
      setStyleVar(list, '--rows', String(rows));
      list.classList.toggle('nd-seats--crowd', rows > 6);
      // The friend being asked about has left by themselves: nothing to confirm any more.
      if (removeId && !room.players.some((p) => p.id === removeId)) closeRemove();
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
      const note = lobbyStatusText(room, state.myPlayerId, host);
      setText(waitingText, host ? '' : note);
      setText(startText, startLabel(room));
      setText(
        hint,
        !host
          ? ''
          : note !== ''
            ? note
            : alone
              ? ALONE_TEXT
              : `${room.players.length} racers ready. Anyone with the link can still join.`,
      );
      setShown(hint, hint.textContent !== '');
      // The one hint that must be read on every screen size: a page that is put away lets nobody in.
      hint.classList.toggle('nd-lobby__hint--alone', hint.textContent === ALONE_TEXT);
    },
    primary: () =>
      !removeSheet.hidden ? keep : !sheet.hidden ? done : !qr.el.hidden ? qr.done : canStart ? start : null,
    // Esc only closes the sheets: leaving a room full of friends should take a deliberate tap.
    back: () => {
      if (!removeSheet.hidden) closeRemove();
      else if (!qr.el.hidden) qr.close();
      else closeSheet();
    },
    dispose: () => window.clearTimeout(labelTimer),
  };
};
