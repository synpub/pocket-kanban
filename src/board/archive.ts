import type { Op } from '../model/schema';
import { archivedCards, archivedColumns, columnsOf } from '../model/select';
import type { BoardState, Card, Column } from '../model/types';
import { placeCard } from './actions';
import { finds } from './filter';

interface Found {
  readonly columns: readonly Column[];
  readonly cards: readonly Card[];
}

export const allCardsIn = (state: BoardState, col: string): readonly Card[] => Object.values(state.cards).filter((card) => card.col === col);

/** What is in the archive with these words in it. A column also counts for the cards that went with it. */
export function searchArchive(state: BoardState, text: string): Found {
  const has = finds(text);
  const inCard = ({ title, desc }: Card): boolean => has(`${title}\n${desc}`);
  return {
    columns: archivedColumns(state).filter((col) => has(col.name) || allCardsIn(state, col.id).some(inCard)),
    cards: archivedCards(state).filter(inCard),
  };
}

/** The column of the card may be in the archive too: then the card goes to the first one on the board, or brings its own back if there is none. */
export function restoreCard(state: BoardState, id: string): readonly Op[] {
  const card = state.cards[id];
  if (!card?.archived) return [];
  const restore: Op = { t: 'card.restore', id };
  if (!state.cols[card.col]!.archived) return [restore];
  const [first] = columnsOf(state);
  if (!first) return [{ t: 'col.restore', id: card.col }, restore];
  const { pos, ops } = placeCard(state, first.id, Infinity);
  return [...ops, { t: 'card.move', id, col: first.id, pos }, restore];
}

/** Deletes a card, or a column with all its cards, forever. Only from the archive: another tab may have just restored it. */
export function purge(state: BoardState, kind: 'card' | 'col', id: string): readonly Op[] {
  const item = kind === 'card' ? state.cards[id] : state.cols[id];
  return item?.archived ? [{ t: `${kind}.purge`, id }] : [];
}
