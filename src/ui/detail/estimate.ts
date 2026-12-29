import { duration, offered } from '../../board/estimates';
import { t } from '../../i18n';
import type { BoardState, Card } from '../../model/types';
import { isReading } from '../access';
import { el } from '../dom';
import { hint, onlyToEdit } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

/** How long the card should take: one of the times that its board offers (F1-120). */
export class Estimate implements Section {
  readonly element: HTMLElement;
  readonly #choice: HTMLSelectElement;
  readonly #text = el('p');
  readonly #over = el('p', { class: 'hint estimate-over' });
  #estimate: number | null = null;
  /** What the options were made from. */
  #made = '';

  constructor(card: CardContext) {
    this.#choice = el('select', { attrs: { 'aria-label': t.estimates.title }, on: { change: () => {
      const estimate = Number(this.#choice.value) || null;
      void card.change(() => [{ t: 'card.set', id: card.id, estimate }]).then((saved) => { if (!saved) this.#show(); });
    } } });
    this.element = sectionBox(t.estimates.title, [], el('div', { class: 'row' }, isReading() ? this.#text : this.#choice), this.#over, onlyToEdit(hint(t.estimates.hint)));
  }

  update({ forecast }: BoardState, { estimate }: Card): void {
    const { step, max, estimate: usual } = forecast;
    this.#estimate = estimate;
    this.#text.textContent = estimate === null ? t.labels.none : duration(estimate);
    this.#over.textContent = t.estimates.over(duration(max));
    this.#over.hidden = estimate === null || estimate <= max;
    const times = offered(forecast);
    // One that is no longer offered stays as it is, until it is changed.
    const all = estimate === null || times.includes(estimate) ? times : [...times, estimate].toSorted((a, b) => a - b);
    const made = `${usual} ${step} ${all.join()}`;
    if (made !== this.#made) {
      this.#choice.replaceChildren(
        el('option', { text: t.estimates.none(duration(usual)), attrs: { value: '' } }),
        ...all.map((minutes) => el('option', { text: duration(minutes), attrs: { value: minutes } })));
      this.#made = made;
    }
    this.#show();
  }

  #show(): void {
    this.#choice.value = String(this.#estimate ?? '');
  }
}
