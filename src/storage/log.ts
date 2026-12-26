import { KanbanError } from '../errors';
import { canUndo, erase, joinTexts, logOps, textOf, type LoggedOp, type Planned, type StepKind } from '../history/entry';
import { newId } from '../model/ids';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import { sweepBlobs, type PreparedFile } from './blobs';
import type { FullTx, SavedState } from './db';

export interface Board {
  readonly state: BoardState;
  readonly seq: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export const boardOf = ({ state, seq, undo, redo }: SavedState): Board => ({ state, seq, canUndo: undo !== null, canRedo: redo !== null });

export interface AppendOptions {
  readonly now?: number;
  /** The content of the files added by the ops. */
  readonly files?: readonly PreparedFile[];
  readonly kind?: StepKind;
  /** This cannot be undone. */
  readonly final?: boolean;
}

const rangeUpTo = (board: string, seq: number): IDBKeyRange => IDBKeyRange.bound([board, 0], [board, seq]);

/** The ops of the action that ends at `seq`, in order. With a limit, only the last ones. */
export async function readAction(tx: FullTx, board: string, seq: number, limit = Infinity): Promise<readonly LoggedOp[]> {
  const found: LoggedOp[] = [];
  for (let cursor = await tx.objectStore('ops').openCursor(rangeUpTo(board, seq), 'prev'); cursor; cursor = await cursor.continue()) {
    if (found.length && cursor.value.batch !== found[0]!.batch) break;
    found.push(cursor.value);
    if (found.length >= limit) break;
  }
  return found.reverse();
}

/** The first action, from that one back, that can still be undone: others may be about what was deleted forever. */
export async function findStep(tx: FullTx, board: string, from: number | null): Promise<number | null> {
  let seq = from;
  while (seq !== null) {
    const action = await readAction(tx, board, seq);
    if (canUndo(action)) return seq;
    seq = action[0]?.prev ?? null;
  }
  return null;
}

async function saveFiles(tx: FullTx, entries: readonly LoggedOp[], files: readonly PreparedFile[]): Promise<void> {
  const blobs = tx.objectStore('blobs');
  const contents = new Map(files.map(({ sha, blob }) => [sha, blob]));
  for (const { op } of entries) {
    if (op?.t !== 'file.add') continue;
    const content = contents.get(op.sha);
    if (content) await blobs.put(content, op.sha);
    else if ((await blobs.getKey(op.sha)) === undefined) throw new KanbanError('missing-file');
  }
}

/** Nothing is left of what was deleted forever, except that it was. */
async function eraseFromLog(tx: FullTx, board: string, purged: ReadonlySet<string>): Promise<void> {
  const log = tx.objectStore('ops');
  for (let cursor = await log.openCursor(rangeUpTo(board, Infinity)); cursor; cursor = await cursor.continue()) {
    const left = erase(cursor.value, purged);
    if (left !== cursor.value) await cursor.update(left);
  }
  await sweepBlobs(tx);
}

interface Steps { readonly undo: number | null; readonly redo: number | null }

/** What can be undone and redone after an action, which is the last one unless there is nothing in it to undo. */
function nextSteps(saved: SavedState, kind: StepKind, last: number | null, prevOfTaken: number | null): Steps {
  if (kind === 'undo') return { undo: prevOfTaken, redo: last ?? saved.redo };
  if (kind === 'redo') return { undo: last ?? saved.undo, redo: prevOfTaken };
  return { undo: last ?? saved.undo, redo: null };
}

/** `prevOfTaken` is what comes next where the action being undone, or redone, was. */
export async function append(tx: FullTx, saved: SavedState, ops: readonly (Op | Planned)[], options: AppendOptions = {}, prevOfTaken: number | null = null): Promise<Board> {
  const { id } = saved;
  const { now: at = Date.now(), kind = 'do' } = options;
  const info = { board: id, seq: saved.seq, batch: newId(), kind, prev: kind === 'undo' ? saved.redo : saved.undo };
  const { entries, state, refused } = logOps(saved.state, ops, info, { author: null, at });
  // One that is not valid refuses them all.
  if (refused[0]) throw new KanbanError(refused[0].why === 'limit' ? 'limit' : 'invalid-op', { cause: refused[0].why });
  // Saving something as it was is not an action: what could be redone still can.
  if (!entries.length && kind === 'do') return boardOf(saved);
  await saveFiles(tx, entries, options.files ?? []);
  const seq = saved.seq + entries.length;
  // Two are enough to tell that it is not only a text.
  const joined = saved.undo === saved.seq && textOf(entries) ? joinTexts(await readAction(tx, id, saved.seq, 2), entries) : null;
  const written = joined ? [joined.hidden, joined.entry] : entries;
  const log = tx.objectStore('ops');
  // Async, so that a call that throws at once does not leave the others without anyone waiting for them.
  await Promise.all(written.map(async (entry) => log.put(entry)));
  const undoable = !options.final && canUndo(joined ? [joined.entry] : entries);
  const steps = nextSteps(joined ? { ...saved, undo: joined.entry.prev } : saved, kind, undoable ? seq : null, prevOfTaken);
  const next: SavedState = { id, seq, state, ...steps };
  await tx.objectStore('states').put(next);
  const purged = state.purged.slice(saved.state.purged.length);
  if (purged.length) await eraseFromLog(tx, id, new Set(purged));
  // Only what was deleted forever may be in the way.
  if (!state.purged.length) return boardOf(next);
  const checked: SavedState = { ...next, undo: await findStep(tx, id, steps.undo), redo: await findStep(tx, id, steps.redo) };
  await tx.objectStore('states').put(checked);
  return boardOf(checked);
}
