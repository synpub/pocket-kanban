import { countFilters, currentFilter, NO_FILTER, NONE, toggleFilter, type Filter, type FilterGroup } from '../board/filter';
import type { BoardState, Color } from '../model/types';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { iconButton, labelChip, searchField, textButton, toolButton } from './parts';

interface Choice {
  readonly id: string;
  readonly name: string;
  readonly color?: Color;
}

const DUE: readonly Choice[] = [
  { id: 'overdue', name: 'Overdue' }, { id: 'today', name: 'Due today' }, { id: 'week', name: 'Within 7 days' }, { id: 'month', name: 'Within 30 days' },
  { id: NONE, name: 'No due date' },
];
const STATE: readonly Choice[] = [{ id: 'open', name: 'Not completed' }, { id: 'done', name: 'Completed' }];

const byName = (items: Readonly<Record<string, Choice>>): readonly Choice[] => Object.values(items).toSorted((a, b) => a.name.localeCompare(b.name));

const choicesOf = ({ people, labels }: BoardState): Readonly<Record<FilterGroup, readonly Choice[]>> => ({
  people: [{ id: NONE, name: 'Nobody' }, ...byName(people)], due: DUE, labels: [{ id: NONE, name: 'No label' }, ...byName(labels)], state: STATE,
});

/** The button in the bar of the board with its filters, and the box where they are chosen. The board stays in sight, and follows at once. */
export class FilterBox {
  readonly element: HTMLElement;
  readonly #onChange: (filter: Filter) => void;
  readonly #button: HTMLButtonElement;
  readonly #count = el('span', { class: 'on' });
  readonly #clear = iconButton('close', 'Clear filters', () => this.clear());
  readonly #clearInside = textButton('Clear filters', () => { this.clear(); this.#text.focus(); }, 'small');
  readonly #text = searchField('Search titles and descriptions', {
    input: () => this.#change({ ...this.#filter, text: this.#text.value }),
    // Everything is already there: Enter goes to see it.
    keydown: (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      // It would also press the button that gets the focus back.
      event.preventDefault();
      this.close();
    },
  });
  readonly #box: HTMLElement;
  readonly #groups: Readonly<Record<FilterGroup, KeyedList<Choice>>>;
  #filter = NO_FILTER;
  #state: BoardState | null = null;

  constructor(onChange: (filter: Filter) => void) {
    this.#onChange = onChange;
    const group = (name: FilterGroup): KeyedList<Choice> => new KeyedList(el('ul', { class: 'choices' }), (choice) => this.#view(name, choice), () => this.#text);
    this.#groups = { people: group('people'), due: group('due'), labels: group('labels'), state: group('state') };
    const part = (title: string, name: FilterGroup): HTMLElement => el('fieldset', {}, el('legend', { text: title }), this.#groups[name].element);
    this.#box = el('div', { class: 'filters', attrs: { id: 'filters', popover: 'auto', role: 'dialog', 'aria-label': 'Filters' }, on: {
      beforetoggle: (event) => { if ((event as ToggleEvent).newState === 'open') this.#draw(); },
    } }, this.#text,
      el('div', { class: 'filter-groups' }, part('Assigned to', 'people'), part('Due date', 'due'), part('Label', 'labels'), part('Column', 'state')), this.#clearInside);
    this.#button = toolButton('filter', 'Filter', () => undefined);
    this.#button.setAttribute('popovertarget', 'filters');
    this.#button.classList.add('filter-button');
    this.#button.title = 'Filter the cards (F)';
    this.#button.append(this.#count);
    this.element = el('div', { class: 'filter-tools' }, this.#button, this.#clear, this.#box);
  }

  open(): void {
    if (!this.#box.matches(':popover-open')) this.#box.showPopover();
  }

  close(): void {
    this.#box.hidePopover();
  }

  clear(): void {
    // The button is about to go.
    if (document.activeElement === this.#clear) this.#button.focus();
    this.#text.value = '';
    this.#change(NO_FILTER);
  }

  update(state: BoardState, filter: Filter): void {
    this.#state = state;
    this.#filter = currentFilter(state, filter);
    const count = countFilters(this.#filter);
    // While typing, it is this one that knows better.
    if (this.#text.value !== filter.text && document.activeElement !== this.#text) this.#text.value = filter.text;
    this.#count.hidden = !count;
    this.#count.replaceChildren(String(count), el('span', { class: 'visually-hidden', text: ' on' }));
    this.#clear.hidden = !count;
    this.#clearInside.disabled = !count;
    if (this.#box.matches(':popover-open')) this.#draw();
  }

  #draw(): void {
    const choices = choicesOf(this.#state!);
    for (const name of Object.keys(this.#groups) as FilterGroup[]) this.#groups[name].render(choices[name]);
  }

  #change(filter: Filter): void {
    this.#filter = filter;
    this.#onChange(filter);
  }

  #view(group: FilterGroup, { id }: Choice): ItemView<Choice> {
    const box = el('input', { attrs: { type: 'checkbox' }, on: { change: () => this.#change(toggleFilter(this.#filter, group, id, box.checked)) } });
    const name = el('span');
    return {
      element: el('li', {}, el('label', {}, box, name)),
      update: (choice) => {
        box.checked = (this.#filter[group] as readonly string[]).includes(id);
        name.replaceChildren(choice.color ? labelChip({ name: choice.name, color: choice.color }) : choice.name);
      },
    };
  }
}
