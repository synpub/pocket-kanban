import { KanbanError } from '../errors';
import type { LoggedOp } from '../history/entry';
import type { Pending } from './copies';
import { MESSAGE, weightOf, WORK } from './protocol';
import { attempt, type Replica } from './replica';

/** What a change would do, before it is written down. Throws if it cannot be done, or could never be sent. */
export function mustBePossible(replica: Replica, change: Omit<Pending, 'n'>): readonly LoggedOp[] {
  const { entries, refused, why } = attempt(replica, { ...change, n: 0 });
  const [problem] = refused;
  if (why === 'read-only') throw new KanbanError('read-only');
  if (problem || why) throw new KanbanError(problem?.why === 'limit' ? 'limit' : 'invalid-op', { cause: problem?.why ?? why });
  const ops = change.batch.kind === 'do' ? change.batch.ops : [];
  if (entries.length && (JSON.stringify(ops).length > MESSAGE - 1_000 || weightOf(change.batch) > WORK)) throw new KanbanError('limit');
  return entries;
}
