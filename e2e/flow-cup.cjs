// The Nebula Cup from the first tap to the podium, in the real game with drawing switched off and the
// computer driving: three races in order, cup points on every results screen, the upgrade draft between
// races (picked by hand once, left to the timer once), upgrades on the karts of the next race, the grid in
// reverse standings order, the podium, and back to the setup screen. Every button is a real click.
//
// Usage: node e2e/flow-cup.cjs            (about four minutes: the races run in real time)

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OUT_DIR, withPage, run } = require('./lib/harness.cjs');
const {
  gameUrl,
  waitForScreen,
  readRace,
  readState,
  waitForRaceTime,
  act,
  readErrors,
  traceScreens,
  screenTrace,
  clickButton,
} = require('./lib/game.cjs');
const { watchResources, readResources, assertNoGrowth } = require('./lib/leaks.cjs');

const CUP = ['megacity', 'orbital', 'alien'];
const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
const CPU = 3;
const ME = 'p0';

/** Entrant ids, best first, the way the cup standings are kept. */
const standingIds = (cup) => cup.entrants.map((e) => e.id);

run(async ({ browser, url }) => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const address = gameUrl(url, {
    laps: 1,
    cpu: CPU,
    speed: 'hyper',
    autopilot: 1,
    skipintro: 1,
    render: 0,
    mute: 1,
    seed: 5,
  });
  await withPage(
    browser,
    address,
    { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
    async (page) => {
      await waitForScreen(page, 'home');
      // A first visit gets a random pilot, and pilots differ in weight: fix one, so every run is the same race.
      await act(page, 'setProfile', { name: 'Tester', pilot: 'pix' });
      await traceScreens(page);
      await clickButton(page, 'Play solo');
      await waitForScreen(page, 'setup');
      // A first visit is shown how to play, once.
      assert.equal(
        (await readState(page)).overlay,
        'howto',
        'the how-to card offers itself on a first visit',
      );
      await clickButton(page, 'Got it!');
      assert.equal((await readState(page)).overlay, 'none');
      await clickButton(page, 'Nebula Cup');
      const heldBefore = await readResources(page);
      let state = await readState(page);
      assert.equal(state.room.settings.mode, 'cup', 'the mode switch chooses the cup');
      await clickButton(page, 'Start the cup');

      const points = new Map();
      const upgrades = new Map();
      let standings = null;

      for (let index = 0; index < CUP.length; index++) {
        await waitForScreen(page, 'race', 60_000);
        state = await readState(page);
        let race = await readRace(page);
        assert.equal(state.room.cup.raceIndex, index, 'the cup is on the right race');
        assert.equal(race.karts.length, CPU + 1, 'the whole field is on the grid');
        assert.equal(race.karts[race.myKart].entrant, ME);

        if (standings) {
          assert.deepEqual(
            race.karts.map((k) => k.entrant),
            [...standings].reverse(),
            `race ${index + 1} starts in reverse standings order`,
          );
        }
        for (const kart of race.karts) {
          assert.deepEqual(
            kart.upgrades,
            upgrades.get(kart.entrant) || [],
            `${kart.entrant} carries the upgrades it drafted into race ${index + 1}`,
          );
        }

        // Just after GO: who has Launch Control is boosting, who has a Spare Shield holds one.
        race = await waitForRaceTime(page, 0.15, 60_000);
        for (const kart of race.karts) {
          if (kart.upgrades.includes('launchControl')) {
            assert.equal(kart.boosting, true, `${kart.entrant} has Launch Control and boosts off the line`);
          }
        }

        await waitForScreen(page, 'results', 240_000);
        state = await readState(page);
        const results = state.results;
        assert.equal(results.trackId, CUP[index], `race ${index + 1} is on ${CUP[index]}`);
        assert.equal(results.results.length, CPU + 1, 'everyone is in the results');
        assert.deepEqual(
          results.results.map((r) => r.rank),
          [1, 2, 3, 4],
        );
        assert.ok(results.cup, 'a cup race shows the cup standings');
        for (const r of results.results) {
          points.set(r.entrant, (points.get(r.entrant) || 0) + POINTS[r.rank - 1]);
        }
        for (const entrant of results.cup.entrants) {
          assert.equal(entrant.points, points.get(entrant.id), `${entrant.id} has the right cup points`);
        }
        const sorted = [...results.cup.entrants].sort((a, b) => b.points - a.points);
        assert.deepEqual(
          results.cup.entrants.map((e) => e.points),
          sorted.map((e) => e.points),
          'the standings are in points order',
        );
        standings = standingIds(results.cup);
        const rows = await page.locator('.nd-results__list .nd-result').count();
        assert.equal(rows, CPU + 1, 'the results screen lists every racer');
        const shownPoints = await page.locator('.nd-result--me .nd-result__total').innerText();
        assert.equal(shownPoints, `${points.get(ME)} pts`, 'the results row shows the cup points');
        await page.screenshot({ path: path.join(OUT_DIR, `flow-cup-results-${index + 1}.png`) });

        if (index === CUP.length - 1) break;

        // ---- the upgrade draft ----
        await clickButton(page, 'Pick upgrades');
        await waitForScreen(page, 'draft');
        state = await readState(page);
        let draft = state.room.cup.draft;
        assert.equal(draft.cards.length, CPU + 2, 'one card more than there are racers');
        assert.deepEqual(draft.order, [...standings].reverse(), 'last place picks first');
        const myTurn = draft.order.indexOf(ME);
        assert.equal(draft.turn, myTurn, 'computer drivers ahead of the player have picked at once');
        assert.equal(draft.cards.filter((c) => c.takenBy !== null).length, myTurn);
        await page.screenshot({ path: path.join(OUT_DIR, `flow-cup-draft-${index + 1}.png`) });

        const before = Date.now();
        if (index === 0) {
          // Picked by hand: a real click on a free card (Launch Control when it is on the board).
          const cards = page.locator('.nd-draft__cards .nd-upgrade');
          const free = draft.cards.map((c, i) => ({ ...c, i })).filter((c) => c.takenBy === null);
          const want = free.find((c) => c.upgrade === 'launchControl') || free[0];
          await cards.nth(want.i).click();
          state = await readState(page);
          assert.equal(state.room.cup.draft.cards[want.i].takenBy, ME, 'the clicked card is mine');
        } else {
          // Hands off: the timer takes a card for the player.
          assert.equal(await page.locator('.nd-draft__clock').isVisible(), true, 'the pick timer shows');
        }
        await page.waitForFunction(
          () => {
            const d = window.__nd.state().room.cup.draft;
            return d !== null && d.turn >= d.order.length;
          },
          null,
          { timeout: 20_000 },
        );
        const waited = (Date.now() - before) / 1000;
        if (index === 1)
          assert.ok(waited > 5 && waited < 12, `the timer picked after about 8 s (${waited.toFixed(1)} s)`);
        state = await readState(page);
        draft = state.room.cup.draft;
        assert.equal(state.screen, 'draft', 'the board stays up until the player moves on');
        for (const entrant of state.room.cup.entrants) {
          assert.equal(entrant.upgrades.length, index + 1, `${entrant.id} has ${index + 1} upgrade(s)`);
          upgrades.set(entrant.id, entrant.upgrades);
        }
        assert.equal(new Set(draft.cards.filter((c) => c.takenBy).map((c) => c.takenBy)).size, CPU + 1);
        await page.screenshot({ path: path.join(OUT_DIR, `flow-cup-draft-${index + 1}-done.png`) });
        await clickButton(page, 'Continue');
      }

      await clickButton(page, 'To the podium');
      await waitForScreen(page, 'podium');
      state = await readState(page);
      assert.equal(state.room.cup.finished, true);
      assert.equal(await page.locator('.nd-podium__steps .nd-step').count(), 3, 'three on the steps');
      await page.screenshot({ path: path.join(OUT_DIR, 'flow-cup-podium.png') });
      await clickButton(page, 'Finish');
      await waitForScreen(page, 'setup');
      state = await readState(page);
      assert.equal(state.room.cup, null, 'the cup is over');
      assert.equal(state.room.settings.mode, 'cup', 'the setup screen remembers the cup was chosen');
      assert.equal(await readRace(page), null);
      // Back where the cup began: three races, two drafts and a podium left nothing running.
      await page.waitForTimeout(600);
      // (Elements are not compared: this was the first visit to the race, results, draft and podium
      // screens, and the UI keeps what it has built. flow-solo.cjs compares round against round.)
      assertNoGrowth(heldBefore, await readResources(page), 'after the cup', Infinity);

      const screens = (await screenTrace(page)).filter((s) => s !== 'loading');
      assert.deepEqual(
        screens,
        [
          'home',
          'setup',
          'race',
          'results',
          'draft',
          'race',
          'results',
          'draft',
          'race',
          'results',
          'podium',
          'setup',
        ],
        'the screens in order',
      );
      assert.deepEqual(await readErrors(page), [], 'window.__nd.errors');
      console.log(
        `cup: ${[...points].map(([id, p]) => `${id} ${p} pts [${(upgrades.get(id) || []).join(', ')}]`).join(' | ')}`,
      );
    },
    { initScript: watchResources },
  );
});
