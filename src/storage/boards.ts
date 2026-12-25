import { generateNKeysBetween } from 'fractional-indexing';
import { cut } from '../board/text';
import { KanbanError } from '../errors';
import { t } from '../i18n';
import { newBoardId, newId } from '../model/ids';
import { LIMITS } from '../model/limits';
import type { Op } from '../model/schema';
import { emptyState } from '../model/state';
import type { Card } from '../model/types';
import { newColumns } from '../settings/new-columns';
import type { NewColumn } from '../settings/settings';
import { sweepBlobs } from './blobs';
import { announce } from './channel';
import { ALL_STORES, db, write, type BoardInfo } from './db';
import { append, boardOf, type AppendOptions, type Board } from './log';

export type { Board } from './log';
export type CommitOptions = Pick<AppendOptions, 'now' | 'files'>;

export async function createBoard(name: string, now = Date.now(), columns: readonly NewColumn[] = newColumns()): Promise<Board> {
  const id = newBoardId();
  const positions = generateNKeysBetween(null, null, columns.length);
  const board = await write(ALL_STORES, async (tx) => {
    await tx.objectStore('boards').put({ id, name, createdAt: now, openedAt: now });
    return append(tx, { id, seq: 0, state: emptyState(id), undo: null, redo: null }, [
      { t: 'board.set', name },
      ...columns.map((col, n): Op => ({ t: 'col.add', id: newId(), name: col.name, pos: positions[n]!, ...(col.done ? { done: true } : {}) })),
    ], { now, final: true });
  });
  announce({ type: 'changed', board: id, seq: board.seq });
  return board;
}

/** The copy starts with no history: only the board as it is now. */
export async function duplicateBoard(id: string, now = Date.now()): Promise<Board> {
  const copyId = newBoardId();
  const board = await write(ALL_STORES, async (tx) => {
    const saved = await tx.objectStore('states').get(id);
    if (!saved) throw new KanbanError('not-found');
    const name = cut(t.boards.copyOf(saved.state.name), LIMITS.name);
    const cards = Object.entries(saved.state.cards).map(([key, card]): [string, Card] => [key, { ...card, deletedComments: [] }]);
    const copy = { id: copyId, seq: 0, state: { ...saved.state, id: copyId, name, cards: Object.fromEntries(cards) }, undo: null, redo: null };
    await tx.objectStore('states').put(copy);
    await tx.objectStore('boards').put({ id: copyId, name, createdAt: now, openedAt: now });
    return boardOf(copy);
  });
  announce({ type: 'changed', board: copyId, seq: board.seq });
  return board;
}

/** From the last one opened. */
export async function listBoards(): Promise<readonly BoardInfo[]> {
  return (await (await db()).getAll('boards')).toSorted((a, b) => b.openedAt - a.openedAt);
}

export async function loadBoard(id: string): Promise<Board> {
  const saved = await (await db()).get('states', id);
  if (!saved) throw new KanbanError('not-found');
  return boardOf(saved);
}

/** Loads a board and remembers that it is the last one used. */
export async function openBoard(id: string, now = Date.now()): Promise<Board> {
  await write(['boards'], async (tx) => {
    const info = await tx.objectStore('boards').get(id);
    if (!info) throw new KanbanError('not-found');
    await tx.objectStore('boards').put({ ...info, openedAt: now });
  });
  return loadBoard(id);
}

/**
 * Applies the user's changes to a board and saves them. If one is not valid, for example because
 * another tab has just deleted the card, none is saved.
 */
export async function commit(id: string, ops: readonly Op[], options: CommitOptions = {}): Promise<Board> {
  if (!ops.length) return loadBoard(id);
  const board = await write(ALL_STORES, async (tx) => {
    const saved = await tx.objectStore('states').get(id);
    const info = await tx.objectStore('boards').get(id);
    if (!saved || !info) throw new KanbanError('not-found');
    const next = await append(tx, saved, ops, options);
    if (next.state.name !== info.name) await tx.objectStore('boards').put({ ...info, name: next.state.name });
    return next;
  });
  announce({ type: 'changed', board: id, seq: board.seq });
  return board;
}

export async function deleteBoard(id: string): Promise<void> {
  await write(ALL_STORES, async (tx) => {
    await Promise.all([
      tx.objectStore('boards').delete(id),
      tx.objectStore('states').delete(id),
      tx.objectStore('ops').delete(IDBKeyRange.bound([id, 0], [id, Infinity])),
    ]);
    await sweepBlobs(tx);
  });
  announce({ type: 'deleted', board: id });
}
