import { reuseEqual } from '../board/reuse';
import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import type { BoardState, OpContext } from '../model/types';
import { tryApply } from '../reducer';
import type { LoggedOp, Planned } from './entry';

/** Whether what the op did is still there, untouched: doing it again would change nothing. */
function stillDone(now: BoardState, op: Op, context: OpContext): boolean {
  if (op.t === 'comment.set') return now.cards[op.card]?.comments.find(({ id }) => id === op.id)?.text === op.text;
  const result = tryApply(now, op, context);
  if (op.t.endsWith('.add') || op.t === 'comment.restore') return !result.ok && result.reason === 'duplicate';
  if (op.t.endsWith('.remove')) return !result.ok && result.reason === 'missing';
  return result.ok && reuseEqual(now, result.state) === now;
}

/** Not if it would take away, or hide, what somebody has done since. */
function harmless(now: BoardState, op: Op): boolean {
  const cards = Object.values(now.cards);
  switch (op.t) {
    case 'label.remove': return !cards.some((card) => card.labels.includes(op.id));
    case 'person.remove': return !cards.some((card) => card.people.includes(op.id));
    case 'list.remove': return !now.cards[op.card]?.checks.some((check) => check.list === op.id);
    case 'card.move': {
      const to = now.cols[op.col];
      const card = now.cards[op.id];
      // In the archive already, or in a column that is: nothing leaves the board.
      return to !== undefined && (!to.archived || card?.archived === true || now.cols[card?.col ?? '']?.archived === true);
    }
    default: return true;
  }
}

/**
 * The ops that take back an action, given the board as it is now. Null if something it did has
 * been changed since: that change must not be lost.
 */
export function takeBack(state: BoardState, action: readonly LoggedOp[], context: OpContext): readonly Planned[] | null {
  let now = state;
  const planned: Planned[] = [];
  for (const { op, undo, quiet } of action.toReversed()) {
    if (!op || !undo.length) continue;
    if (!stillDone(now, op, context)) return null;
    for (const [n, back] of undo.entries()) {
      if (!harmless(now, back)) return null;
      const result = tryApply(now, back, context);
      if (!result.ok && result.reason === 'limit') throw new KanbanError('limit');
      if (!result.ok) return null;
      now = result.state;
      // The items of a checklist come back with it.
      planned.push({ op: back, quiet: quiet || (n > 0 && back.t.startsWith('check.')) });
    }
  }
  return planned;
}
