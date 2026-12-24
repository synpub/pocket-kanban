import { describe } from '../history/describe';
import type { StepResult } from '../storage/steps';

/** What to say after an undo or a redo. */
export function stepMessage(kind: 'undo' | 'redo', { outcome, action, board }: StepResult): string {
  const verb = kind === 'undo' ? 'undone' : 'redone';
  const last = action.findLast((entry) => entry.op && !entry.quiet);
  const what = last ? describe(last, board.state).text : 'the last action';
  switch (outcome) {
    case 'nothing': return `There is nothing to ${kind}.`;
    case 'later': return `Something else was done since. Use ${kind === 'undo' ? 'Undo' : 'Redo'} to go one step at a time.`;
    case 'changed': return kind === 'undo' ? `Not undone, because it was changed since: ${what}.` : 'Not redone, because it was changed since.';
    case 'file-gone': return `Not ${verb}: the file was removed more than 30 days ago, and its content is gone.`;
    case 'done': {
      const added = kind === 'undo' && (last?.op?.t === 'card.add' || last?.op?.t === 'col.add');
      return `${kind === 'undo' ? 'Undone' : 'Redone'}: ${what}.${added ? ' It is now in the archive.' : ''}`;
    }
  }
}
