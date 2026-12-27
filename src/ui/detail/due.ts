import { dayOf, dueStatus, formatDay } from '../../board/dates';
import { t } from '../../i18n';
import type { BoardState, Card } from '../../model/types';
import { Calendar } from '../calendar';
import { isReading } from '../access';
import { el } from '../dom';
import { onlyToEdit, textButton } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

const STATUS = { overdue: t.card.overdue, today: t.card.dueToday, later: '' } as const;

export class Due implements Section {
  readonly element: HTMLElement;
  readonly #button: HTMLButtonElement;
  readonly #status = el('span', { class: 'due-status' });
  readonly #remove: HTMLButtonElement;
  #due: string | null = null;

  constructor(card: CardContext) {
    const save = (due: string | null): void => {
      if (due !== this.#due) void card.change(() => [{ t: 'card.set', id: card.id, due }]);
    };
    this.#button = el('button', {
      class: 'button due-button', attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', disabled: isReading() },
    });
    const calendar = new Calendar(this.#button, () => this.#due, save);
    this.#remove = onlyToEdit(textButton(t.buttons.remove, () => { save(null); this.#button.focus(); }, 'small'));
    this.element = sectionBox(t.detail.due, [], el('div', { class: 'row' }, this.#button, this.#status, this.#remove), calendar.element);
  }

  update({ cols }: BoardState, { due, col }: Card): void {
    const status = due && !cols[col]!.done ? dueStatus(due, dayOf(new Date())) : 'later';
    this.#status.textContent = STATUS[status];
    this.#status.dataset.status = status;
    this.#remove.hidden = !due;
    this.#due = due;
    this.#button.textContent = due ? formatDay(due) : isReading() ? t.labels.none : t.detail.chooseDate;
  }
}
