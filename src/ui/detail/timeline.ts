import { t } from '../../i18n';
import type { BoardState, Card } from '../../model/types';
import { HistoryList } from '../history-list';
import { sectionBox, type CardContext, type Section } from './section';

/** Everything that happened to the card, from the last change. */
export class Timeline implements Section {
  readonly element: HTMLElement;
  readonly #list: HistoryList;
  #shown: Card | null = null;

  constructor(card: CardContext) {
    this.#list = new HistoryList(t.detail.noChanges, card.id);
    this.element = sectionBox(t.detail.timeline, [], this.#list.element);
  }

  update(state: BoardState, card: Card): void {
    // The same object as long as nothing in it changes.
    if (card === this.#shown) return;
    this.#shown = card;
    void this.#list.update(state);
  }
}
