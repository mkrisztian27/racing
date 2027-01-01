/**
 * Every solid or moving thing on the three tracks, met the way a beginner meets it: slowly, pedal
 * down, no steering, anywhere across the road, at either half of its cycle. Nothing may hold the
 * kart: it is past within half a minute, rescued once at most, never set down twice at one spot.
 */
import { describe, expect, it } from 'vitest';
import { makeFrame } from '@/core/track';
import { faults, watchKart } from './sim-beginner-kit';
import { input, makeWorld, placeKart, seconds, skipCountdown } from './helpers/bot';
import { TRACK_IDS, trackOf } from './track-drive-kit';

const frame = makeFrame();

describe('driving slowly into everything', () => {
  it.each(TRACK_IDS)('%s: every gate, pillar, drone, sweeper and vent lets a pedal-only kart by', (id) => {
    const track = trackOf(id);
    const problems: string[] = [];
    let tried = 0;
    let rescues = 0;
    let slowest = 0;
    for (const f of track.features) {
      if (f.type === 'boostPad') continue;
      const half = track.frameAt(f.ribbon, f.s, frame).halfWidth;
      const period = 'period' in f ? f.period : 4;
      for (const share of [-0.8, -0.4, 0, 0.4, 0.8]) {
        for (const delay of [0, period / 2]) {
          const world = skipCountdown(makeWorld(track, { karts: 1 }));
          for (let i = 0; i < seconds(delay); i++) world.step();
          world.drainEvents();
          const rb = track.ribbons[f.ribbon]!;
          const from = rb.closed ? (f.s - 14 + rb.length) % rb.length : Math.max(1, f.s - 14);
          const d = share * (half - 1.3);
          const k = placeKart(world, 0, { ribbon: f.ribbon, s: from, d, speed: 7 });
          k.lastSafe.ribbon = f.ribbon;
          k.lastSafe.s = from;
          k.lastSafe.d = d;
          const memo = world.scratch[0] as { mainS?: number; ribbon?: number };
          memo.mainS = undefined;
          memo.ribbon = undefined;
          k.progress = 1000;
          k.maxProgress = 1000;
          const watch = watchKart(world, 0, `${id} ${f.type} ribbon ${f.ribbon} s ${f.s.toFixed(0)} lane ${d.toFixed(1)} delay ${delay.toFixed(1)}`);
          world.setInput(0, input({ throttle: 1 }));
          let took = NaN;
          for (let i = 0; i < seconds(30); i++) {
            world.step();
            watch.after(world.drainEvents());
            if (k.progress >= 1050 && k.respawnT <= 0) {
              took = i / 60;
              break;
            }
          }
          const r = watch.report();
          tried++;
          rescues += r.falls;
          if (took > slowest) slowest = took;
          // (the watcher's progress check does not apply: this kart was put down mid-lap by hand)
          const bad = faults(r).filter((x) => !x.startsWith('cheat: progress'));
          if (Number.isNaN(took)) problems.push(`${r.label}: not 50 m on after 30 s (got ${(k.progress - 1000).toFixed(0)} m, ${r.falls} rescues)`);
          if (r.falls > 1) problems.push(`${r.label}: ${r.falls} rescues`);
          for (const b of bad) problems.push(`${r.label}: ${b}`);
        }
      }
    }
    expect(tried).toBeGreaterThan(20);
    expect(problems.slice(0, 12), `${problems.length} of ${tried} approaches; ${rescues} rescues; slowest ${slowest.toFixed(1)} s`).toEqual([]);
  });

  it('backing into a gate from the far side, then driving on, holds nobody either', () => {
    const problems: string[] = [];
    let tried = 0;
    for (const id of TRACK_IDS) {
      const track = trackOf(id);
      for (const f of track.features) {
        if (f.type !== 'gate') continue;
        const half = track.frameAt(f.ribbon, f.s, frame).halfWidth;
        const rb = track.ribbons[f.ribbon]!;
        if (!rb.closed && f.s + 8 > rb.length) continue;
        for (const share of [-0.6, 0, 0.6]) {
          for (const delay of [0, f.period / 2]) {
            const world = skipCountdown(makeWorld(track, { karts: 1 }));
            for (let i = 0; i < seconds(delay); i++) world.step();
            world.drainEvents();
            const d = share * (half - 1.3);
            const k = placeKart(world, 0, { ribbon: f.ribbon, s: f.s + 7, d, speed: 0 });
            k.lastSafe.ribbon = f.ribbon;
            k.lastSafe.s = f.s + 7;
            k.lastSafe.d = d;
            const memo = world.scratch[0] as { mainS?: number; ribbon?: number };
            memo.mainS = undefined;
            memo.ribbon = undefined;
            k.progress = 1000;
            k.maxProgress = 1000;
            const watch = watchKart(world, 0, `${id} gate ribbon ${f.ribbon} s ${f.s.toFixed(0)} lane ${d.toFixed(1)} delay ${delay.toFixed(1)}`);
            // eight seconds on the brake (which reverses), then the pedal
            for (let i = 0; i < seconds(30); i++) {
              world.setInput(0, i < seconds(8) ? input({ brake: 1 }) : input({ throttle: 1 }));
              world.step();
              watch.after(world.drainEvents());
            }
            const r = watch.report();
            tried++;
            const bad = faults(r).filter((x) => !x.startsWith('cheat: progress'));
            if (k.progress < 1040) problems.push(`${r.label}: ${(k.progress - 1000).toFixed(0)} m on after 22 s of pedal (${r.falls} rescues)`);
            if (r.falls > 1) problems.push(`${r.label}: ${r.falls} rescues`);
            for (const b of bad) problems.push(`${r.label}: ${b}`);
          }
        }
      }
    }
    expect(tried).toBeGreaterThanOrEqual(6);
    expect(problems.slice(0, 12), `${problems.length} of ${tried}`).toEqual([]);
  });
});
