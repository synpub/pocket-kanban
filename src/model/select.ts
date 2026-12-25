import { byPosition } from './positions';
import type { BoardState, Card, Column } from './types';

export const columnsOf = (state: BoardState): readonly Column[] =>
  Object.values(state.cols).filter((col) => !col.archived).sort(byPosition);

export const cardsIn = (state: BoardState, col: string): readonly Card[] =>
  Object.values(state.cards).filter((card) => card.col === col && !card.archived).sort(byPosition);

export const archivedColumns = (state: BoardState): readonly Column[] =>
  Object.values(state.cols).filter((col) => col.archived).sort(byPosition);

export const archivedCards = (state: BoardState): readonly Card[] =>
  Object.values(state.cards).filter((card) => card.archived).sort(byPosition);

/** The content of the files on its cards, archived ones included. */
export const filesOf = (state: BoardState): ReadonlySet<string> =>
  new Set(Object.values(state.cards).flatMap((card) => card.files.map((file) => file.sha)));
