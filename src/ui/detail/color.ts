import { t } from '../../i18n';
import { COLORS } from '../../model/limits';
import type { BoardState, Card, Color } from '../../model/types';
import { isReading } from '../access';
import { el } from '../dom';
import { swatch } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

const GROUP = 'card-color';
/** With the arrows, a color is chosen by going through the others: they are not all changes. */
const PAUSE = 300;

/** The color of the card: its stripe on the board, and its note on the whiteboards. */
export class CardColor implements Section {
  readonly element: HTMLElement;
  /** For who can only read the board: its name, on it. */
  readonly #name = el('span', { class: 'label' });
  readonly #none = el('span', { class: 'none', text: t.detail.noColor });
  /** The first one is none. */
  readonly #choices: readonly HTMLInputElement[];
  readonly #card: CardContext;
  #color: Color | null = null;
  /** Chosen, and not saved yet. */
  #next: { readonly color: Color | null; readonly timer: number } | null = null;

  constructor(card: CardContext) {
    this.#card = card;
    const save = (color: Color | null): void => {
      clearTimeout(this.#next?.timer);
      this.#next = { color, timer: window.setTimeout(() => this.flush(), PAUSE) };
    };
    const none = el('input', {
      class: 'swatch none', attrs: { type: 'radio', name: GROUP, value: '', 'aria-label': t.detail.noColor, title: t.detail.noColor }, on: { change: () => save(null) },
    });
    this.#choices = [none, ...COLORS.map((color) => swatch(GROUP, color, () => save(color)))];
    const choices = el('div', { class: 'swatches', attrs: { role: 'radiogroup', 'aria-label': t.detail.color } }, ...this.#choices);
    this.element = sectionBox(t.detail.color, [], ...(isReading() ? [el('div', {}, this.#none, this.#name)] : [choices]));
  }

  update(_: BoardState, { color }: Card): void {
    this.#color = color;
    if (!this.#next) this.#show(color);
  }

  flush(): void {
    if (!this.#next) return;
    const { color, timer } = this.#next;
    clearTimeout(timer);
    this.#next = null;
    if (color === this.#color) return;
    void this.#card.change(() => [{ t: 'card.set', id: this.#card.id, color }]).then((saved) => { if (!saved) this.#show(this.#color); });
  }

  destroy(): void {
    clearTimeout(this.#next?.timer);
  }

  #show(color: Color | null): void {
    for (const input of this.#choices) input.checked = input.value === (color ?? '');
    this.#none.hidden = color !== null;
    this.#name.hidden = color === null;
    if (color === null) return;
    this.#name.dataset.color = color;
    this.#name.textContent = t.colors[color];
  }
}
