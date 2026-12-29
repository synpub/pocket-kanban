import { t } from '../../i18n';
import type { Column } from '../../model/types';
import { isReading } from '../access';
import { el } from '../dom';
import { icon } from '../icons';
import { openMenu } from '../menu';

/** The column of the card: a button with its name, and a menu to move it elsewhere. */
export class ColumnChoice {
  readonly element: HTMLButtonElement;
  readonly #name = el('span');
  #columns: readonly Column[] = [];
  #current = '';

  constructor(onMove: (col: string) => void) {
    this.element = el('button', {
      class: 'column-choice', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', disabled: isReading() },
      on: {
        click: () => openMenu(this.element, t.detail.move, this.#columns.map(({ id, name }) => ({
          label: name, radio: true, checked: id === this.#current, run: () => { if (id !== this.#current) onMove(id); },
        }))),
      },
    }, el('span', { class: 'column-choice-label', text: t.detail.column }), ' ', this.#name, icon('chevron'));
  }

  update(columns: readonly Column[], current: string): void {
    this.#columns = columns;
    this.#current = current;
    const { name = '', done = false, unplanned = false } = columns.find(({ id }) => id === current) ?? {};
    this.#name.replaceChildren(name, ...(done ? [icon('check')] : unplanned ? [icon('noDay')] : []));
  }
}
