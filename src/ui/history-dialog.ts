import type { BoardState } from '../model/types';
import { closeFromOutside, el } from './dom';
import { HistoryList } from './history-list';
import { iconButton } from './parts';
import type { StepButtons } from './step-buttons';

/** The history of the whole board, over it. */
export class HistoryDialog {
  readonly dialog: HTMLDialogElement;
  readonly #list = new HistoryList('Nothing has been done yet.');

  constructor(readonly buttons: StepButtons, onClose: () => void) {
    const close = iconButton('close', 'Close', () => this.dialog.close());
    close.autofocus = true;
    this.dialog = el('dialog', {
      class: 'panel history-panel', attrs: { 'aria-labelledby': 'history-title' },
      on: { close: () => { this.dialog.remove(); onClose(); } },
    }, el('div', { class: 'panel-body' },
      el('header', { class: 'panel-head' }, el('h2', { text: 'History', attrs: { id: 'history-title' } }), ...buttons.elements, close),
      this.#list.element));
    closeFromOutside(this.dialog, () => this.dialog.close());
  }

  open(state: BoardState): void {
    this.update(state);
    document.body.append(this.dialog);
    this.dialog.showModal();
  }

  update(state: BoardState): void {
    void this.#list.update(state);
  }
}
