import { canUndo, erase, eraseNames, joinTexts, type LoggedOp, type StepKind } from '../history/entry';

/** The ops made together. The last one gives its number to the action. */
export type Action = readonly LoggedOp[];

/** What a person can undo and redo on a shared board, in any of their browsers. The next one is the last. */
export interface Stacks {
  readonly undo: readonly Action[];
  readonly redo: readonly Action[];
}

/** How many actions can be undone, and redone. */
export const DEPTH = 50;
export const NO_STACKS: Stacks = { undo: [], redo: [] };

export interface Joined {
  /** The save before, which no longer counts. */
  readonly hidden: LoggedOp;
  readonly entry: LoggedOp;
}

/** The saves of the same text are one action (F1-68), unless somebody else has changed it in the meantime. */
export function joinSaves({ undo }: Stacks, action: Action): Joined | null {
  const before = undo.at(-1);
  const joined = before && joinTexts(before, action);
  if (!joined) return null;
  const mine = before[0]!.op as unknown as Readonly<Record<string, unknown>>;
  const untouched = Object.entries(action[0]!.undo[0]!).every(([key, value]) => mine[key] === value);
  return untouched ? joined : null;
}

const without = (actions: readonly Action[], batch: string | undefined): readonly Action[] => actions.filter(([first]) => first!.batch !== batch);
const add = (actions: readonly Action[], action: Action): readonly Action[] => (canUndo(action) ? [...actions, action].slice(-DEPTH) : actions);

/** After an action of this person. `target` is the one that was undone, or redone. */
export function push({ undo, redo }: Stacks, kind: StepKind, action: Action, joined: Joined | null, target?: string): Stacks {
  if (kind === 'undo') return { undo: without(undo, target), redo: add(redo, action) };
  if (kind === 'redo') return { undo: add(undo, action), redo: without(redo, target) };
  return { undo: joined ? add(undo.slice(0, -1), [joined.entry]) : add(undo, action), redo: [] };
}

/** It can no longer be undone, or redone. */
export const drop = ({ undo, redo }: Stacks, batch: string): Stacks => ({ undo: without(undo, batch), redo: without(redo, batch) });

export const find = ({ undo, redo }: Stacks, kind: 'undo' | 'redo', batch: string): Action | null =>
  (kind === 'undo' ? undo : redo).find(([first]) => first!.batch === batch) ?? null;

const change = ({ undo, redo }: Stacks, how: (entry: LoggedOp) => LoggedOp): Stacks => {
  const kept = (actions: readonly Action[]): readonly Action[] => actions.map((action) => action.map(how)).filter(canUndo);
  return { undo: kept(undo), redo: kept(redo) };
};

/** Nothing is left of what was deleted forever. */
export const forget = (stacks: Stacks, purged: ReadonlySet<string>): Stacks => (purged.size ? change(stacks, (entry) => erase(entry, purged)) : stacks);
export const forgetNames = (stacks: Stacks, people: ReadonlySet<string>): Stacks => (people.size ? change(stacks, (entry) => eraseNames(entry, people)) : stacks);
