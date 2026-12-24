import { parseOp, type Op, type OpType } from '../model/schema';
import type { BoardState, OpContext } from '../model/types';
import { boardHandlers } from './board';
import { cardHandlers } from './cards';
import type { Handlers, Outcome, Rejection } from './common';
import { detailHandlers } from './details';
import { peopleHandlers } from './people';

export type { Rejection } from './common';

export type Result =
  | { readonly ok: true; readonly state: BoardState; readonly op: Op }
  | { readonly ok: false; readonly state: BoardState; readonly reason: Rejection };

const HANDLERS: Handlers<OpType> = { ...boardHandlers, ...cardHandlers, ...detailHandlers, ...peopleHandlers };

/**
 * Applies one op, which may come from anywhere: it is checked here, and nowhere else.
 * The outcome depends only on the arguments, so that all the members of a board agree on it.
 */
export function tryApply(state: BoardState, input: unknown, context: OpContext): Result {
  const op = parseOp(input);
  if (!op) return { ok: false, state, reason: 'malformed' };
  // TypeScript cannot follow that the handler found under op.t takes exactly this op.
  const handle = HANDLERS[op.t] as (state: BoardState, op: Op, context: OpContext) => Outcome;
  const outcome = handle(state, op, context);
  return typeof outcome === 'string' ? { ok: false, state, reason: outcome } : { ok: true, state: outcome, op };
}

/** An op that is not valid leaves the board as it is. */
export const apply = (state: BoardState, input: unknown, context: OpContext): BoardState =>
  tryApply(state, input, context).state;
