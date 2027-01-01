# Nebula Dash

A sci-fi kart racer for the browser: eight hover-karts, three laps, drift boosts, items and chaos. One person starts a race and shares a link; whoever opens it on a phone or a laptop is in, with no account and nothing to install. Up to eight people race together, and computer drivers fill the empty seats.

**Play:** https://mkrisztian27.github.io/racing/

The design is in [docs/superpowers/specs](docs/superpowers/specs/2027-01-01-nebula-dash-design.md), and the build plan with its status log in [docs/superpowers/plans](docs/superpowers/plans/2027-01-01-nebula-dash-plan.md).

## How to play

1. Open the link, type a name and pick a pilot.
2. **Play solo** for a race against seven computer drivers, or **Race with friends**: you get a room and a link. Send the link in any chat, or show its **QR code** to someone in the same room. Whoever opens it is in the room; the host presses **Start race**. Empty seats are driven by the computer.
3. Three laps. Hold **drift** through a corner until the sparks change colour, then let go for a boost. Drive through the glowing boxes for items: the further back you are, the better they get.

| You have | Steer                 | Go / brake                                 | Drift               | Use item           | Look back | Pause         |
| -------- | --------------------- | ------------------------------------------ | ------------------- | ------------------ | --------- | ------------- |
| Keyboard | `←` `→` or `A` `D`    | `↑` / `↓` or `W` / `S`                     | `Shift` or `Space`  | `E` or `Enter`     | `Q`       | `Esc` or `P`  |
| Phone    | Slide your left thumb | Goes by itself; **Brake** button           | **Drift** button    | **Item** button    |           | **II** button |
| Gamepad  | Left stick or D-pad   | `A` or right trigger / `B` or left trigger | `X` or right bumper | `Y` or left bumper |           | `Start`       |

A phone works upright or sideways. Settings has three ways to steer by touch (slide pad, buttons or tilt), auto-accelerate, **Steering help** (keeps a beginner off the walls and the open edges; every player chooses for themselves), picture quality, music and effects volume, and reduced motion.

**What is in it**

- **Three tracks, each harder than the last:** Neon Heights (rain-slick city streets with an underpass, a spiral ramp and a rooftop leap), Halo Station (through an airlock, round the inside of a ring in orbit and out across the hull) and Glowmoss Canyon (an alien jungle with giant stems to dodge, a crystal canyon and a cave behind a waterfall).
- **Nine items:** Turbo Cell, Triple Turbo, Zap Bolt, Seeker, Grav Mine, Bubble Shield, Shock Pulse, Comet Strike and Warp Drive.
- **Eight pilots** in three weight classes, **three speed classes** and **three levels** of computer driver.
- **Nebula Cup:** all three tracks for points, with an **upgrade draft** between races. The last-placed racer picks first from a row of upgrades that stay on their kart for the rest of the cup.
- **A generated cinematic score** that lifts on the final lap. Every model, texture and sound is made by code: the project has no asset files.

**Playing together.** The game is a static page. Players' browsers connect directly to each other (WebRTC), found through the free public PeerJS service; there is no game server and no account. On some networks (strict company or school Wi-Fi, some mobile carriers) a direct connection is not possible, and the join card says so. If your page reloads or your phone sleeps, open the same link again: you get your seat back and, in a running race, your kart (a computer driver keeps it moving meanwhile). If the host leaves, the room carries on under the next player at the same link; a race that was running is called off and starts again from the lobby, and a cup keeps its standings.

## Run it on your own machine

You need Node 22.12 or newer.

```sh
npm install
npm run dev        # dev server with live reload (add `-- --host` to open it from a phone on the same Wi-Fi)
npm run build      # production build, into dist/
npm run preview    # serve the production build
npm run check      # type-check, unit tests and build: what CI runs
npm run format     # format everything with Prettier
```

## Tests

- **Unit tests:** `npm test` (or `npm run test:watch` while working). The simulation, the network sessions and the game shell (menus → race → results, with stand-in graphics and sound) all run in Node.
- **Browser tests** build the site if needed, open it in headless Chromium and drive it through `window.__nd` (below). They need Playwright, which is deliberately not one of the project's dependencies. Install it once on your own machine (and again after `npm ci`, which removes it):

  ```sh
  npm i --no-save playwright && npx playwright install chromium
  ```

  | Command                            | What it checks                                                                                |
  | ---------------------------------- | --------------------------------------------------------------------------------------------- |
  | `npm run e2e`                      | The home screen boots at laptop and phone sizes, draws, and finds all of its files.           |
  | `node e2e/solo-race.cjs [track]`   | A whole one-lap solo race driven by the computer, drawing off: places, times, no errors.      |
  | `node e2e/solo-keyboard.cjs`       | Menus, driving with the keyboard, pause, resume, a hidden page, restart, quit.                |
  | `node e2e/solo-render.cjs [track]` | A race with drawing on at three screen sizes. Look at the pictures it saves in `e2e/out/`.    |
  | `node e2e/solo-errors.cjs`         | An error, a rejected promise and lost graphics each put up the "Something went wrong" card.   |
  | `node e2e/solo-hidden-loop.cjs`    | The game loop keeps its rate from a worker timer while the page is hidden.                    |
  | `node e2e/flow-solo.cjs`           | Five rounds of home → setup → race → results → home by real clicks; nothing piles up.         |
  | `node e2e/flow-cup.cjs`            | A whole Nebula Cup: points, the upgrade draft, upgrades on the karts, the podium.             |
  | `node e2e/flow-robust.cjs`         | Saved settings and damaged saves, no storage, a hidden page, a failing frame, URL switches.   |
  | `node e2e/multiplayer.cjs local`   | Host and guest in one browser: lobby, share link, race, same results on both.                 |
  | `node e2e/multiplayer.cjs peer`    | The same through the public PeerJS service (add `--url=<site>` to test the live site).        |
  | `node e2e/mp-back.cjs`             | A real Back press in the lobby, in a race, on the results, after a reload and after leaving.  |
  | `node e2e/mp-handover.cjs local`   | The host leaves in the lobby, mid-race and on the results: the room carries on (`peer` too).  |
  | `node e2e/mp-rejoin.cjs local`     | Reload mid-race and get the kart back, a late joiner, a frozen device, a removed player.      |
  | `node e2e/mp-eight.cjs local`      | Eight players in one room, a ninth is told it is full, everybody finishes.                    |
  | `node e2e/mp-cup.cjs local`        | Two players through a whole Nebula Cup with the upgrade draft, to the podium.                 |
  | `node e2e/mp-hostaway.cjs`         | A friend taps the link while the host is away in the chat app, and gets in when they return.  |
  | `node e2e/input-first-finger.cjs`  | A phone that passes for a laptop: the first finger brings up touch controls that drive.       |
  | `node e2e/menu-hero.cjs`           | The racer's own place on the home screen at nine sizes, with pictures.                        |
  | `node e2e/render-warmup.cjs`       | Shaders are compiled before the race starts, with and without the browser's own help.         |
  | `node e2e/tour.cjs laptop alien`   | Plays a race by real clicks and saves pictures (`phone`, `portrait`, `quality=high`, `race`). |

  The two `flow-` races run in real time with the computer driving: about five minutes each.

### Test and debug switches

Add these to the page address; none of them is needed to play.

| Switch                     | Effect                                                                        |
| -------------------------- | ----------------------------------------------------------------------------- |
| `?solo=megacity`           | Straight into a solo race on that track (`megacity`, `orbital`, `alien`).     |
| `laps=1` `cpu=3`           | Number of laps (1-9) and of computer drivers (0-7).                           |
| `level=hard` `speed=hyper` | Computer drivers `easy / normal / hard`; speed class `cruise / race / hyper`. |
| `autopilot=1`              | A computer driver drives your kart.                                           |
| `seed=123`                 | Fixes the race's random numbers.                                              |
| `skipintro=1`              | No flyover: the countdown starts at once.                                     |
| `quality=low`              | Forces a graphics tier (`low / medium / high`), whatever the settings say.    |
| `render=0`                 | Runs the game without drawing frames (fast tests on machines without a GPU).  |
| `mute=1`                   | No sound.                                                                     |
| `debug=1`                  | On-screen readout: frame rate, draw calls, triangles, quality, network state. |
| `transport=local` `host=1` | Multiplayer between tabs of one browser; `host=1` opens a room at once.       |
| `r=CODE`                   | What a share link carries: opens the join card for that room.                 |

`window.__nd` is the hook the browser tests use: `phase` (the current screen), `state()` (the app state), `race()` (`null`, or race time, phase, your kart and every kart's entrant, upgrades, lap, progress, rank, speed, item and position), `fps`, `errors`, `diagnostics()` and `actions` (everything a button can do: `actions.openSolo()`, `actions.startRace()`, `actions.pause()` …).

## Publishing

Every push to `main` is checked, built and published to GitHub Pages by [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

One-time setup, in the repository on GitHub: **Settings → Pages → Build and deployment → Source: "GitHub Actions"**.

## Where things are

| Path      | What it holds                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `src/`    | The game. Each folder has a short README saying what belongs there and what it may import.           |
| `public/` | Web app manifest, icons and the share-preview image. `node tools/make-icons.cjs` redraws the images. |
| `tests/`  | Simulation and network tests (unit tests sit next to the code they test).                            |
| `e2e/`    | Browser tests.                                                                                       |
| `tools/`  | Scripts for development.                                                                             |
| `docs/`   | The design.                                                                                          |
