/** What the lobby tells someone who waits: true in every phase of a race or a cup. */
import { describe, expect, it } from 'vitest';
import type { CupState, LobbyPlayer, LobbyState, RoomPhase } from '@/core/net';
import { PILOT_IDS } from '@/core/types';
import { createRoomAuthority, handoverState } from '@/game/room';
import { lobbyStatusText, startLabel } from '@/ui/screens/lobby';

function player(id: string, seat: number, host = false): LobbyPlayer {
  return { id, seat, name: id.toUpperCase(), pilot: PILOT_IDS[seat]!, host, connected: true };
}

function room(phase: RoomPhase, cup: CupState | null = null, players = [player('a', 0, true), player('late', 1)]): LobbyState {
  return {
    roomCode: 'ABCDE',
    phase,
    players,
    settings: { mode: cup ? 'cup' : 'single', track: 'megacity', speed: 'race', cpu: 'normal', fillCpu: true },
    cup,
    succession: [],
    generation: 0,
  };
}

/** A cup whose race `raceIndex` + 1 is the current one, with `cpus` computer drivers. */
function cupOf(raceIndex: number, cpus: number, finished = false): CupState {
  const base = { points: 0, bestRank: 0, upgrades: [] };
  return {
    tracks: ['megacity', 'orbital', 'alien'],
    raceIndex,
    entrants: [
      { id: 'a', seat: 0, name: 'A', pilot: PILOT_IDS[0]!, human: true, ...base },
      ...Array.from({ length: cpus }, (_, i) => ({
        id: `cpu:${i}`,
        seat: i + 2,
        name: 'Cpu',
        pilot: PILOT_IDS[1]!,
        human: false,
        ...base,
      })),
    ],
    draft: null,
    finished,
  };
}

describe('lobby: what a waiting guest reads', () => {
  it('waits for the host in the lobby', () => {
    expect(lobbyStatusText(room('lobby'), 'late', false)).toBe('Waiting for the host to start…');
  });

  it('says a race is on while one is loading or running, and that it is over on the results', () => {
    expect(lobbyStatusText(room('loading'), 'late', false)).toBe('A race is on. You are in the next one!');
    expect(lobbyStatusText(room('racing'), 'late', false)).toBe('A race is on. You are in the next one!');
    expect(lobbyStatusText(room('results'), 'late', false)).toBe('The race just finished. You are in the next one!');
  });

  it('names the cup race and promises the next race only when there is one with a seat', () => {
    expect(lobbyStatusText(room('racing', cupOf(0, 6)), 'late', false)).toBe(
      'Cup race 1 of 3 is on. You are in the next race!',
    );
    expect(lobbyStatusText(room('results', cupOf(0, 6)), 'late', false)).toBe(
      'Cup race 1 of 3 just finished. You are in the next race!',
    );
    // The last race: what comes next is the next cup (or race), not a race of this cup.
    expect(lobbyStatusText(room('racing', cupOf(2, 6)), 'late', false)).toBe(
      'The last cup race is on. You are in the next one!',
    );
    expect(lobbyStatusText(room('results', cupOf(2, 6)), 'late', false)).toBe(
      'The cup just finished. You are in the next one!',
    );
    expect(lobbyStatusText(room('podium', cupOf(2, 6, true)), 'late', false)).toBe(
      'The cup just finished. You are in the next one!',
    );
    expect(lobbyStatusText(room('draft', cupOf(1, 6)), 'late', false)).toBe(
      'The racers are picking upgrades. You are in the next race!',
    );
  });

  it('promises a kart in a cup of friends only too, while the grid has places', () => {
    expect(lobbyStatusText(room('racing', cupOf(0, 0)), 'late', false)).toBe(
      'Cup race 1 of 3 is on. You are in the next race!',
    );
  });

  it('says so when eight people race for the cup', () => {
    const base = { points: 0, bestRank: 0, upgrades: [] };
    const eight = (raceIndex: number): LobbyState => {
      const racers = Array.from({ length: 8 }, (_, i) => player(`r${i}`, i, i === 0));
      const cup = cupOf(raceIndex, 0);
      cup.entrants = racers.map(({ id, seat, name, pilot }) => ({ id, seat, name, pilot, human: true, ...base }));
      // One of them has dropped out for now: their racer is still theirs.
      racers[7] = { ...racers[7]!, connected: false };
      return room('racing', cup, [...racers, player('late', 7)]);
    };
    expect(lobbyStatusText(eight(0), 'late', false)).toBe(
      'Cup race 1 of 3 is on. The cup is full: you race when it ends.',
    );
    expect(lobbyStatusText({ ...eight(1), phase: 'results' }, 'late', false)).toBe(
      'Cup race 2 of 3 just finished. The cup is full: you race when it ends.',
    );
  });

  it('tells a racer of the cup (back after a reload) that they are in it', () => {
    expect(lobbyStatusText(room('racing', cupOf(0, 6), [player('a', 0, true)]), 'a', false)).toBe(
      'Cup race 1 of 3 is on. You are in the next race!',
    );
  });

  it('says that a cup is on hold after a host handover, to the host and to the guests', () => {
    const authority = createRoomAuthority('ABCDE', { mode: 'cup' }, { seed: 1 });
    authority.addPlayer({ id: 'a', name: 'A', pilot: PILOT_IDS[0]!, host: true });
    authority.addPlayer({ id: 'b', name: 'B', pilot: PILOT_IDS[1]!, host: false });
    authority.beginRace(1);
    authority.raceStarted();
    authority.endRace([]);
    authority.advance(0);
    authority.beginRace(2);
    authority.raceStarted();
    const held = handoverState(authority.state, 'b')!;
    expect(lobbyStatusText(held, 'b', true)).toBe('Cup: race 2 of 3 - Start runs it again.');
    expect(lobbyStatusText(held, 'a', false)).toBe('Cup: race 2 of 3 - waiting for the host to run it again…');
    // No cup, host: nothing to say here (the hint under the link does the talking).
    expect(lobbyStatusText(room('lobby'), 'a', true)).toBe('');
    expect(startLabel(held)).toBe('Start race 2 of 3');
    expect(startLabel(room('lobby'))).toBe('Start race');
    expect(startLabel({ ...room('lobby'), settings: { ...held.settings, mode: 'cup' } })).toBe('Start the cup');
  });
});
