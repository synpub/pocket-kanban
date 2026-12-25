import { NO_FILTER, type Filter, type FilterCounts, toggleFilter } from '../board/filter';
import type { BoardState } from '../model/types';
import { el } from './dom';
import { activeChoices, faceOf, type ActiveChoice } from './filter-choices';
import { icon } from './icons';
import { KeyedList, type ItemView } from './keyed';
import { plural, textButton } from './parts';

export const cardsShown = ({ shown, total }: FilterCounts): string => (total && !shown ? 'No card matches' : `${shown} of ${plural(total, 'card')}`);

interface ActiveFiltersOptions {
  readonly change: (filter: Filter) => void;
  readonly clear: () => void;
  /** Gets the focus when nothing is left here. */
  readonly button: HTMLElement;
}

/** Above the board, when some cards are hidden: why, and how to have them back one filter at a time. */
export class ActiveFilters {
  readonly element: HTMLElement;
  readonly #count = el('strong');
  readonly #list: KeyedList<ActiveChoice>;
  readonly #change: (filter: Filter) => void;
  #filter = NO_FILTER;
  /** The place of the last one removed: the focus goes to the one that takes it. */
  #place = 0;

  constructor({ change, clear, button }: ActiveFiltersOptions) {
    this.#change = change;
    this.#list = new KeyedList(el('ul'), (choice) => this.#view(choice), () => {
      const left = this.#list.element.querySelectorAll('button');
      return left[Math.min(this.#place, left.length - 1)] ?? button;
    });
    this.element = el('div', { class: 'active-filters', attrs: { role: 'region', 'aria-label': 'Active filters', hidden: true } },
      icon('filter'), this.#count, this.#list.element, textButton('Clear filters', () => { clear(); button.focus(); }, 'small'));
  }

  update(state: BoardState, filter: Filter, counts: FilterCounts): void {
    this.#filter = filter;
    const active = activeChoices(state, filter);
    this.#count.textContent = cardsShown(counts);
    this.#list.render(active);
    this.element.hidden = !active.length;
  }

  #view({ group, choice }: ActiveChoice): ItemView<ActiveChoice> {
    const button = el('button', { class: 'pill', attrs: { type: 'button' }, on: {
      click: () => {
        this.#place = [...this.#list.element.querySelectorAll('button')].indexOf(button);
        this.#change(group === 'text' ? { ...this.#filter, text: '' } : toggleFilter(this.#filter, group, choice, false));
      },
    } });
    return {
      element: el('li', {}, button),
      update: (now) => {
        button.replaceChildren(...faceOf(now), icon('close'));
        button.title = `Remove the filter ${now.name}`;
        button.setAttribute('aria-label', button.title);
      },
    };
  }
}
