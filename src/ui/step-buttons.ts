import { t } from '../i18n';
import { EDITS } from './access';
import { iconButton } from './parts';

/** The buttons to undo and redo. They keep the focus also when there is nothing left to do. */
export class StepButtons {
  readonly #undo: HTMLButtonElement;
  readonly #redo: HTMLButtonElement;

  constructor(run: (kind: 'undo' | 'redo') => void) {
    this.#undo = iconButton('undo', t.buttons.undo, () => run('undo'));
    this.#redo = iconButton('redo', t.buttons.redo, () => run('redo'));
    for (const button of this.elements) button.dataset.edits = EDITS['data-edits'];
    this.#undo.title = t.undoKeys;
    this.#redo.title = t.redoKeys;
  }

  get elements(): readonly HTMLElement[] {
    return [this.#undo, this.#redo];
  }

  update(can: { readonly undo: boolean; readonly redo: boolean }): void {
    this.#undo.setAttribute('aria-disabled', String(!can.undo));
    this.#redo.setAttribute('aria-disabled', String(!can.redo));
  }
}
