# Nebula Dash

A sci-fi kart racer for the browser: eight hover-karts, three laps, drift boosts, items and chaos. One person starts a race and shares a link; whoever opens it on a phone or a laptop is in, with no account and nothing to install. Up to eight people race together, and computer drivers fill the empty seats.

**Play:** https://mkrisztian27.github.io/racing/

> **Work in progress.** The game is being built. For now the link shows a placeholder: a spinning neon knot. The full design is in [docs/superpowers/specs](docs/superpowers/specs/2027-01-01-nebula-dash-design.md).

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

- **Unit tests:** `npm test` (or `npm run test:watch` while working).
- **Browser test:** `npm run e2e` builds the site if needed, opens it in headless Chromium at laptop and phone sizes, and saves screenshots to `e2e/out/`. It needs Playwright, which is deliberately not one of the project's dependencies. Install it once on your own machine (and again after `npm ci`, which removes it):

  ```sh
  npm i --no-save playwright && npx playwright install chromium
  ```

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
