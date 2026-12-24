import type { LoggedOp } from '../history/entry';
import { db } from './db';

/** What the user, or somebody else, has done at once. */
export interface Action {
  readonly id: string;
  /** What is worth telling, in order. */
  readonly entries: readonly LoggedOp[];
}

export interface History {
  /** From the last one. */
  readonly actions: readonly Action[];
  readonly more: boolean;
}

/** The last actions on a board, or only what they did to one of its cards. */
export async function readHistory(board: string, count: number, card?: string): Promise<History> {
  const log = (await db()).transaction('ops').store;
  const found: { readonly id: string; readonly entries: LoggedOp[] }[] = [];
  const cursors = card === undefined
    ? await log.openCursor(IDBKeyRange.bound([board, 0], [board, Infinity]), 'prev')
    : await log.index('card').openCursor(IDBKeyRange.bound([board, card, 0], [board, card, Infinity]), 'prev');
  for (let cursor = cursors; cursor; cursor = await cursor.continue()) {
    const entry = cursor.value;
    if (!entry.op || entry.quiet) continue;
    if (found.at(-1)?.id !== entry.batch) {
      if (found.length === count) return { actions: found, more: true };
      found.push({ id: entry.batch, entries: [] });
    }
    found.at(-1)!.entries.unshift(entry);
  }
  return { actions: found, more: false };
}
