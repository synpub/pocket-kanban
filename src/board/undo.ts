import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import { columnsOf } from '../model/select';
import type { BoardState } from '../model/types';
import { indexInColumn, moveCard, moveColumn } from './actions';

/**
 * What takes back an action, given the board as it is by then. It fails if somebody changed the
 * same card or column since: their change must not be lost.
 */
export type Undo = (now: BoardState) => readonly Op[];

function unless(changed: boolean): void {
  if (changed) throw new KanbanError('invalid-op');
}

export function undoMoveCard(before: BoardState, after: BoardState, id: string): Undo {
  const { col } = before.cards[id]!;
  const index = indexInColumn(before, id);
  const moved = after.cards[id]!;
  return (now) => {
    const card = now.cards[id];
    unless(!card || card.archived || card.col !== moved.col || card.pos !== moved.pos || now.cols[col]?.archived !== false);
    return moveCard(now, id, col, index);
  };
}

export function undoMoveColumn(before: BoardState, after: BoardState, id: string): Undo {
  const index = columnsOf(before).findIndex((col) => col.id === id);
  const moved = after.cols[id]!;
  return (now) => {
    const col = now.cols[id];
    unless(!col || col.archived || col.pos !== moved.pos);
    return moveColumn(now, id, index);
  };
}

export const undoArchiveCard = (id: string): Undo => (now) => {
  unless(!now.cards[id]?.archived);
  return [{ t: 'card.restore', id }];
};

export const undoArchiveColumn = (id: string): Undo => (now) => {
  unless(!now.cols[id]?.archived);
  return [{ t: 'col.restore', id }];
};
