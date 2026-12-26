import type { LoggedOp, Planned, StepKind } from '../history/entry';
import type { Names } from '../history/names';
import type { Op } from '../model/schema';
import type { RefusedOp } from './ledger';
import type { Action } from './stacks';

/** What the server adds to an op when it is saved (F2-260). */
export interface RowEntry {
  readonly op: Op | null;
  readonly undo: readonly Op[];
  readonly names: Names;
  readonly quiet: boolean;
  readonly cards: readonly string[];
  readonly sha?: string;
}

interface Head {
  /** The number of its first op. The others follow. */
  readonly first: number;
  readonly batch: string;
  /** Null is the server itself. */
  readonly author: string | null;
  readonly at: number;
  readonly kind: StepKind;
  /** The batch that was undone, or redone. */
  readonly target?: string;
}

/** A batch in the log of a shared board. */
export interface LogRow extends Head {
  readonly entries: readonly RowEntry[];
  /** What the server skipped, for who sent it. */
  readonly refused?: readonly RefusedOp[];
}

/** A batch as it is told to those who have the board open: from its ops, they work out the rest by themselves. */
export interface NewsRow extends Head {
  readonly ops: readonly Planned[];
  /** What the server skipped, for who sent it. */
  readonly refused?: readonly RefusedOp[];
}

export const lastOf = ({ first, entries }: LogRow): number => first + entries.length - 1;

export const rowOf = (action: Action, target?: string, refused: readonly RefusedOp[] = []): LogRow => {
  const { seq: first, batch, author, at, kind } = action[0]!;
  return {
    first, batch, author, at, kind, ...(target === undefined ? {} : { target }), ...(refused.length ? { refused } : {}),
    entries: action.map(({ op, undo, names, quiet, cards, sha }) => ({ op, undo, names, quiet, cards: cards.map(([, card]) => card), ...(sha === undefined ? {} : { sha }) })),
  };
};

export const actionOf = (board: string, { first, batch, author, at, kind, entries }: LogRow): Action =>
  entries.map(({ cards, ...entry }, n): LoggedOp => ({ ...entry, board, seq: first + n, batch, author, at, kind, prev: null, cards: cards.map((card) => [board, card, first + n] as const) }));

/** Null if it must not be sent, because something in it was erased: the whole board is needed. */
export function newsOf({ entries, ...head }: LogRow): NewsRow | null {
  const ops = entries.flatMap(({ op, quiet }) => (op ? [{ op, quiet }] : []));
  return ops.length === entries.length ? { ...head, ops } : null;
}
