import type { OpOf, OpType } from '../model/schema';
import type { BoardState, Card, OpContext } from '../model/types';

export type Rejection =
  | 'malformed' | 'missing' | 'duplicate' | 'limit' | 'not-archived' | 'not-author' | 'not-allowed';

export type Outcome = BoardState | Rejection;

export type Handlers<T extends OpType> = {
  readonly [K in T]: (state: BoardState, op: OpOf<K>, context: OpContext) => Outcome;
};

export const size = (record: Readonly<Record<string, unknown>>): number => Object.keys(record).length;

export function without<T>(record: Readonly<Record<string, T>>, gone: (id: string) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => !gone(id)));
}

/** Changes only the cards that `change` gives back different. */
export function mapCards(state: BoardState, change: (card: Card) => Card): Readonly<Record<string, Card>> {
  const changed = Object.values(state.cards).flatMap((card) => {
    const next = change(card);
    return next === card ? [] : [[card.id, next] as const];
  });
  return changed.length ? { ...state.cards, ...Object.fromEntries(changed) } : state.cards;
}

export function updateCard(state: BoardState, id: string, change: (card: Card) => Card | Rejection): Outcome {
  const card = state.cards[id];
  if (!card) return 'missing';
  const next = change(card);
  if (typeof next === 'string') return next;
  return next === card ? state : { ...state, cards: { ...state.cards, [id]: next } };
}

interface Item { readonly id: string }

export function addItem<T extends Item>(items: readonly T[], item: T, limit: number): readonly T[] | Rejection {
  if (items.some(({ id }) => id === item.id)) return 'duplicate';
  return items.length >= limit ? 'limit' : [...items, item];
}

export function setItem<T extends Item>(items: readonly T[], id: string, change: (item: T) => T | Rejection): readonly T[] | Rejection {
  const item = items.find((i) => i.id === id);
  if (!item) return 'missing';
  const next = change(item);
  return typeof next === 'string' ? next : items.map((i) => (i === item ? next : i));
}

export function removeItem<T extends Item>(items: readonly T[], id: string): readonly T[] | Rejection {
  return items.some((i) => i.id === id) ? items.filter((i) => i.id !== id) : 'missing';
}

/** Puts an ID in a list, at a place or at the end. Nothing changes if it is already there. */
export function putAt(ids: readonly string[], id: string, at: number | undefined, limit: number): readonly string[] | Rejection {
  if (ids.includes(id)) return ids;
  return ids.length >= limit ? 'limit' : ids.toSpliced(at ?? ids.length, 0, id);
}

/** Adds an ID to a list, or takes it away. The same list if there is nothing to change. */
export function toggle(ids: readonly string[], id: string, on: boolean, limit: number): readonly string[] | Rejection {
  if (ids.includes(id) === on) return ids;
  if (!on) return ids.filter((i) => i !== id);
  return ids.length >= limit ? 'limit' : [...ids, id];
}
