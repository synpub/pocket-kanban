import { parseOp, type Op, type OpType } from '../model/schema';
import type { BoardState, OpContext } from '../model/types';
import { jsonLength } from '../model/json-length';
import { LIMITS } from '../model/limits';
import { boardHandlers } from './board';
import { cardHandlers } from './cards';
import type { Handlers, Outcome, Rejection } from './common';
import { detailHandlers } from './details';
import { peopleHandlers } from './people';
import { whiteboardHandlers } from './whiteboards';

export type { Rejection } from './common';

export type Result =
  | { readonly ok: true; readonly state: BoardState; readonly op: Op }
  | { readonly ok: false; readonly state: BoardState; readonly reason: Rejection };

const HANDLERS: Handlers<OpType> = { ...boardHandlers, ...cardHandlers, ...detailHandlers, ...peopleHandlers, ...whiteboardHandlers };

const weight = (state: BoardState, id: string): number => (state.cards[id] ? jsonLength(state.cards[id]) : 0);

/** On a shared board a card has to fit in the database of the server. One that is too big can still become smaller. */
function tooBig(before: BoardState, after: BoardState, op: Op): boolean {
  // These make it no longer, or only a little.
  if (op.t === 'card.move' || op.t === 'card.archive' || op.t === 'card.restore') return false;
  const id = 'card' in op ? op.card : 'id' in op ? op.id : '';
  if (before.cards[id] === after.cards[id]) return false;
  const now = weight(after, id);
  return now > LIMITS.sharedCard && now > weight(before, id);
}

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
  if (typeof outcome === 'string') return { ok: false, state, reason: outcome };
  return context.shared && tooBig(state, outcome, op) ? { ok: false, state, reason: 'limit' } : { ok: true, state: outcome, op };
}

/** An op that is not valid leaves the board as it is. */
export const apply = (state: BoardState, input: unknown, context: OpContext): BoardState =>
  tryApply(state, input, context).state;
