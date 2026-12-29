import { logOps, type Logged, type LoggedOp, type Planned, type StepKind } from '../history/entry';
import { takeBack } from '../history/take-back';
import type { Op } from '../model/schema';
import type { BoardState, OpContext } from '../model/types';
import type { Rejection } from '../reducer';
import { drop, find, forget, joinSaves, push, type Joined, type Stacks } from './stacks';

/** What a person does at once. The ID is chosen by who sends it, so that it is never applied twice. */
export type Batch =
  | { readonly id: string; readonly kind: 'do'; /** Null for what is not an op at all. */ readonly ops: readonly (Op | null)[] }
  | { readonly id: string; readonly kind: 'undo' | 'redo'; /** The batch to undo, or to redo. */ readonly target: string };

const FREEING: ReadonlySet<string> = new Set(['card.archive', 'col.archive', 'card.purge', 'col.purge', 'whiteboard.remove']);
const frees = (op: Op): boolean => FREEING.has(op.t) || (op.t === 'card.need' && !op.on) || (op.t === 'card.place' && op.at === null);

/** Whether it only deletes forever, or archives what will then be deleted: it can be done also when there is no space left. */
export const makesSpace = (batch: Batch): boolean => batch.kind === 'do' && batch.ops.every((op) => op !== null && frees(op));

export type Rights = 'admin' | 'edit' | 'read';

/** Why an op was skipped. `no-content`: the file has not arrived. */
export type OpRefusal = Rejection | 'no-content';
/**
 * Why nothing at all was done. `changed`: somebody has changed the same thing since. `gone`: it can no longer be undone.
 * `file-gone`: the file was removed too long ago. `full`: there is no space left on the server.
 */
export type Refusal = 'read-only' | 'changed' | 'gone' | 'file-gone' | 'limit' | 'full';

export interface RefusedOp {
  readonly n: number;
  readonly why: OpRefusal;
}

/** A board, with what the person who is changing it can undo. */
export interface Ledger {
  readonly state: BoardState;
  readonly seq: number;
  readonly stacks: Stacks;
}

export interface Actor {
  readonly author: string;
  readonly at: number;
  readonly rights: Rights;
  /** Whether the content of a file is there, and is that long. */
  readonly hasContent: (sha: string, size: number) => boolean;
}

export interface Outcome {
  /** As before, except for what can be undone, if nothing was done. */
  readonly ledger: Ledger;
  readonly entries: readonly LoggedOp[];
  readonly joined: Joined | null;
  readonly refused: readonly RefusedOp[];
  readonly why?: Refusal;
}

/** Cards and columns deleted forever between two states. */
export const purgedSince = (before: BoardState, after: BoardState): ReadonlySet<string> => new Set(after.purged.slice(before.purged.length));

const infoFor = ({ state, seq }: Ledger, batch: string, kind: StepKind) => ({ board: state.id, seq, batch, kind, prev: null });

/** The board after an action that has been accepted. `mine` if it was made by the person of the ledger. */
export function settle(ledger: Ledger, { state, entries }: Logged, kind: StepKind, mine: boolean, target?: string): Pick<Outcome, 'ledger' | 'joined'> {
  const joined = mine && kind === 'do' ? joinSaves(ledger.stacks, entries) : null;
  const stacks = mine && entries.length ? push(ledger.stacks, kind, entries, joined, target) : ledger.stacks;
  return { ledger: { state, seq: ledger.seq + entries.length, stacks: forget(stacks, purgedSince(ledger.state, state)) }, joined };
}

/** The name, the color and the description of a shared board are up to the admins (F2-222). The rules of the forecast are not (F1-127). */
export const changesHead = (op: Op): boolean => op.t === 'board.set' && (op.forecast === undefined || Object.keys(op).length > 2);

function refusalOf(op: Op | null, { rights, hasContent }: Actor): OpRefusal | null {
  if (!op) return 'malformed';
  if (changesHead(op) && rights !== 'admin') return 'not-allowed';
  return op.t === 'file.add' && !hasContent(op.sha, op.size) ? 'no-content' : null;
}

const refuse = (ledger: Ledger, why: Refusal): Outcome => ({ ledger, entries: [], joined: null, refused: [], why });

function step(ledger: Ledger, batch: Extract<Batch, { target: string }>, actor: Actor, context: OpContext): Outcome {
  const action = find(ledger.stacks, batch.kind, batch.target);
  if (!action) return refuse(ledger, 'gone');
  // Whatever the reason, it will not be possible later: the next time it goes on to the one before (F1-63).
  const never = (why: Refusal): Outcome => refuse({ ...ledger, stacks: drop(ledger.stacks, batch.target) }, why);
  const planned: readonly Planned[] | 'limit' | null = takeBack(ledger.state, action, context);
  if (planned === 'limit') return refuse(ledger, 'limit');
  if (!planned) return never('changed');
  const problem = planned.map(({ op }) => refusalOf(op, actor)).find(Boolean);
  if (problem) return never(problem === 'no-content' ? 'file-gone' : 'changed');
  const logged = logOps(ledger.state, planned, infoFor(ledger, batch.id, batch.kind), context);
  return { ...settle(ledger, logged, batch.kind, true, batch.target), entries: logged.entries, refused: [] };
}

/**
 * What a batch does to a shared board: the same on the server, which decides, and in the browser of who made it, which
 * shows it at once (F2-251, F2-252).
 */
export function receive(ledger: Ledger, batch: Batch, actor: Actor): Outcome {
  if (actor.rights === 'read') return refuse(ledger, 'read-only');
  const context: OpContext = { author: actor.author, at: actor.at, shared: true };
  if (batch.kind !== 'do') return step(ledger, batch, actor, context);
  const reasons = batch.ops.map((op) => refusalOf(op, actor));
  const allowed = [...batch.ops.keys()].filter((n) => !reasons[n]);
  const logged = logOps(ledger.state, allowed.map((n) => batch.ops[n]!), infoFor(ledger, batch.id, 'do'), context);
  const refused = [
    ...reasons.flatMap((why, n) => (why ? [{ n, why }] : [])), ...logged.refused.map(({ n, why }) => ({ n: allowed[n]!, why })),
  ].sort((a, b) => a.n - b.n);
  // Saving something as it was is not an action: what could be redone still can.
  if (!logged.entries.length) return { ledger, entries: [], joined: null, refused };
  return { ...settle(ledger, logged, 'do', true), entries: logged.entries, refused };
}
