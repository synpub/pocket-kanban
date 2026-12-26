import type { Action } from '../storage/history';
import { isWorthTelling, type HistoryPage } from './protocol';
import { actionOf } from './rows';

export interface SharedHistory {
  /** From the last one. */
  readonly actions: readonly Action[];
  /** From where to go on. Null at the end. */
  readonly next: number | null;
}

/** As the history of a local board: what is worth telling, or only what is about a card. */
export function toHistory(board: string, { rows, next }: HistoryPage, card?: string): SharedHistory {
  const isWanted = (cards: readonly (readonly [string, string, number])[]): boolean => card === undefined || cards.some(([, id]) => id === card);
  return {
    actions: rows.map((row) => ({ id: row.batch, entries: actionOf(board, row).filter((entry) => isWorthTelling(entry) && isWanted(entry.cards)) })),
    next,
  };
}
