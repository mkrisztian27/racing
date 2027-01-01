# game

The app itself: the screen flow, the race lifecycle for solo, host and guest, the main loop, and what the device remembers.

The only folder that wires the others together, so it may import from all of them. Nothing but the entry point, `main.ts`, imports from `game`.

| File                      | What it holds                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `app.ts`                  | `createApp(deps)`: the store, the actions and the per-frame update. No DOM: it runs in Node tests.             |
| `shell.ts`                | The state those parts share, and the helpers that keep renderer, audio and input in line with it.              |
| `sessions.ts`             | Opening solo / host / guest sessions and handling what they report (room, race start, race end, closed).       |
| `joining.ts`              | A join that Cancel can call off: its connections say goodbye and no new ones are made.                         |
| `actions.ts`              | `AppActions`: everything the UI can ask for.                                                                   |
| `race.ts`                 | One race on this device: stepping the world on the host's clock, camera, HUD, events.                          |
| `stepper.ts`              | How many simulation ticks a frame runs, and when a frame is not worth drawing.                                 |
| `hud.ts`, `messages.ts`   | The per-frame HUD data and the message feed lines, built from the world and its events.                        |
| `flow.ts`                 | Small pure rules: which screen a room phase means, error wording, room codes, share links.                     |
| `settings.ts`, `store.ts` | Settings and best times (per speed class) in one versioned localStorage key; the app store.                    |
| `diagnostics.ts`          | The `?debug=1` readout and the copyable diagnostics block.                                                     |
| `browser/`                | The page-specific parts: animation-frame and worker-timer loop, wake lock, share, clipboard, the problem card. |
| `testing/rig.ts`          | Stand-in renderer, audio and input for the tests in `tests/game-app*.test.ts`.                                 |
| `room.ts`, `tuning.ts`    | The room's rules (lobby, cup, draft) and their numbers.                                                        |

Two rules of the solo game that are easy to break:

- **A solo race waits for its player.** The race clock is the session's clock, but nobody else shares it, so time the game did not see (the page was hidden while the race loaded, the device slept) is not caught up: `RaceRunner.waitOutGap` moves GO later instead. Multiplayer does the opposite and catches up.
- **Restart keeps the cup.** A solo room cannot rewind a race, so Restart opens a fresh room; in a cup that room is resumed from `rerunState(room)`, with the standings, upgrades and grid the race began with. A cup race that has been scored cannot be restarted.
