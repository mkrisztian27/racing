/** Whole apps on the in-memory network: a device still loading its track when the race is over. */
import { describe, expect, it } from 'vitest';
import { netRig } from '@/game/testing/netrig';
import { screen, settle, useFakeClock } from '@/game/testing/rig';

useFakeClock();

async function raceWithoutAnn() {
  const net = netRig();
  const { host, code } = await net.host('?skipintro=1&laps=1&cpu=1&autopilot=1');
  const ann = await net.join(code, '?skipintro=1&autopilot=1');
  const load: { done: () => void; fail: (e: Error) => void } = { done: () => {}, fail: () => {} };
  ann.r.renderer.loadRace = () =>
    new Promise<void>((resolve, reject) => {
      load.done = resolve;
      load.fail = reject;
    });
  host.app.actions.startRace();
  await net.runUntil(() => screen(ann.app) === 'loading', 5000);
  expect(screen(ann.app)).toBe('loading');
  await net.runUntil(() => screen(host.app) === 'results', 300_000);
  expect(screen(host.app)).toBe('results');
  await net.run(500);
  return { net, host, ann, load };
}

describe('a guest still on the loading screen when the race ends', () => {
  it('gets the results, and a load that completes afterwards does not take them away', async () => {
    const { net, host, ann, load } = await raceWithoutAnn();
    expect(screen(ann.app)).toBe('results');
    expect(ann.app.store.get().results!.results).toEqual(host.app.store.get().results!.results);
    expect(ann.app.store.get().results!.me).toBe(ann.app.store.get().myPlayerId);

    load.done();
    await settle();
    await net.run(500);
    expect(screen(ann.app)).toBe('results');

    host.app.actions.advance();
    await net.run(500);
    expect(screen(ann.app)).toBe('lobby');
    expect(ann.app.race()).toBeNull();
  }, 60_000);

  it('stays in the room when that load fails after the results are in', async () => {
    const { net, host, ann, load } = await raceWithoutAnn();
    load.fail(new Error('no memory'));
    await settle();
    await net.run(500);
    expect(screen(ann.app)).toBe('results');
    expect(ann.app.problems.join()).toContain('no memory');
    host.app.actions.advance();
    await net.run(500);
    expect(screen(ann.app)).toBe('lobby');
  }, 60_000);
});
