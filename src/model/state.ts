import type { BoardState, Card } from './types';

export const emptyState = (id: string): BoardState => ({
  id,
  name: '',
  description: '',
  color: null,
  cols: {},
  cards: {},
  labels: {},
  people: {},
  whiteboards: {},
  purged: [],
  merged: {},
});

/** A board saved before the cards had dependencies and places, and there were whiteboards. */
export function completeState(state: BoardState): BoardState {
  const old = Object.values(state.cards as Readonly<Record<string, Partial<Card>>>).some(({ needs, places, color }) => !needs || !places || color === undefined);
  if (!old && (state as Partial<BoardState>).whiteboards) return state;
  const cards = Object.entries(state.cards).map(([id, card]): readonly [string, Card] => [id, { ...card, needs: card.needs ?? [], places: card.places ?? {}, color: card.color ?? null }]);
  return { ...state, whiteboards: state.whiteboards ?? {}, cards: Object.fromEntries(cards) };
}
