import { generateNKeysBetween } from 'fractional-indexing';
import { KanbanError } from '../errors';
import { newBoardId, newId } from '../model/ids';
import { LIMITS } from '../model/limits';
import type { Op } from '../model/schema';
import { emptyState } from '../model/state';
import type { BoardState, OpContext } from '../model/types';
import { tryApply } from '../reducer';
import { sweepBlobs, type PreparedFile } from './blobs';
import { announce } from './channel';
import { ALL_STORES, db, write, type BoardInfo, type FullTx, type SavedState } from './db';

/** How much history a local board keeps. */
export const KEPT_OPS = 1000;

export interface Board {
  readonly state: BoardState;
  readonly seq: number;
}

export interface CommitOptions {
  readonly now?: number;
  /** The content of the files added by the ops. */
  readonly files?: readonly PreparedFile[];
}

function applyAll(state: BoardState, ops: readonly Op[], context: OpContext): BoardState {
  return ops.reduce((current, op) => {
    const result = tryApply(current, op, context);
    if (!result.ok) throw new KanbanError(result.reason === 'limit' ? 'limit' : 'invalid-op', { cause: result.reason });
    return result.state;
  }, state);
}

async function saveFiles(tx: FullTx, ops: readonly Op[], files: readonly PreparedFile[]): Promise<void> {
  const blobs = tx.objectStore('blobs');
  const contents = new Map(files.map(({ sha, blob }) => [sha, blob]));
  for (const op of ops) {
    if (op.t !== 'file.add') continue;
    const content = contents.get(op.sha);
    if (content) await blobs.put(content, op.sha);
    else if ((await blobs.getKey(op.sha)) === undefined) throw new KanbanError('missing-file');
  }
}

async function append(tx: FullTx, { id, seq, state }: SavedState, ops: readonly Op[], options: CommitOptions): Promise<Board> {
  const at = options.now ?? Date.now();
  const batch = newId();
  const next = { id, seq: seq + ops.length, state: applyAll(state, ops, { author: null, at, msg: null }) };
  await saveFiles(tx, ops, options.files ?? []);
  const log = tx.objectStore('ops');
  await tx.objectStore('states').put(next);
  // Async, so that a call that throws at once does not leave the others without anyone waiting for them.
  await Promise.all(ops.map(async (op, n) => log.put({ board: id, seq: seq + n + 1, batch, author: null, at, op })));
  if (next.seq > KEPT_OPS) await log.delete(IDBKeyRange.bound([id, 0], [id, next.seq - KEPT_OPS]));
  return { state: next.state, seq: next.seq };
}

export async function createBoard(name: string, now = Date.now()): Promise<Board> {
  const id = newBoardId();
  const [first, second, third] = generateNKeysBetween(null, null, 3) as [string, string, string];
  const board = await write(ALL_STORES, async (tx) => {
    await tx.objectStore('boards').put({ id, name, createdAt: now, openedAt: now });
    return append(tx, { id, seq: 0, state: emptyState(id) }, [
      { t: 'board.set', name },
      { t: 'col.add', id: newId(), name: 'To do', pos: first },
      { t: 'col.add', id: newId(), name: 'Doing', pos: second },
      { t: 'col.add', id: newId(), name: 'Done', pos: third, done: true },
    ], { now });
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
    // Cutting may leave half a character at the end.
    const name = `Copy of ${saved.state.name}`.slice(0, LIMITS.name).replace(/[\uD800-\uDBFF]$/, '');
    const copy = { id: copyId, seq: 0, state: { ...saved.state, id: copyId, name } };
    await tx.objectStore('states').put(copy);
    await tx.objectStore('boards').put({ id: copyId, name, createdAt: now, openedAt: now });
    return { state: copy.state, seq: copy.seq };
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
  return { state: saved.state, seq: saved.seq };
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
