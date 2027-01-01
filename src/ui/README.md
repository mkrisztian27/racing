# ui

The DOM layer above the canvas: every screen outside the race, the overlays, and the root that
hosts the HUD. Plain DOM and CSS, no framework.

May import from `core` only (and `ui/hud` for the HUD factory). Never from `render`, `audio`,
`input`, `sim`, `net` or `game`; only `game` wires these together.

## How it works

`mountUi(root, store, actions)` (in `index.ts`) builds four layers inside the root — HUD, screen,
overlay, toast — and subscribes to the store. A screen or overlay is a `View` (`screens/types.ts`):
built once when it appears, then `update(state)` patches only what changed. Inputs are never
rebuilt; a focused name field or a slider being dragged is not written to. Lists (lobby seats,
results, draft cards) are kept in step with `components/diff.ts`. Player names always go in with
`textContent`.

| State                                                                     | What shows                                                                |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `screen` home / join / setup / lobby / loading / results / draft / podium | the matching file in `screens/`                                           |
| `screen` race                                                             | only the HUD (`ui/hud`), plus the pause overlay when `overlay` is `pause` |
| `overlay` settings / howto / pause                                        | `screens/settings.ts`, `howto.ts`, `pause.ts` over an inert screen        |
| `toast`                                                                   | a message for 2.6 s or more, then `actions.dismissToast()`                |

A message from the game is flashed once per value of `toast`, at the top of the screen (the buttons
a player is about to press are at the bottom). A longer message stays longer (60 ms a letter, at most
8 s) but never into a race. One that arrives as a room ends under the player
("The host left…") stays for 8 s and is drawn as an alert.

The how-to card offers itself once while `settings.seenHowTo` is false: on the solo setup screen,
in the lobby for a guest, and for a host only after the link has gone out — it must never cover the
Share button of a new room (home → shared link is two taps). Closing it sets `seenHowTo`. These
"when" rules are pure functions in `components/moments.ts` (`tests/ui-moments.test.ts`).

The lobby always shows the room link as text under the Share button. Where the browser has neither
a share sheet nor a clipboard, pressing Share selects that text, ready to be copied by hand.

## Layout

Four size regimes; every window is in exactly one (`styles/base.css` lists the exact queries):

- default: upright phones and tablets;
- compact: the smallest upright phones (narrower than 560, no taller than 620; from 320x480);
- short: wider than tall and not roomy. Phones held sideways (from 480x320, designed for 568x320
  to 750x340), small laptop windows (900x560), landscape tablets. Side-by-side layouts;
- roomy: 900x600 and up, to 1920x1080.

No regime switches on height alone: a narrow window that is also short (a split screen, a small
phone under the browser's bars) stays upright. Nothing scrolls at a supported size; on a smaller
screen a panel (or the home screen) scrolls instead of losing its last button. Sizes that follow
the height use `dvh` (what can be seen) with `vh` before it as the fallback.

Everything keeps clear of the safe-area insets. Text is never under 12 px, in the menus and in the
HUD. Touch targets are 44 px or more, some drawn smaller with a larger hit area (segmented options,
bar buttons on sideways phones). In the lobby the empty seats fold into one line on phones, so up
to five racers have 44 px rows on a 320 px high screen; with six to eight the rows (and their
buttons) are slimmer, which is why removing someone always asks first, by name, with two large
buttons. Motion is switched off by `settings.reducedMotion` and by the system preference.

After a race the next screen takes no key press and no tap for 1.2 s, and not while Enter or Space
from the race is still held (`components/moments.ts`): Enter is Use item and Space is Drift, and
the results appear on the very tick the last human finishes.

On phones the Join and Start taps ask for the whole screen (`enterFullscreen`, never on iPhone or
iPad, never on a laptop), and the first race on an upright phone shows "Turn your phone sideways
for a wider view" once (remembered in localStorage under `nebula-dash.turn-hint`).

Keyboard and gamepad: arrows / d-pad / stick move focus (`components/nav.ts`), Enter / A presses,
Esc / B goes back or closes. An Esc that a view took goes no further (Settings opened from the
pause menu closes to the pause menu); Esc on the pause overlay itself is left to the input layer's
`onPause`.

## Looking at it without the game

```
npx vite            # then open /tools/ui-preview/index.html
node e2e/ui-screens.cjs [preset] [size]   # every preset at eight sizes, the home screen at 24 more, with layout checks
node e2e/ui-flow.cjs                      # clicks through the menus on the fake store
node e2e/ui-fixes.cjs                     # the hold after a race, remove asks first, Cancel, how-to words, draft, Esc, HUD text
```

## Checking it in the real game

These build the site, serve it under `/racing/` and press the real buttons at 390x664 (touch),
750x340 (touch), 900x560 and 1280x720. Screenshots of every step land in `e2e/out/ui-real/<size>/`.

```
node e2e/ui-real-friends.cjs [upright] [sideways] [window] [laptop] [norace]   # host, link, join, lobby, kick, leave, race, results
node e2e/ui-real-solo.cjs    [upright] [sideways] [window] [laptop] [norace]   # how-to, settings, setup, race, results, keyboard only
node e2e/ui-real-page.cjs                                             # index.html, manifest, icons, no-JavaScript note
```

Rooms run between tabs of one browser context (`?transport=local`). Those tabs share one device's
storage, so they share its name, its "seen the how-to" mark and its rejoin token: a host who
removes one tab has banned them all. The scripts open a fresh context where that matters.

`tools/ui-preview/presets.ts` lists the presets and every query parameter
(`?screen=lobby&role=host&players=5`, `?preset=draft-mine`, …).
