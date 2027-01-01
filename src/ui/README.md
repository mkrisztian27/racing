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
| `toast`                                                                   | a message for 2.6 s, then `actions.dismissToast()`                        |

The how-to card offers itself once: the first time the setup screen or the lobby appears while
`settings.seenHowTo` is false. Closing it sets `seenHowTo`.

## Layout

Three size regimes, all without scrolling (`styles/base.css` explains the tokens):

- default — upright phones, from 320x568;
- short — phones held sideways (height 480 or less, designed for 750x340): side-by-side layouts;
- roomy — 900x600 and up, to 1920x1080.

Everything keeps clear of the safe-area insets. Touch targets are 48 px or more, except the
per-seat buttons in the lobby and a few rows on 320x568, which are drawn smaller with a larger hit
area. Motion is switched off by `settings.reducedMotion` and by the system preference.

Keyboard and gamepad: arrows / d-pad / stick move focus (`components/nav.ts`), Enter / A presses,
Esc / B goes back or closes. Esc on the pause overlay is left to the input layer's `onPause`.

## Looking at it without the game

```
npx vite            # then open /tools/ui-preview/index.html
node e2e/ui-screens.cjs [preset] [size]   # screenshots of every preset at five sizes, with layout checks
node e2e/ui-flow.cjs                      # clicks through the menus on the fake store
```

`tools/ui-preview/presets.ts` lists the presets and every query parameter
(`?screen=lobby&role=host&players=5`, `?preset=draft-mine`, …).
