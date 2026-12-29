import { duration } from '../board/estimates';
import type { Group } from '../board/forecast';
import { t } from '../i18n';
import { adopt, el, reconcile } from './dom';
import type { ForecastRow, RowContext } from './forecast-row';
import { icon } from './icons';
import { personName } from './names';
import { personBadge } from './parts';

/** The cards of a person. Closed, their bars are together on the row of the name. */
export class ForecastGroup {
  readonly #who = el('span', { class: 'forecast-who' });
  readonly #badge = el('span', { class: 'forecast-badge', attrs: { 'aria-hidden': 'true' } });
  readonly #sum = el('span', { class: 'hint' });
  readonly #button: HTMLButtonElement;
  readonly #track = el('div', { class: 'track' });
  readonly #rows = el('ul', { class: 'forecast-rows' });
  readonly element: HTMLElement;

  constructor(onToggle: () => void) {
    this.#button = el('button', { class: 'forecast-toggle', attrs: { type: 'button' }, on: { click: onToggle } }, icon('chevron'), this.#badge, el('span', { class: 'forecast-names' }, this.#who, this.#sum));
    this.element = el('section', { class: 'forecast-group' }, el('div', { class: 'forecast-row forecast-head-row' }, el('div', { class: 'forecast-side' }, this.#button), this.#track), this.#rows);
  }

  /** To call on every group before updating them: a card may come from one that is updated earlier. */
  adopt(rows: readonly ForecastRow[], closed: boolean): void {
    adopt(this.#rows, rows.map(({ element }) => element));
    if (closed) adopt(this.#track, rows.map(({ bar }) => bar));
    else for (const row of rows) row.takeBar();
  }

  /** `rows` are those shown. */
  update({ person, cards }: Group, rows: readonly ForecastRow[], closed: boolean, { state, time }: RowContext): void {
    const who = person === null ? null : state.people[person]!;
    const name = who ? personName(who) : t.forecast.nobody;
    this.element.setAttribute('aria-label', name);
    this.#badge.replaceChildren(who ? personBadge(who) : icon('nobody'));
    this.#who.textContent = name;
    this.#sum.textContent = t.forecast.group(cards.length, duration(cards.reduce((sum, { start, end }) => sum + end - start, 0), 'narrow', time.length));
    this.#button.setAttribute('aria-expanded', String(!closed));
    this.element.classList.toggle('closed', closed);
    this.#rows.hidden = closed;
    reconcile(this.#track, closed ? rows.map(({ bar }) => bar) : []);
    reconcile(this.#rows, rows.map(({ element }) => element));
  }
}
