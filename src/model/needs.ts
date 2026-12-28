import type { BoardState, Card } from './types';

type Cards = BoardState['cards'];

/** Whether `from` depends on `to`, directly or through others. */
export function reaches(cards: Cards, from: string, to: string): boolean {
  const seen = new Set([from]);
  const left = [from];
  for (let id = left.pop(); id !== undefined; id = left.pop()) {
    for (const next of cards[id]?.needs ?? []) {
      if (next === to) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      left.push(next);
    }
  }
  return false;
}

/** The cards that depend directly on each one. */
function whoNeeds(cards: Cards): ReadonlyMap<string, readonly string[]> {
  const found = new Map<string, string[]>();
  for (const { id, needs } of Object.values(cards)) {
    for (const other of needs) {
      const ids = found.get(other);
      if (ids) ids.push(id);
      else found.set(other, [id]);
    }
  }
  return found;
}

/** Whether some cards depend on each other, all around (C-17). */
export function hasCircle(cards: Cards): boolean {
  const neededBy = whoNeeds(cards);
  const waiting = new Map(Object.values(cards).map(({ id, needs }) => [id, needs.length]));
  // Those that depend on nothing go away, then those that depended only on them, and so on. Who is left is in a circle.
  const free = [...waiting].filter(([, count]) => !count).map(([id]) => id);
  for (let id = free.pop(); id !== undefined; id = free.pop()) {
    waiting.delete(id);
    for (const other of neededBy.get(id) ?? []) {
      const count = waiting.get(other)! - 1;
      waiting.set(other, count);
      if (!count) free.push(other);
    }
  }
  return waiting.size > 0;
}

export interface Progress {
  readonly done: number;
  readonly total: number;
}

export const isCompleted = (state: BoardState, card: Card): boolean => state.cols[card.col]?.done ?? false;

/** How many of the cards that it depends on are completed (F1-101). */
export const progressOf = (state: BoardState, { needs }: Pick<Card, 'needs'>): Progress =>
  ({ done: needs.filter((id) => isCompleted(state, state.cards[id]!)).length, total: needs.length });

/** All those that depend on this one, directly or through others: it can depend on none of them. */
export function dependents(cards: Cards, id: string): ReadonlySet<string> {
  const neededBy = whoNeeds(cards);
  const found = new Set<string>();
  const left = [id];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    for (const card of neededBy.get(next) ?? []) {
      if (found.has(card)) continue;
      found.add(card);
      left.push(card);
    }
  }
  return found;
}
