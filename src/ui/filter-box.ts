import { dayOf } from '../board/dates';
import { countCards, countFilters, currentFilter, NO_FILTER, toggleFilter, type Filter, type FilterCounts, type FilterGroup } from '../board/filter';
import { t } from '../i18n';
import type { BoardState } from '../model/types';
import { ActiveFilters } from './active-filters';
import { el } from './dom';
import { choicesOf, faceOf, type Choice } from './filter-choices';
import { icon, type IconName } from './icons';
import { KeyedList, type ItemView } from './keyed';
import { iconButton, searchField, textButton, toolButton } from './parts';

const NO_CARDS: FilterCounts = { shown: 0, total: 0, choices: { people: new Map(), due: new Map(), labels: new Map(), state: new Map() } };

/** Without any, there is nothing to choose from: how to have some. */
const EMPTY: Partial<Record<FilterGroup, string>> = {
  labels: t.filter.noLabels,
  people: t.filter.noPeople,
};

/** The button in the bar of the board, and the box where the filters are chosen. The board stays in sight, and follows at once. */
export class FilterBox {
  readonly element: HTMLElement;
  /** What is on, to be put above the board. */
  readonly active: ActiveFilters;
  readonly #onChange: (filter: Filter) => void;
  readonly #button: HTMLButtonElement;
  readonly #on = el('span', { class: 'on' });
  readonly #shown = el('strong');
  readonly #clear = textButton(t.buttons.clearFilters, () => { this.clear(); this.#text.focus(); }, 'small');
  readonly #clearText = iconButton('close', t.filter.clearSearch, () => { this.#text.value = ''; this.#change({ ...this.#filter, text: '' }); this.#text.focus(); });
  readonly #text = searchField(t.filter.search, {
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
  readonly #hints: Partial<Record<FilterGroup, HTMLElement>> = {};
  readonly #groups: Readonly<Record<FilterGroup, KeyedList<Choice>>>;
  #filter = NO_FILTER;
  #state: BoardState | null = null;
  #counts: FilterCounts = NO_CARDS;

  constructor(onChange: (filter: Filter) => void) {
    this.#onChange = onChange;
    const group = (name: FilterGroup): KeyedList<Choice> => new KeyedList(el('ul', { class: 'pills' }), (choice) => this.#view(name, choice), () => this.#text);
    this.#groups = { people: group('people'), due: group('due'), labels: group('labels'), state: group('state') };
    const part = (title: string, sign: IconName, name: FilterGroup): HTMLElement => {
      const text = EMPTY[name];
      const hint = text ? el('p', { class: 'hint', text }) : undefined;
      if (hint) this.#hints[name] = hint;
      return el('fieldset', {}, el('legend', {}, icon(sign), title), this.#groups[name].element, ...(hint ? [hint] : []));
    };
    this.#box = el('div', { class: 'filters', attrs: { id: 'filters', popover: 'auto', role: 'dialog', 'aria-label': t.filter.box }, on: {
      beforetoggle: ({ newState }) => {
        if (newState !== 'open') return;
        this.#counts = this.#count();
        this.#draw();
      },
    } }, el('div', { class: 'search' }, icon('search'), this.#text, this.#clearText),
      part(t.filter.due, 'month', 'due'), part(t.filter.labels, 'label', 'labels'), part(t.filter.people, 'person', 'people'), part(t.filter.state, 'done', 'state'),
      el('div', { class: 'filter-end' }, this.#shown, this.#clear));
    this.#button = toolButton('filter', t.filter.button, () => undefined);
    this.#button.setAttribute('popovertarget', 'filters');
    this.#button.classList.add('filter-button');
    this.#button.title = t.filter.buttonKeys;
    this.#button.append(this.#on);
    this.active = new ActiveFilters({ change: (filter) => { this.#text.value = filter.text; this.#change(filter); }, clear: () => this.clear(), button: this.#button });
    this.element = el('div', { class: 'filter-tools' }, this.#button, this.#box);
  }

  open(): void {
    if (!this.#box.matches(':popover-open')) this.#box.showPopover();
  }

  close(): void {
    this.#box.hidePopover();
  }

  clear(): void {
    this.#text.value = '';
    this.#change(NO_FILTER);
  }

  update(state: BoardState, filter: Filter): void {
    this.#state = state;
    this.#filter = currentFilter(state, filter);
    const count = countFilters(this.#filter);
    // While typing, it is this one that knows better.
    if (this.#text.value !== filter.text && document.activeElement !== this.#text) this.#text.value = filter.text;
    this.#on.hidden = !count;
    this.#on.replaceChildren(String(count), el('span', { class: 'visually-hidden', text: t.filter.on(count) }));
    this.#button.classList.toggle('active', count > 0);
    const open = this.#box.matches(':popover-open');
    if (count || open) this.#counts = this.#count();
    this.active.update(state, this.#filter, this.#counts);
    if (open) this.#draw();
  }

  #count(): FilterCounts {
    return countCards(this.#state!, this.#filter, dayOf(new Date()));
  }

  #draw(): void {
    const state = this.#state!;
    const choices = choicesOf(state);
    for (const name of Object.keys(this.#groups) as FilterGroup[]) {
      // The last choice is for the cards without any.
      const none = EMPTY[name] !== undefined && choices[name].length === 1 && !this.#filter[name].length;
      this.#groups[name].render(none ? [] : choices[name]);
      if (this.#hints[name]) this.#hints[name].hidden = !none;
    }
    this.#shown.textContent = t.filter.shown(this.#counts.shown, this.#counts.total);
    this.#clear.disabled = !countFilters(this.#filter);
    this.#clearText.hidden = !this.#text.value;
  }

  #change(filter: Filter): void {
    this.#filter = filter;
    this.#onChange(filter);
  }

  #view(group: FilterGroup, { id }: Choice): ItemView<Choice> {
    const box = el('input', { attrs: { type: 'checkbox' }, on: { change: () => this.#change(toggleFilter(this.#filter, group, id, box.checked)) } });
    const face = el('span', { class: 'face' });
    const count = el('span', { class: 'number-of' });
    const pill = el('label', { class: 'pill' }, box, face, count, icon('check'));
    pill.dataset.choice = id;
    return {
      element: el('li', {}, pill),
      update: (choice) => {
        const cards = this.#counts.choices[group].get(id) ?? 0;
        box.checked = (this.#filter[group] as readonly string[]).includes(id);
        face.replaceChildren(...faceOf(choice));
        const number = t.number(cards);
        count.replaceChildren(number, el('span', { class: 'visually-hidden', text: t.column.cards(cards).slice(number.length) }));
        pill.classList.toggle('empty', !cards);
      },
    };
  }
}
