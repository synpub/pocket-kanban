import { t } from '../i18n';
import type { BoardState } from '../model/types';
import { closeFromOutside, el } from './dom';
import { iconButton } from './parts';

export interface BoardDialogContent {
  readonly element: HTMLElement;
  update(state: BoardState): unknown;
  destroy?(): void;
}

interface BoardDialogOptions {
  readonly title: string;
  readonly content: BoardDialogContent;
  /** Next to the title. */
  readonly tools?: readonly HTMLElement[];
  readonly onClose: () => void;
}

/** Something about the whole board, or about all of them, over it: it follows its changes. */
export class BoardDialog {
  readonly dialog: HTMLDialogElement;
  readonly #content: BoardDialogContent;

  constructor({ title, content, tools = [], onClose }: BoardDialogOptions) {
    const close = iconButton('close', t.buttons.close, () => this.dialog.close());
    close.autofocus = true;
    this.#content = content;
    this.dialog = el('dialog', {
      class: 'panel board-dialog', attrs: { 'aria-labelledby': 'board-dialog-title' },
      on: { close: (event) => {
        // A dialog opened on top of this one says so here too.
        if (event.target !== this.dialog) return;
        this.dialog.remove();
        content.destroy?.();
        onClose();
      } },
    }, el('div', { class: 'panel-body' },
      el('header', { class: 'panel-head' }, el('h2', { text: title, attrs: { id: 'board-dialog-title' } }), ...tools, close), content.element));
    closeFromOutside(this.dialog, () => this.dialog.close());
  }

  /** Null if there is no board yet. */
  open(state: BoardState | null): void {
    if (state) this.update(state);
    document.body.append(this.dialog);
    this.dialog.showModal();
  }

  update(state: BoardState): void {
    this.#content.update(state);
  }
}
