import { KanbanError } from '../errors';
import type { LoggedOp } from '../history/entry';
import { takeBack } from '../history/take-back';
import { announce } from './channel';
import { ALL_STORES, write, type FullTx, type SavedState } from './db';
import { append, boardOf, findStep, readAction, type Board } from './log';

export interface StepResult {
  readonly board: Board;
  /**
   * `nothing`: there is nothing to undo, or to redo. `later`: something else has been done since.
   * `changed`: somebody has changed the same thing. `file-gone`: the file was removed too long ago.
   */
  readonly outcome: 'done' | 'nothing' | 'later' | 'changed' | 'file-gone';
  /** What was undone or redone, or could not be. */
  readonly action: readonly LoggedOp[];
}

export interface StepOptions {
  readonly now?: number;
  /** Only if it is this one: the `seq` of its last op. */
  readonly only?: number;
}

const hasContent = async (tx: FullTx, sha: string): Promise<boolean> => (await tx.objectStore('blobs').getKey(sha)) !== undefined;

async function step(tx: FullTx, saved: SavedState, kind: 'undo' | 'redo', { now = Date.now(), only }: StepOptions): Promise<StepResult> {
  const top = saved[kind];
  const board = boardOf(saved);
  if (only !== undefined && top !== only) return { board, outcome: 'later', action: [] };
  if (top === null) return { board, outcome: 'nothing', action: [] };
  const action = await readAction(tx, saved.id, top);
  const prev = action[0]?.prev ?? null;
  const planned = takeBack(saved.state, action, { author: null, at: now });
  if (planned === 'limit') throw new KanbanError('limit');
  const lost = planned && (await Promise.all(planned.map(async ({ op }) => op.t === 'file.add' && !await hasContent(tx, op.sha)))).includes(true);
  if (planned && !lost) {
    const after = await append(tx, saved, planned, { now, kind }, prev);
    // What is redone was saved as its opposite.
    return { board: after, outcome: 'done', action: kind === 'undo' ? action : await readAction(tx, saved.id, after.seq) };
  }
  // It will never be possible again: the next time it goes on to the one before.
  const passed = { ...saved, [kind]: await findStep(tx, saved.id, prev) };
  await tx.objectStore('states').put(passed);
  return { board: boardOf(passed), outcome: lost ? 'file-gone' : 'changed', action };
}

/** Undoes, or redoes, the last action. It is a change like the others, added to the log. */
export async function stepBoard(id: string, kind: 'undo' | 'redo', options: StepOptions = {}): Promise<StepResult> {
  const result = await write(ALL_STORES, async (tx) => {
    const saved = await tx.objectStore('states').get(id);
    const info = await tx.objectStore('boards').get(id);
    if (!saved || !info) throw new KanbanError('not-found');
    const done = await step(tx, saved, kind, options);
    const { name } = done.board.state;
    if (name !== info.name) await tx.objectStore('boards').put({ ...info, name });
    return done;
  });
  // Also when it was passed over: what can be undone next has changed.
  if (result.action.length) announce({ type: 'changed', board: id, seq: result.board.seq });
  return result;
}
