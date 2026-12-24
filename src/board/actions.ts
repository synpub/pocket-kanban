import { KanbanError } from '../errors';
import { newId } from '../model/ids';
import { placeAt } from '../model/positions';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card } from '../model/types';

/** What each gesture of the user means, in ops. Indexes count only what is on the board, not the archive. */
type Ops = readonly Op[];
interface Added { readonly id: string; readonly ops: Ops }

/** Whether a card is on the screen: filters may hide some. */
export type Shown = (card: Card) => boolean;
const EVERY: Shown = () => true;

export function placeCard(state: BoardState, col: string, index: number, moving?: string): { pos: string; ops: Ops } {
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
export function nudgeCard(state: BoardState, id: string, dx: number, dy: number, shown = EVERY): Ops {
  const index = indexInColumn(state, id, shown);
  if (index < 0) return [];
  const columns = columnsOf(state);
  const to = columns[columns.findIndex((col) => col.id === state.cards[id]!.col) + dx];
  return to && index + dy >= 0 ? moveCard(state, id, to.id, index + dy, shown) : [];
}

export function nudgeColumn(state: BoardState, id: string, dx: number): Ops {
  return moveColumn(state, id, columnsOf(state).findIndex((col) => col.id === id) + dx);
}

/** Among the cards shown, itself included. -1 if the card is not on the board. */
export function indexInColumn(state: BoardState, id: string, shown = EVERY): number {
  const card = state.cards[id];
  return card ? cardsIn(state, card.col).filter((other) => other.id === id || shown(other)).findIndex((other) => other.id === id) : -1;
}

/** From a place among the cards shown to one among all of them: next to the card that it has just passed, or to the one it is put before. */
function placeAmong(others: readonly Card[], shown: Shown, index: number, down: boolean): number {
  const visible = others.filter(shown);
  const at = Math.min(Math.max(0, index), visible.length);
  const [before, after] = [visible[at - 1], visible[at]];
  if (after && !(down && before)) return others.indexOf(after);
  return before ? others.indexOf(before) + 1 : others.length;
}

export function addCard(state: BoardState, col: string, title: string, index = Infinity, desc = ''): Added {
  if (!isShown(state, col)) throw new KanbanError('invalid-op');
  const id = newId();
  const { pos, ops } = placeCard(state, col, index);
  return { id, ops: [...ops, { t: 'card.add', id, col, pos, title, ...(desc ? { desc } : {}) }] };
}

/** `index` is where the card ends up, counting only the other cards that are shown. Infinity is the end of the column. */
export function moveCard(state: BoardState, id: string, col: string, index: number, shown = EVERY): Ops {
  const from = indexInColumn(state, id, shown);
  if (from < 0 || !isShown(state, col)) return [];
  const others = cardsIn(state, col).filter((card) => card.id !== id);
  const stays = state.cards[id]!.col === col;
  if (stays && index !== Infinity && Math.min(Math.max(0, index), others.filter(shown).length) === from) return [];
  const to = index === Infinity ? others.length : placeAmong(others, shown, index, stays && index > from);
  if (stays && to === indexInColumn(state, id)) return [];
  const { pos, ops } = placeCard(state, col, to, id);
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
