/** Settings: sound, controls, picture quality, and the diagnostics readout for bug reports. */
import type { AppState, Settings, TouchScheme } from '@/core/app';
import { field, nameField, segmented, slider, toggle, type Choice } from '../components/controls';
import { art, button, el, setShown } from '../components/dom';
import { ICON } from '../components/icons';
import { STEER_HELP_HINT } from '../components/moments';
import type { ViewFactory } from './types';

const SCHEMES: readonly Choice<TouchScheme>[] = [
  { value: 'pad', label: 'Slide pad' },
  { value: 'buttons', label: 'Buttons' },
  { value: 'tilt', label: 'Tilt' },
];
const ACCEL: readonly Choice<Settings['autoAccel']>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];
const QUALITY: readonly Choice<Settings['quality']>[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

/** What this layer can say about the device when the game offers no fuller readout. */
function ownDiagnostics(state: AppState): string {
  const s = state.settings;
  return [
    'Nebula Dash diagnostics',
    `screen: ${state.screen} (${state.mode ?? 'menu'})`,
    `connection: ${state.net.state}, round trip ${Math.round(state.net.rttMs)} ms${state.net.error ? `, "${state.net.error}"` : ''}`,
    `quality: ${s.quality}, reduced motion: ${s.reducedMotion ? 'on' : 'off'}`,
    `controls: ${s.touchScheme}, auto-accelerate ${s.autoAccel}, steering help ${s.steerAssist ? 'on' : 'off'}, touch device: ${state.isTouch ? 'yes' : 'no'}`,
    `window: ${window.innerWidth}x${window.innerHeight} at ${window.devicePixelRatio}x`,
    `browser: ${navigator.userAgent}`,
  ].join('\n');
}

interface MotionPermission {
  requestPermission?: () => Promise<string>;
}

export const settingsOverlay: ViewFactory = ({ actions, get, toast }) => {
  const set = (patch: Partial<Settings>): void => actions.setSettings(patch);
  const name = nameField((value) => actions.setProfile({ name: value }));
  const music = slider('Music volume', (v) => set({ musicVolume: v }));
  const sfx = slider('Effects volume', (v) => set({ sfxVolume: v }));
  const scheme = segmented('Touch steering', SCHEMES, (value) => {
    if (value !== 'tilt') return set({ touchScheme: value });
    // iOS only hands out motion data after a prompt, and only shows the prompt from a tap.
    const motion = (window as unknown as { DeviceOrientationEvent?: MotionPermission })
      .DeviceOrientationEvent;
    if (!motion?.requestPermission) return set({ touchScheme: 'tilt' });
    motion.requestPermission().then(
      (answer) =>
        answer === 'granted' ? set({ touchScheme: 'tilt' }) : toast('Tilt steering needs motion access.'),
      () => toast('Tilt steering is not available here.'),
    );
  });
  const accel = segmented('Auto-accelerate', ACCEL, (value) => set({ autoAccel: value }));
  // Off unless the player asks for it; the race reads it every tick, so it also works mid-race.
  const help = toggle('Steering help', (on) => set({ steerAssist: on }));
  const quality = segmented('Picture quality', QUALITY, (value) => set({ quality: value }));
  const calm = toggle('Reduced motion', (on) => set({ reducedMotion: on }));

  const close = (): void => actions.setOverlay(get().screen === 'race' ? 'pause' : 'none');
  const done = button('Done', 'primary', close);
  const x = button(art(ICON.close), 'icon', close);
  x.setAttribute('aria-label', 'Close settings');

  // Shown when the clipboard refuses: text the player can select and copy by hand.
  const dump = el('textarea', 'nd-diag__text');
  dump.readOnly = true;
  dump.setAttribute('aria-label', 'Diagnostics');
  const sheet = el('div', 'nd-sheet');
  const closeSheet = (): void => setShown(sheet, false);
  sheet.append(
    el(
      'div',
      'nd-panel nd-sheet__card',
      el('h2', 'nd-heading', 'Diagnostics'),
      dump,
      button('Close', 'primary', closeSheet),
    ),
  );
  sheet.hidden = true;

  const copy = button([art(ICON.copy), el('span', '', 'Copy diagnostics')], 'plain', () => {
    const text = actions.diagnostics ? actions.diagnostics() : ownDiagnostics(get());
    const showByHand = (): void => {
      dump.value = text;
      setShown(sheet, true);
      dump.focus();
      dump.select();
    };
    if (!navigator.clipboard) return showByHand();
    navigator.clipboard.writeText(text).then(() => toast('Diagnostics copied'), showByHand);
  });

  // Only where there are touch controls to choose between: on a laptop the row would do nothing.
  const touchOnly = field('Touch steering', scheme.el);
  const root = el(
    'section',
    'nd-overlay nd-settings',
    el(
      'div',
      'nd-panel nd-settings__panel',
      el('header', 'nd-bar', el('h1', 'nd-heading', 'Settings'), x),
      el(
        'div',
        'nd-settings__grid',
        field('Name', name.el),
        field('Music', music.el),
        field('Effects', sfx.el),
        touchOnly,
        field('Auto-accelerate', accel.el),
        field('Steering help', help.el, STEER_HELP_HINT),
        field('Quality', quality.el, 'Glow and effects. Auto picks for this device.'),
        field('Reduced motion', calm.el, 'Less shake, flash and movement'),
      ),
      el('footer', 'nd-actions', copy, done),
    ),
    sheet,
  );
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');

  return {
    el: root,
    update(state) {
      const s = state.settings;
      name.set(s.name);
      music.set(s.musicVolume);
      sfx.set(s.sfxVolume);
      scheme.set(s.touchScheme);
      accel.set(s.autoAccel);
      help.set(s.steerAssist);
      setShown(touchOnly, state.isTouch);
      root.classList.toggle('nd-settings--keys', !state.isTouch);
      quality.set(s.quality);
      calm.set(s.reducedMotion);
    },
    primary: () => done,
    back: () => (sheet.hidden ? close() : closeSheet()),
  };
};
