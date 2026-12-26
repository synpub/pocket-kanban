import { isText, logOps, type LoggedOp } from '../history/entry';
import { emptyState } from '../model/state';
import { parseState } from '../model/state-schema';
import type { OpContext } from '../model/types';
import type { LostWhy, Pending, SharedCopy } from './copies';
import { receive, settle, type Ledger, type Outcome, type RefusedOp, type Rights } from './ledger';
import { assemble, type Piece } from './pieces';
import type { Nothing, Whole } from './protocol';
import { actionOf, type LogRow, type NewsRow } from './rows';
import { drop, forgetNames, NO_STACKS } from './stacks';

/** A shared board as this person sees it: what the server has confirmed, and what is still to be sent on top of it (F2-252). */
export interface Replica {
  readonly user: string;
  /** Null if the board has never been here. */
  readonly generation: string | null;
  readonly rights: Rights;
  readonly confirmed: Ledger;
  readonly pending: readonly Pending[];
  readonly shown: Ledger;
  /** The last ones that are no longer pending: news of them may arrive late from another tab. */
  readonly settled: readonly string[];
}

/** A pending change that has been answered. With neither `why` nor `refused`, all went well. */
export interface Settled {
  readonly pending: Pending;
  readonly why?: LostWhy;
  readonly refused?: readonly RefusedOp[];
}

export interface Followed {
  readonly replica: Replica;
  readonly settled: readonly Settled[];
}

const REMEMBERED = 500;

const predict = (ledger: Ledger, { batch, at }: Pending, author: string, rights: Rights): Outcome =>
  receive(ledger, batch, { author, at, rights, hasContent: () => true });

const rebuilt = (replica: Omit<Replica, 'shown'>): Replica =>
  ({ ...replica, shown: replica.pending.reduce((ledger, pending) => predict(ledger, pending, replica.user, replica.rights).ledger, replica.confirmed) });

export const emptyReplica = (user: string, board: string): Replica => {
  const confirmed: Ledger = { state: emptyState(board), seq: 0, stacks: NO_STACKS };
  return { user, generation: null, rights: 'read', confirmed, pending: [], shown: confirmed, settled: [] };
};

/** From what was saved. `settled` are those already answered, whatever the saved ones say. */
export function replicaOf({ user, generation, rights, seq, state, stacks }: SharedCopy, pending: readonly Pending[], settled: readonly string[] = []): Replica {
  const waiting = pending.filter(({ batch }) => !settled.includes(batch.id));
  return rebuilt({ user, generation, rights, confirmed: { state, seq, stacks }, pending: waiting, settled });
}

/** What this change would do. Nothing is sent, or even remembered, until it is added. */
export const attempt = (replica: Replica, pending: Pending): Outcome => predict(replica.shown, pending, replica.user, replica.rights);

/** Whether it can be done already, without what is waiting before it. */
export function isFree(replica: Replica, pending: Pending): boolean {
  const { entries, refused } = predict(replica.confirmed, pending, replica.user, replica.rights);
  return entries.length > 0 && !refused.length;
}

/** Adds changes made here, or in another tab. */
export function add(replica: Replica, more: readonly Pending[]): Replica {
  const known = new Set([...replica.settled, ...replica.pending.map(({ batch }) => batch.id)]);
  const fresh = more.filter(({ batch }) => !known.has(batch.id));
  if (!fresh.length) return replica;
  const last = replica.pending.at(-1)?.n ?? 0;
  if (fresh.some(({ n }) => n <= last)) return rebuilt({ ...replica, pending: [...replica.pending, ...fresh].toSorted((a, b) => a.n - b.n) });
  // The usual case: one more after the others.
  const shown = fresh.reduce((ledger, pending) => predict(ledger, pending, replica.user, replica.rights).ledger, replica.shown);
  return { ...replica, pending: [...replica.pending, ...fresh], shown };
}

type Answers = ReadonlyMap<string, Omit<Settled, 'pending'>>;

/** Takes away from what is pending what has been answered. */
function withAnswers(replica: Omit<Replica, 'shown'>, answers: Answers): Followed {
  const settled = replica.pending.flatMap((pending): Settled[] => (answers.has(pending.batch.id) ? [{ ...answers.get(pending.batch.id), pending }] : []));
  const pending = settled.length ? replica.pending.filter(({ batch }) => !answers.has(batch.id)) : replica.pending;
  return { replica: rebuilt({ ...replica, pending, settled: [...replica.settled, ...answers.keys()].slice(-REMEMBERED) }), settled };
}

const erasedIn = (entries: readonly LoggedOp[]): ReadonlySet<string> => new Set(entries.flatMap(({ op }) => (op?.t === 'person.erase' ? [op.id] : [])));

/** Null if the server has done something else than what would happen here. */
function follow(ledger: Ledger, row: NewsRow, user: string): Ledger | null {
  const { batch, author, at, kind, target, ops } = row;
  const context: OpContext = { author, at, shared: true };
  // A save that was then joined to the next one, which is about to arrive: it is joined here too, and not left out.
  const isSave = kind === 'do' && ops.length === 1 && isText(ops[0]!.op);
  const logged = logOps(ledger.state, isSave ? ops.map(({ op }) => op) : ops, { board: ledger.state.id, seq: ledger.seq, batch, kind, prev: null }, context);
  if (logged.entries.length !== ops.length) return null;
  const after = settle(ledger, logged, kind, author === user, target).ledger;
  return { ...after, stacks: forgetNames(after.stacks, erasedIn(logged.entries)) };
}

/** Applies what others, and this person, have done. Null if something is missing in between: it must be asked again (F2-256). */
export function receiveRows(replica: Replica, rows: readonly NewsRow[]): Followed | null {
  let confirmed = replica.confirmed;
  const answers = new Map<string, Omit<Settled, 'pending'>>();
  for (const row of rows) {
    if (row.first + row.ops.length - 1 > confirmed.seq) {
      const next = row.first === confirmed.seq + 1 ? follow(confirmed, row, replica.user) : null;
      if (!next) return null;
      confirmed = next;
    }
    answers.set(row.batch, row.refused ? { refused: row.refused } : {});
  }
  return withAnswers({ ...replica, confirmed }, answers);
}

/** What was to be undone, or redone, will never be. */
const NEVER: ReadonlySet<string> = new Set(['changed', 'gone', 'file-gone']);

/** A change that did nothing. If the server is full it stays, and will be sent again later (F2-275). */
export function receiveNothing(replica: Replica, { batch, why, refused }: Nothing): Followed {
  if (why === 'full') return { replica, settled: [] };
  const found = replica.pending.find((pending) => pending.batch.id === batch)?.batch;
  // As the server did: the next time it goes on to the one before.
  const passed = found && found.kind !== 'do' && why !== undefined && NEVER.has(why) ? found.target : null;
  const confirmed = passed === null ? replica.confirmed : { ...replica.confirmed, stacks: drop(replica.confirmed.stacks, passed) };
  return withAnswers({ ...replica, confirmed }, new Map([[batch, { ...(why ? { why } : {}), ...(refused ? { refused } : {}) }]]));
}

/** Takes the whole board in place of the one that was here. Null if it is damaged. */
export function receiveWhole(replica: Replica, { generation, rights, seq, arrived, undo, redo }: Whole, pieces: readonly Piece[]): Followed | null {
  const { id } = replica.confirmed.state;
  let state;
  try {
    state = parseState(assemble(id, pieces));
  } catch {
    return null;
  }
  if (!state || state.id !== id) return null;
  const actions = (rows: readonly LogRow[]) => rows.map((row) => actionOf(id, row));
  const confirmed: Ledger = { state, seq, stacks: { undo: actions(undo), redo: actions(redo) } };
  return withAnswers({ ...replica, generation, rights, confirmed }, new Map(arrived.map(({ batch, refused }) => [batch, refused ? { refused } : {}])));
}

export const withRights = (replica: Replica, rights: Rights): Replica => (replica.rights === rights ? replica : rebuilt({ ...replica, rights }));
