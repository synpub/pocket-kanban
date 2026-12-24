import { KanbanError } from '../errors';
import { newId } from '../model/ids';
import { placeAt } from '../model/positions';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState } from '../model/types';

/** What each gesture of the user means, in ops. Indexes count only what is on the board, not the archive. */
type Ops = readonly Op[];
interface Added { readonly id: string; readonly ops: Ops }

function placeCard(state: BoardState, col: string, index: number, moving?: string): { pos: string; ops: Ops } {
  const { pos, moved } = placeAt(cardsIn(state, col).filter((card) => card.id !== moving), index);
  return { pos, ops: moved.map((card): Op => ({ t: 'card.move', id: card.id, col, pos: card.pos })) };
}

function placeColumn(state: BoardState, index: number, moving?: string): { pos: string; ops: Ops } {
  const { pos, moved } = placeAt(columnsOf(state).filter((col) => col.id !== moving), index);
  return { pos, ops: moved.map((col): Op => ({ t: 'col.set', id: col.id, pos: col.pos })) };
}

/** Another tab may have archived the column in the meantime: a card put there would vanish. */
const isShown = (state: BoardState, col: string): boolean => state.cols[col]?.archived === false;

/** One step from where the card is now: `dx` columns to the right, `dy` cards down. Past an edge nothing happens. */
export function nudgeCard(state: BoardState, id: string, dx: number, dy: number): Ops {
  const index = indexInColumn(state, id);
  if (index < 0) return [];
  const columns = columnsOf(state);
  const to = columns[columns.findIndex((col) => col.id === state.cards[id]!.col) + dx];
  return to && index + dy >= 0 ? moveCard(state, id, to.id, index + dy) : [];
}

export function nudgeColumn(state: BoardState, id: string, dx: number): Ops {
  return moveColumn(state, id, columnsOf(state).findIndex((col) => col.id === id) + dx);
}

/** -1 if the card is not on the board. */
export function indexInColumn(state: BoardState, id: string): number {
  const card = state.cards[id];
  return card ? cardsIn(state, card.col).findIndex((other) => other.id === id) : -1;
}

export function addCard(state: BoardState, col: string, title: string, index = Infinity): Added {
  if (!isShown(state, col)) throw new KanbanError('invalid-op');
  const id = newId();
  const { pos, ops } = placeCard(state, col, index);
  return { id, ops: [...ops, { t: 'card.add', id, col, pos, title }] };
}

/** `index` is where the card ends up, counting the other cards only. */
export function moveCard(state: BoardState, id: string, col: string, index: number): Ops {
  const from = indexInColumn(state, id);
  if (from < 0 || !isShown(state, col)) return [];
  const last = cardsIn(state, col).length - 1;
  if (state.cards[id]!.col === col && Math.min(Math.max(0, index), last) === from) return [];
  const { pos, ops } = placeCard(state, col, index, id);
  return [...ops, { t: 'card.move', id, col, pos }];
}

export function addColumn(state: BoardState, name: string): Added {
  const id = newId();
  const { pos, ops } = placeColumn(state, Infinity);
  return { id, ops: [...ops, { t: 'col.add', id, name, pos }] };
}

export function moveColumn(state: BoardState, id: string, index: number): Ops {
  const columns = columnsOf(state);
  const from = columns.findIndex((col) => col.id === id);
  if (from < 0 || Math.min(Math.max(0, index), columns.length - 1) === from) return [];
  const { pos, ops } = placeColumn(state, index, id);
  return [...ops, { t: 'col.set', id, pos }];
}
