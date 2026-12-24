import { dayOf, dueStatus } from '../../board/dates';
import type { BoardState, Card } from '../../model/types';
import { el } from '../dom';
import { textButton } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

const STATUS = { overdue: 'Overdue', today: 'Due today', later: '' } as const;

export class Due implements Section {
  readonly element: HTMLElement;
  readonly #input: HTMLInputElement;
  readonly #status = el('span', { class: 'due-status' });
  readonly #remove: HTMLButtonElement;
  #due: string | null = null;

  constructor(card: CardContext) {
    const save = (due: string | null): void => {
      if (due !== this.#due) void card.change(() => [{ t: 'card.set', id: card.id, due }]).then((saved) => { if (!saved) this.#show(); });
    };
    this.#input = el('input', {
      // While a year is being typed the date is complete but wrong, as in 0020: it is below the minimum.
      attrs: { type: 'date', min: '1900-01-01', max: '9999-12-31', 'aria-label': 'Due date' },
      on: {
        change: () => { if (this.#input.value && this.#input.validity.valid) save(this.#input.value); },
        blur: () => {
          if (!this.#input.value && !this.#input.validity.badInput) save(null);
          else if (!this.#input.validity.valid) this.#show();
        },
      },
    });
    this.#remove = textButton('Remove', () => { save(null); this.#input.focus(); }, 'small');
    this.element = sectionBox('Due date', [], el('div', { class: 'row' }, this.#input, this.#status, this.#remove));
  }

  update({ cols }: BoardState, { due, col }: Card): void {
    const status = due && !cols[col]!.done ? dueStatus(due, dayOf(new Date())) : 'later';
    this.#status.textContent = STATUS[status];
    this.#status.dataset.status = status;
    this.#remove.hidden = !due;
    if (due === this.#due) return;
    this.#due = due;
    this.#show();
  }

  #show(): void {
    this.#input.value = '';
    this.#input.value = this.#due ?? '';
  }
}
