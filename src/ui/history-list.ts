import { formatMoment } from '../board/dates';
import { describe, type Line } from '../history/describe';
import type { BoardState } from '../model/types';
import { readHistory, type Action } from '../storage/history';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { markdown } from './markdown';
import { plural, textButton } from './parts';

const PAGE = 15;
/** An action may be made of thousands of ops. */
const MAX_LINES = 5;

const version = (name: string, text: string): HTMLElement =>
  el('div', { class: 'version' }, el('p', { class: 'when', text: name }), text.trim() ? el('div', { class: 'written' }, markdown(text)) : el('p', { class: 'none', text: 'Empty' }));

/** Built only when it is opened: the texts may be long. */
function versionsView({ before, after }: NonNullable<Line['versions']>): HTMLElement {
  const details = el('details', { on: { toggle: () => {
    if (details.open && details.childElementCount === 1) details.append(el('div', { class: 'versions' }, version('Before', before), version('After', after)));
  } } }, el('summary', { text: 'Compare the two versions' }));
  return details;
}

const authorOf = (state: BoardState, author: string | null): string => (author === null ? 'You' : state.people[author]?.name ?? 'Somebody');

/** What was done to a board, or to one of its cards, from the last action. */
export class HistoryList {
  readonly element: HTMLElement;
  readonly #card: string | undefined;
  readonly #list: KeyedList<Action>;
  readonly #older = textButton('Show older', () => void this.#showOlder(), 'small');
  readonly #empty: HTMLElement;
  #state: BoardState | null = null;
  #count = PAGE;
  /** Reads may finish out of order: only the last one counts. */
  #reading = 0;

  constructor(empty: string, card?: string) {
    this.#card = card;
    this.#empty = el('p', { class: 'none', text: empty, attrs: { hidden: true } });
    this.#older.hidden = true;
    this.#list = new KeyedList(el('ol', { class: 'history' }), (action) => this.#view(action), () => this.#older);
    this.element = el('div', { class: 'history-box' }, this.#list.element, this.#empty, this.#older);
  }

  async update(state: BoardState): Promise<void> {
    this.#state = state;
    this.#reading += 1;
    const reading = this.#reading;
    try {
      const { actions, more } = await readHistory(state.id, this.#count, this.#card);
      if (reading !== this.#reading) return;
      this.#empty.hidden = actions.length > 0;
      this.#list.render(actions);
      this.#older.hidden = !more;
    } catch (error) {
      console.error('[Pocket Kanban]', error);
      if (reading !== this.#reading) return;
      this.#empty.textContent = 'The history could not be read.';
      this.#empty.hidden = false;
    }
  }

  async #showOlder(): Promise<void> {
    const shown = this.#list.element.childElementCount;
    this.#count += PAGE;
    if (this.#state) await this.update(this.#state);
    // The button may be gone: the reading goes on from the first of the older ones.
    (this.#list.element.children[shown] as HTMLElement | undefined)?.focus();
  }

  #view({ entries }: Action): ItemView<Action> {
    const state = this.#state!;
    const linesNow = (): readonly Line[] => entries.slice(0, MAX_LINES).map((entry) => describe(entry, state, this.#card !== undefined));
    const lines = linesNow().map((line) => ({ ...line, element: el('p') }));
    const left = entries.length - lines.length;
    const { at, author, kind } = entries[0]!;
    const when = el('span');
    const element = el('li', { attrs: { tabindex: -1 } },
      ...lines.flatMap(({ element: line, versions }) => [line, ...(versions ? [versionsView(versions)] : [])]),
      ...(left ? [el('p', { text: `And ${plural(left, 'other change')}` })] : []),
      el('p', { class: 'when' }, when,
        ...(kind === 'do' ? [] : [el('span', { class: 'step', text: kind === 'undo' ? 'Undo' : 'Redo' })])));
    // What was done does not change, but the format of the dates may.
    return { element, update: () => {
      when.textContent = `${authorOf(state, author)} · ${formatMoment(at)}`;
      for (const [n, { text }] of linesNow().entries()) lines[n]!.element.textContent = text;
    } };
  }
}
