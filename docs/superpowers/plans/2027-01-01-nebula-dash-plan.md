# Nebula Dash Implementation Plan

> **For agentic workers:** this plan is executed by parallel agents, one task each, in separate git
> worktrees, merged by an orchestrator. Read your task, the contracts it names, and the spec
> sections it names. Do not edit files outside your task's **Files** list.

**Goal:** A sci-fi kart racer that runs in the browser on phones and laptops: up to 8 karts, 2–8
people join by tapping a shared link, computer drivers fill the rest, three tracks of rising
difficulty, an upgrade draft between cup races, and an epic generated soundtrack.

**Architecture:** A pure fixed-step simulation (`src/sim`) runs identically in Node tests and in the
browser. Each device simulates its own kart; the host also simulates the computer drivers; other
karts are moved by network snapshots (`src/net`, star topology over WebRTC via PeerJS). Rendering
(Three.js), audio (Web Audio), input and UI (DOM) depend only on the shared contracts in
`src/core`, and `src/game` wires everything together.

**Tech Stack:** TypeScript (strict), Vite, Three.js, PeerJS, Vitest, Playwright (preinstalled),
GitHub Actions → GitHub Pages.

**Spec:** `docs/superpowers/specs/2027-01-01-nebula-dash-design.md` (§18 "Amendments" overrides
earlier sections). Research: `docs/research/*.md`.

## Global Constraints

- Static site only: no server, no accounts, no secrets in the repo or the client.
- Everything is original: no names, characters, art, music or track layouts from existing games.
- `src/core` holds the contracts. Changing an exported name or shape there needs the orchestrator.
- Dependency direction: `core` ← `sim` ← `net` ← `game`; `render`, `audio`, `input`, `ui` import
  only `core` (and `three` for render); they never import each other or `sim`/`net`/`game`.
- **Local-frame rule:** gameplay and camera code never assume world +Y is up; use the track frame
  (`t` forward, `n` up, `r = t × n` right; `d` positive to the right; `h` above the surface).
- The simulation is deterministic and pure: no `Math.random`, `Date`, DOM or timers inside
  `src/sim`; randomness comes from `world.rng`.
- 60 Hz fixed step; rendering interpolates between ticks.
- Phone budget (Low quality): ≤ 100 draw calls, ≤ 120k triangles, no shadow maps, DPR ≤ 2.
- Names are shown with `textContent` only. Network input is validated before use.
- Keyboard: `Ctrl` is never bound. Gestures that need user activation run from `click`/`pointerup`.
- Checks before every commit: `npm run typecheck` and `npm test` pass.
- Browser tests: plain `chromium.launch()` from the preinstalled Playwright (`require('playwright')`
  in `.cjs` files), `deviceScaleFactor: 1`, never assert frame rate, `?render=0` unless looking at
  pictures. Do not add Playwright to `package.json`.

## Review Focus

1. A phone that locks or switches apps mid-race or in the lobby: the player must be able to come
   back with the same link and get their kart back; others must not freeze.
2. A kart that leaves the track in any way (falls, is thrown, clips a junction): it must always be
   rescued to a safe place facing forward within a few seconds — never stuck, never NaN.
3. Two players who see slightly different worlds: hits, pickups, laps and the finish order must
   come out the same on every screen.
4. Touch input on small and notched screens, upright and sideways: controls reachable, no page
   scroll/zoom, no accidental browser gestures on the buttons.
5. A host who leaves or loses connection: guests get a clear message within seconds, never a
   silent frozen race.

---

## File ownership

| Area | Files | Task |
|---|---|---|
| Contracts | `src/core/**`, `src/sim/track/build.ts`, `src/sim/world.ts`, stubs | T0 (done by the orchestrator) |
| Kart physics + race | `src/sim/kart.ts`, `src/sim/race.ts`, `src/sim/tuning.ts`, `tests/sim-kart*.test.ts` | S2 |
| Computer drivers | `src/sim/ai.ts`, `src/sim/ai/**`, `src/sim/tuning-ai.ts`, `tests/sim-ai*.test.ts` | S3 |
| Items + hazards | `src/sim/items.ts`, `src/sim/items/**`, `src/sim/hazards.ts`, `src/sim/tuning-items.ts`, `tests/sim-items*.test.ts` | S4 |
| Track tools | `src/sim/track/validate.ts`, `tools/track-preview/**`, `tests/track-validate.test.ts` | S1 |
| Tracks | `src/tracks/megacity.ts`, `orbital.ts`, `alien.ts`, `tests/tracks.test.ts` | T1, T2, T3 |
| Render core | `src/render/index.ts`, `src/render/core/**`, `src/render/track/**`, `src/render/camera.ts` | R1 |
| Karts + pilots | `src/render/karts/**` | R2 |
| Effects | `src/render/fx/**` | R3 |
| Scenery | `src/render/scenery/{megacity,orbital,alien}/**` | R4, R5, R6 |
| Transport | `src/net/transport/**`, `tests/net-transport*.test.ts` | N1 |
| Sessions | `src/net/index.ts`, `src/net/session/**`, `src/net/protocol.ts`, `src/net/tuning.ts`, `tests/net-session*.test.ts` | N2 |
| Room rules | `src/game/room.ts`, `src/game/tuning.ts`, `tests/room.test.ts` | N3 |
| UI screens | `src/ui/index.ts`, `src/ui/screens/**`, `src/ui/styles/**` | U1 |
| HUD + touch + input | `src/ui/hud/**`, `src/input/**` | U2 |
| Audio | `src/audio/**` | A1 |
| Game glue | `src/main.ts`, `src/game/**` (except room.ts, tuning.ts), `index.html`, `e2e/**` | G1 |

## Waves

### Wave 0 — foundation (orchestrator)

- [x] Design spec, research probes, builder check.
- [x] Scaffold: Vite + TypeScript + Three.js + Vitest, deploy workflow, browser-test harness.
- [x] Contracts in `src/core`, track builder, World skeleton with placeholder modules, stub
      entry points for render/audio/input/ui/net so everything compiles, 25 contract tests.
- [x] First push; site confirmed live at `https://mkrisztian27.github.io/racing/` (01:13 UTC).

### Wave 1 — every stream in parallel against the contracts

Each task ends with its own tests green and one commit on its worktree branch.

- [x] **S2 Kart physics + race** — real `stepKart`/`collideKarts` per spec §8.3 + §18.3; tests:
      lap a bot on each placeholder track without wall-riding, drift charges and boosts, walls
      scrub by angle, open edge → fall → rescue, no NaN after 10 simulated minutes of random input.
- [x] **S1 Track tools + T1 Neon Heights** — validator (min radius, width, self-intersection
      clearance, junction sanity, feature placement) and the first real layout.
- [x] **R1 Render core** — track mesh from ribbons (road, edges, walls, glow strips), sky, lights,
      chase camera obeying the local-frame rule, quality tiers, dynamic resolution.
- [x] **R2 Karts + pilots** — eight original low-poly pilots and karts, seat colours, animation
      hooks (lean, drift sparks anchors, boost flame anchors).
- [x] **N1 Transport** — PeerJS transport + in-memory and same-browser loopbacks behind `Transport`.
- [x] **N2 Sessions** — solo/host/guest `NetSession`, wire protocol, clock sync, snapshot
      extrapolation, heartbeat, rejoin tokens.
- [x] **N3 Room rules** — `RoomAuthority`: lobby, seats, settings, cup points, upgrade draft.
- [x] **U1 UI screens** — home, join, setup, lobby, loading, results, draft, podium, settings,
      how-to; share link; neon cartoon styling.
- [x] **U2 HUD + touch + input** — race HUD, minimap, touch controls (three schemes), keyboard,
      gamepad, tilt.
- [x] **A1 Audio** — generated cinematic score per track with final-lap lift, engine and effects.
- [x] **G1 Game glue** — app store + actions, main loop (rAF + worker fallback), race lifecycle,
      HUD frames, settings persistence, test hooks, e2e smoke of a solo race.

### Wave 2 — the rest of the game

- [x] **S3 Computer drivers** — racing line + speed profile, drifting, items, mistakes, rubber band.
- [x] **S4 Items + hazards** — nine items, entities, hits, item boxes, boost pads, pillars,
      sweepers, gates, geysers, replicated events.
- [x] **T2 Halo Station, T3 Glowmoss Canyon** — the medium and hard layouts.
- [x] **R3 Effects; R4–R6 scenery** per theme.
- [x] **Integration** — all modules behind the real game loop; solo race on each track.

### Wave 3 — multiplayer proof, polish, hardening

- [x] Two-browser races over the loopback and PeerJS transports, against the live site too.
- [x] Phone viewports upright and sideways; touch controls; screenshots reviewed.
- [x] Balance: 8-driver races per track and level (72 races, every kart finishes); difficulty ramp check.
- [x] Play-tests in the real game, each fixing what it found: tracks and jumps, track rendering,
      HUD and controls, menus and lobby, sound, computer drivers, game flow and cup.
- [x] Art passes judged from pictures by an independent art director: scenery per world, karts
      and pilots, items and effects.
- [x] Shader libraries: screen-effects chain, painted skies, road and wall surfaces.
- [x] Shaders switched on in the game (screen effects, painted skies, quality tiers); scenery
      effects per world; a race loads in steps so the page never stands still.
- [x] Whole-picture art pass: the race picture, the home backdrop, the track surfaces.
- [x] Host handover; rejoin, late join, eight players; adversarial review of the network, game,
      menu and input code through five lenses, every finding checked.
- [x] The confirmed findings still open after that; steering help; an audit for real phones,
      Safari and Firefox (from the code and from Chromium: no real device was at hand).
- [x] Driving hardening: soft-lock spots, fair computer drivers on every track, beginner play-test.
- [x] Final verification against spec §15 and a written status for Krisztian. Still open from §15:
      two real devices on two different networks have not raced each other yet.

## Status log

- 01:10 UTC — Wave 0 contracts compile and pass 25 tests; research and design amendments filed.
- 01:13 UTC — First push deployed by GitHub Actions; the live link serves the placeholder page.
- 01:20 UTC — Wave 1 launched: 13 streams in worktrees (`wt/s1`…`wt/g1`), tracks queued behind the track tools.
- 01:25 UTC — Computer drivers (S3) and effects (R3) started early alongside Wave 1.
- 01:35–01:57 UTC — Wave 1 merged stream by stream: hazards, room rules, driving model, items,
  transports, sessions, karts, renderer, effects, HUD and input, game shell, menus, the three
  track layouts, soundtrack.
- 02:08 UTC — Computer drivers merged. Solo races run in the browser on all three tracks.
- 02:32–02:52 UTC — Review fixes merged (sessions on the real driving physics, items and hazards,
  driving and race rules). A two-player race by link passes on the live site
  (`node e2e/multiplayer.cjs peer --url=…`).
- 02:56–03:14 UTC — Final scenery for the three worlds, then the play-tests in the real game, each
  fixing what it found: tracks and jumps, track rendering, HUD and controls, menus and lobby,
  sound, computer drivers, game flow and cup. 1008 unit tests.
- 03:24 UTC — Shader libraries merged (screen effects, road surfaces, painted skies), not yet
  switched on.
- 03:38–03:51 UTC — Item and effect models, then karts and pilots, rebuilt after an art
  director's critique. 1103 unit tests. Running: shader switch-on, scenery effects, host handover
  with a five-lens review, driving hardening.
- 05:07 UTC — Shaders switched on: screen effects, painted skies, quality tiers (Auto starts on
  Medium and steps down on stutter). A race now loads in steps instead of freezing the page.
- 05:34–06:06 UTC — Scenery effects merged for Neon Heights, Halo Station and Glowmoss Canyon,
  each looked at in pictures of the real game before publishing.
- 06:16 UTC — Menu and phone-layout fixes (every screen fits from 320×568 to 1920×1080).
- 06:38 UTC — Host handover, rejoin mid-race, slow and frozen devices, eight players. 1216 unit tests.
- 06:52 UTC — Driving hardening and per-track computer drivers merged. 1283 unit tests. The
  two-player race by link passes on the live site again (06:59 UTC).
- 07:05 UTC — Running: race picture, home backdrop, track surfaces, steering help, the remaining
  confirmed review findings, an audit for real phones, Safari and Firefox.
- 07:13–10:47 UTC — Stood still: the working account had reached its usage limit. Nothing was lost.
- 11:00 UTC — Merged: home backdrop, race picture, track surfaces, steering help, race rules
  (latecomers in a cup, people on the front rows, the closing clock, solo always full), error
  cards, the Back button, shaders safe for Apple's GPUs, a goodbye when a page closes. Running:
  the last round for real phones and for joining, and an independent check of the fixes.
- 11:11–11:24 UTC — Merged: touch controls and menus on phones that pass for laptops; sound on
  phones (a short start, back after a call, louder boosts); a sharp picture at 30 frames a second;
  a friend's page waits two minutes for a host who is away in the chat app, and every failed join
  says why; results for late loaders; steering help that lets a kart turn round; the racer's own
  place on the home screen.
- 11:48 UTC — Published with the room's link as a QR code. The two-player race by link passes on
  the live site, and the code on the live lobby reads back exactly the room's link.
- 11:50 UTC — Last test round on the merged game: five independent testers (an evening with four
  devices over the public connection service, every screen and track by eye, two reviews of the
  merged code, balance and fun). Nothing that stops or spoils a game night; what they found was
  fixed: one room stays one room when a friend's network drops, the same link after a reload of a
  lone host's page, the moment the host leaves, long messages, the draft cards on narrow phones.
- 12:03 UTC — The final version passes all 1,500 unit tests and the browser checks of two to eight
  players, rejoining, the host leaving, Back, sharing, menus and error cards. All three tracks stay
  within their drawing limits at every quality level.
- 12:11 UTC — The final version is live. On the live site two browsers join by link and finish a race
  together. Never tried: a real phone, Safari, Firefox, and the sound by ear. There is no relay
  server, so two players whose networks allow no direct connection cannot race together (see
  `iceServers` in `src/config.ts`).
