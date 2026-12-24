import { iconButton } from './parts';

/** The buttons to undo and redo. They keep the focus also when there is nothing left to do. */
export class StepButtons {
  readonly #undo: HTMLButtonElement;
  readonly #redo: HTMLButtonElement;

  constructor(run: (kind: 'undo' | 'redo') => void) {
    this.#undo = iconButton('undo', 'Undo', () => run('undo'));
    this.#redo = iconButton('redo', 'Redo', () => run('redo'));
    this.#undo.title = 'Undo (Ctrl+Z, ⌘Z)';
    this.#redo.title = 'Redo (Ctrl+Shift+Z, ⌘⇧Z)';
  }

  get elements(): readonly HTMLElement[] {
    return [this.#undo, this.#redo];
  }

  update(can: { readonly undo: boolean; readonly redo: boolean }): void {
    this.#undo.setAttribute('aria-disabled', String(!can.undo));
    this.#redo.setAttribute('aria-disabled', String(!can.redo));
  }
}
