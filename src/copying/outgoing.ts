import { canUndo, type LoggedOp } from '../history/entry';
import { newId } from '../model/ids';
import { KEPT_FOR } from '../model/limits';
import type { BoardState, Card, Comment } from '../model/types';
import { rowOf, type LogRow } from '../sync/rows';
import { DEPTH, type Action } from '../sync/stacks';

/** In characters: how much of the history leaves at a time. */
const PART = 1_000_000;

/** A local board: see `WholeBoard`. */
export interface LocalBoard {
  readonly saved: { readonly state: BoardState; readonly undo: number | null; readonly redo: number | null };
  readonly log: readonly LoggedOp[];
  readonly files: readonly (readonly [sha: string, content: { readonly size: number }])[];
  readonly used: ReadonlySet<string>;
}

/** The same, as a server keeps its own (F2-245). */
export interface Outgoing {
  readonly rows: readonly LogRow[];
  /** One for each line: what is not in the history, the board without its cards, and the cards. */
  readonly rest: string;
}

/** The batches, numbered from one with no holes, whatever was in the file that they may come from. */
function actionsOf(log: readonly LoggedOp[]): { readonly actions: readonly Action[]; readonly seqs: ReadonlyMap<number, number> } {
  const seqs = new Map(log.map(({ seq }, n) => [seq, n + 1]));
  const known = new Set<string>();
  const actions: LoggedOp[][] = [];
  let last = '';
  for (const entry of log) {
    if (entry.batch !== last) actions.push([]);
    last = entry.batch;
    actions.at(-1)!.push(entry);
  }
  return {
    seqs,
    actions: actions.map((action) => {
      const batch = known.has(action[0]!.batch) ? newId() : action[0]!.batch;
      known.add(batch);
      return action.map((entry) => ({ ...entry, batch, seq: seqs.get(entry.seq)! }));
    }),
  };
}

/** On a local board each action knows the one before. A server has the list of the last ones, for each person. */
function stepsFrom(top: number | null, log: readonly LoggedOp[]): readonly number[] {
  const byEnd = new Map<number, LoggedOp[]>();
  let action: LoggedOp[] = [];
  for (const entry of log) {
    if (action[0]?.batch !== entry.batch) action = [];
    action.push(entry);
    byEnd.set(entry.seq, action);
  }
  const steps: number[] = [];
  for (let seq = top; seq !== null && steps.length < DEPTH;) {
    const found: readonly LoggedOp[] = byEnd.get(seq) ?? [];
    if (canUndo(found)) steps.push(seq);
    seq = found[0]?.prev ?? null;
  }
  return steps.reverse();
}

/** Who has done what: "You" is now somebody. */
function signed(state: BoardState, board: string, owner: string): BoardState {
  const sign = (comment: Comment): Comment => ({ ...comment, author: comment.author ?? owner });
  const cards = Object.entries(state.cards).map(([id, card]): [string, Card] => [id, {
    ...card, createdBy: card.createdBy ?? owner, comments: card.comments.map(sign), deletedComments: card.deletedComments.map(sign),
  }]);
  return { ...state, id: board, cards: Object.fromEntries(cards) };
}

/** `board` is its ID on the server, and `owner` the admin who copies it. */
export function outgoing({ saved, log, files, used }: LocalBoard, board: string, owner: string): Outgoing {
  const { actions, seqs } = actionsOf(log);
  const rows = actions.map((action) => { const row = rowOf(action); return { ...row, author: row.author ?? owner }; });
  const { cards, ...rest } = signed(saved.state, board, owner);
  // When it was last added or removed: from then on it is kept for a while.
  const touched = new Map<string, number>();
  for (const { sha, at } of log) if (sha) touched.set(sha, Math.max(at, touched.get(sha) ?? 0));
  const here = new Set(files.map(([sha]) => sha));
  const steps = (top: number | null): readonly number[] => stepsFrom(top, log).map((seq) => seqs.get(seq)!);
  const head = {
    board, seq: log.length, steps: { [owner]: { undo: steps(saved.undo), redo: steps(saved.redo) } },
    files: files.map(([sha, { size }]) => ({ sha, size, until: used.has(sha) ? null : (touched.get(sha) ?? 0) + KEPT_FOR })),
    lost: [...used].filter((sha) => !here.has(sha)),
  };
  return { rows, rest: [head, { rest }, { cards }].map((line) => JSON.stringify(line)).join('\n') };
}

/** The history from `after` on, a part at a time, each with the number of its last change. */
export function* partsOf(rows: readonly LogRow[], after: number): Generator<{ readonly text: string; readonly last: number }> {
  let [text, last] = ['', after];
  for (const row of rows) {
    if (row.first <= after) continue;
    const line = `${JSON.stringify(row)}\n`;
    if (text && text.length + line.length > PART) {
      yield { text, last };
      text = '';
    }
    text += line;
    last = row.first + row.entries.length - 1;
  }
  if (text) yield { text, last };
}
