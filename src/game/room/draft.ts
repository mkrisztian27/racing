/** The upgrade draft between cup races (design §6.8). Pure helpers: every function returns new objects. */
import type { CupState, DraftCard, DraftState, Entrant } from '@/core/net';
import { Rng } from '@/core/rng';
import { UPGRADE_IDS, type UpgradeId } from '@/core/types';
import { DRAFT } from '../tuning';
import { mixSeed } from './seed';

const BOARD_SALT = 0x626f6172;
const PICK_SALT = 0x7069636b;
const PICK_MS = DRAFT.pickSeconds * 1000;

export interface DraftClock {
  /** Host time, ms. */
  now: number;
  /** Seed for this draft's board and for cards taken on someone's behalf. */
  seed: number;
  /** True for entrants nobody waits for: computer drivers and people who are away. */
  picksAlone(entrant: Entrant): boolean;
}

/** `count` cards with no repeats while the set of upgrades allows it. */
function dealCards(count: number, rng: Rng): DraftCard[] {
  const cards: DraftCard[] = [];
  while (cards.length < count) {
    const pack: UpgradeId[] = rng.shuffle([...UPGRADE_IDS]);
    for (const upgrade of pack) if (cards.length < count) cards.push({ upgrade, takenBy: null });
  }
  return cards;
}

/** Lays out the board for a cup whose `entrants` are in standings order: last place picks first. */
export function openDraft(cup: CupState, seed: number, now: number): CupState {
  const draft: DraftState = {
    cards: dealCards(cup.entrants.length + DRAFT.extraCards, new Rng(mixSeed(seed, BOARD_SALT))),
    order: cup.entrants.map((e) => e.id).reverse(),
    turn: 0,
    deadline: now + PICK_MS,
  };
  return { ...cup, draft };
}

export function isDraftDone(cup: CupState): boolean {
  return !cup.draft || cup.draft.turn >= cup.draft.order.length;
}

/** The entrant whose turn it is takes `card`. Null if there is no such free card or nobody is up. */
export function takeCard(cup: CupState, card: number, now: number): CupState | null {
  const draft = cup.draft;
  if (!draft || draft.turn >= draft.order.length) return null;
  const chosen = Number.isInteger(card) ? draft.cards[card] : undefined;
  if (!chosen || chosen.takenBy !== null) return null;
  const picker = draft.order[draft.turn]!;
  return {
    ...cup,
    entrants: cup.entrants.map((e) =>
      e.id === picker ? { ...e, upgrades: [...e.upgrades, chosen.upgrade] } : e,
    ),
    draft: {
      ...draft,
      cards: draft.cards.map((c, i) => (i === card ? { ...c, takenBy: picker } : c)),
      turn: draft.turn + 1,
      // The next picker's own full timer.
      deadline: now + PICK_MS,
    },
  };
}

/** A random free card for whoever is up, preferring an upgrade they do not own yet. -1 if none is free. */
function cardFor(cup: CupState, draft: DraftState, seed: number): number {
  const picker = cup.entrants.find((e) => e.id === draft.order[draft.turn]);
  const free = draft.cards.map((_, i) => i).filter((i) => draft.cards[i]!.takenBy === null);
  const fresh = free.filter((i) => !picker?.upgrades.includes(draft.cards[i]!.upgrade));
  const choices = fresh.length > 0 ? fresh : free;
  return choices.length > 0 ? new Rng(mixSeed(seed, PICK_SALT, draft.turn)).pick(choices) : -1;
}

/**
 * Makes every pick that should not wait: computer drivers and absent people pick at once, and a
 * person whose time is up has a card taken for them. Stops at the first person who still has
 * time. Returns the same object when there was nothing to do.
 */
export function settleDraft(cup: CupState, clock: DraftClock, everyone = false): CupState {
  let current = cup;
  for (;;) {
    const draft = current.draft;
    if (!draft || draft.turn >= draft.order.length) return current;
    const picker = current.entrants.find((e) => e.id === draft.order[draft.turn]);
    const waits = picker !== undefined && !clock.picksAlone(picker) && clock.now < draft.deadline;
    if (waits && !everyone) return current;
    const taken = takeCard(current, cardFor(current, draft, clock.seed), clock.now);
    // No free card (cannot happen while the board is larger than the field): the turn is skipped.
    current = taken ?? { ...current, draft: { ...draft, turn: draft.turn + 1 } };
  }
}
