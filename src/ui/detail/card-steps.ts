import { cardOfTrail, stepOn, type Trail } from '../../board/trail';
import { t } from '../../i18n';
import { isOnBoard } from '../../model/select';
import type { BoardState } from '../../model/types';
import { el } from '../dom';
import { iconButton } from '../parts';

type Way = -1 | 1;

/** Goes back and forward through the cards opened one from another (F1-103). Shown only when there is more than one. */
export class CardSteps {
  readonly element: HTMLElement;
  readonly #trail: Trail;
  readonly #buttons: ReadonlyMap<Way, HTMLButtonElement>;
  #to: ReadonlyMap<Way, Trail | null> = new Map();

  constructor(trail: Trail, go: (trail: Trail, by: Way) => void) {
    this.#trail = trail;
    const button = (by: Way): HTMLButtonElement => iconButton(by < 0 ? 'left' : 'right', '', () => {
      const to = this.#to.get(by);
      if (to) go(to, by);
    });
    this.#buttons = new Map([[-1, button(-1)], [1, button(1)]]);
    this.element = el('div', { class: 'card-steps', attrs: { role: 'group', 'aria-label': t.detail.visited, hidden: trail.cards.length < 2 } }, ...this.#buttons.values());
  }

  update(state: BoardState): void {
    this.#to = new Map([...this.#buttons.keys()].map((by) => [by, stepOn(this.#trail, by, (card) => isOnBoard(state, card))]));
    for (const [by, button] of this.#buttons) {
      const to = this.#to.get(by);
      const title = to && state.cards[cardOfTrail(to)]!.title;
      const label = (by < 0 ? t.detail.back : t.detail.forward)(title || undefined);
      button.setAttribute('aria-disabled', String(!to));
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }

  /** On the button that was pressed or, if it leads nowhere any more, on the other one. */
  focus(by: Way): void {
    this.#buttons.get(this.#to.get(by) ? by : by < 0 ? 1 : -1)!.focus();
  }
}
