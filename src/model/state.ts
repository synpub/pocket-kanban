import { FIRST_RULES } from './limits';
import type { BoardState, Card, Column } from './types';

export const emptyState = (id: string): BoardState => ({
  id,
  name: '',
  description: '',
  color: null,
  forecast: FIRST_RULES,
  cols: {},
  cards: {},
  labels: {},
  people: {},
  whiteboards: {},
  purged: [],
  merged: {},
});

type Old<T> = Readonly<Record<string, Partial<T>>>;

/** A board saved before the cards had dependencies, places and estimates, and there were whiteboards and forecasts. */
export function completeState(state: BoardState): BoardState {
  const { whiteboards, forecast } = state as Partial<BoardState>;
  const old = Object.values(state.cards as Old<Card>).some(({ needs, places, color, estimate }) => !needs || !places || color === undefined || estimate === undefined)
    || Object.values(state.cols as Old<Column>).some(({ unplanned }) => unplanned === undefined);
  if (!old && whiteboards && forecast) return state;
  const cards = Object.entries(state.cards).map(([id, card]): readonly [string, Card] =>
    [id, { ...card, needs: card.needs ?? [], places: card.places ?? {}, color: card.color ?? null, estimate: card.estimate ?? null }]);
  const cols = Object.entries(state.cols).map(([id, col]): readonly [string, Column] => [id, { ...col, unplanned: col.unplanned ?? false }]);
  return { ...state, whiteboards: whiteboards ?? {}, forecast: forecast ?? FIRST_RULES, cols: Object.fromEntries(cols), cards: Object.fromEntries(cards) };
}
