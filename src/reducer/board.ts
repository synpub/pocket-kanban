import { LIMITS } from '../model/limits';
import type { BoardState, Column } from '../model/types';
import { withoutCards } from './cards';
import { size, without, type Handlers, type Outcome } from './common';

function setColumn(state: BoardState, id: string, change: Partial<Column>): Outcome {
  const col = state.cols[id];
  return col ? { ...state, cols: { ...state.cols, [id]: { ...col, ...change } } } : 'missing';
}

/** Of completed cards, or of cards that are not planned: one takes the place of the other (F1-130). */
export const columnChange = <T extends { readonly done?: boolean; readonly unplanned?: boolean }>(change: T): T =>
  ({ ...change, ...(change.done ? { unplanned: false } : change.unplanned ? { done: false } : {}) });

export const boardHandlers: Handlers<
  'board.set' | 'col.add' | 'col.set' | 'col.archive' | 'col.restore' | 'col.purge'
> = {
  'board.set': (state, { t: _, ...change }) => ({ ...state, ...change }),
  'col.add': (state, { id, name, pos, done = false, unplanned = false }) => {
    if (state.cols[id] || state.cards[id] || state.purged.includes(id)) return 'duplicate';
    if (size(state.cols) >= LIMITS.columns) return 'limit';
    return { ...state, cols: { ...state.cols, [id]: { id, name, pos, done, unplanned, archived: false } } };
  },
  'col.set': (state, { t: _, id, ...change }) => setColumn(state, id, columnChange(change)),
  'col.archive': (state, { id }) => setColumn(state, id, { archived: true }),
  'col.restore': (state, { id }) => setColumn(state, id, { archived: false }),
  'col.purge': (state, { id }) => {
    const col = state.cols[id];
    if (!col) return 'missing';
    if (!col.archived) return 'not-archived';
    // Always in the same order, wherever the board was read from: the order of an object is not part of the state.
    const cards = Object.values(state.cards).filter((card) => card.col === id).map((card) => card.id).sort();
    const gone = new Set(cards);
    return {
      ...state,
      cols: without(state.cols, (other) => other === id),
      cards: withoutCards(state, gone),
      purged: [...state.purged, id, ...cards],
    };
  },
};
