import { dependents } from '../model/needs';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card } from '../model/types';
import { finds } from './filter';

/** The cards on the board that a card could depend on, as they are on it: not those that would close a circle (F1-100). */
export function candidates(state: BoardState, id: string, text: string): readonly Card[] {
  const card = state.cards[id];
  if (!card) return [];
  const never = dependents(state.cards, id);
  const inText = finds(text);
  return columnsOf(state).flatMap((col) => cardsIn(state, col.id))
    .filter((other) => other.id !== id && !never.has(other.id) && !card.needs.includes(other.id) && inText(other.title));
}
