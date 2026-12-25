import { describe } from '../history/describe';
import { t } from '../i18n';
import type { StepResult } from '../storage/steps';

/** What to say after an undo or a redo. */
export function stepMessage(kind: 'undo' | 'redo', { outcome, action, board }: StepResult): string {
  const last = action.findLast((entry) => entry.op && !entry.quiet);
  const what = last ? describe(last, board.state).text : t.step.lastAction;
  switch (outcome) {
    case 'nothing': return t.step.nothing[kind];
    case 'later': return t.step.later[kind];
    case 'changed': return kind === 'undo' ? t.step.changed(what) : t.step.changedRedo;
    case 'file-gone': return t.step.fileGone[kind];
    case 'done': {
      if (kind === 'redo') return t.step.redone(what);
      const added = last?.op?.t === 'card.add' || last?.op?.t === 'col.add';
      return t.step.undone(what) + (added ? ` ${t.step.nowArchived}` : '');
    }
  }
}
