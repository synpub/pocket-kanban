import { actionOf } from '../../../src/sync/rows';
import { canUndo } from '../../../src/history/entry';
import { NO_STACKS, type Action, type Stacks } from '../../../src/sync/stacks';
import type { Db } from '../ports';
import { rowAt } from './log-store';

function readActions(db: Db, board: string, seqs: string): readonly Action[] {
  return (JSON.parse(seqs) as readonly number[]).flatMap((seq) => {
    const row = rowAt(db, seq);
    const action = row ? actionOf(board, row) : [];
    // Meanwhile, what it was about may have been deleted forever.
    return canUndo(action) ? [action] : [];
  });
}

export function readStacks(db: Db, board: string, user: string): Stacks {
  const saved = db.all<{ undo: string; redo: string }>('SELECT undo, redo FROM steps WHERE user = ?', user)[0];
  return saved ? { undo: readActions(db, board, saved.undo), redo: readActions(db, board, saved.redo) } : NO_STACKS;
}

const seqsOf = (actions: readonly Action[]): string => JSON.stringify(actions.map((action) => action.at(-1)!.seq));

/** To be used in a transaction. */
export function saveStacks(db: Db, user: string, { undo, redo }: Stacks): void {
  db.all('INSERT OR REPLACE INTO steps (user, undo, redo) VALUES (?, ?, ?)', user, seqsOf(undo), seqsOf(redo));
}
