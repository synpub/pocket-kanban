import { formatMoment } from '../board/dates';
import { describe, type Line } from '../history/describe';
import { t } from '../i18n';
import type { BoardState } from '../model/types';
import { readHistory, type Action } from '../storage/history';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { markdown } from './markdown';
import { textButton } from './parts';

const PAGE = 15;
/** An action may be made of thousands of ops. */
const MAX_LINES = 5;

const version = (name: string, text: string): HTMLElement =>
  el('div', { class: 'version' }, el('p', { class: 'when', text: name }), text.trim() ? el('div', { class: 'written' }, markdown(text)) : el('p', { class: 'none', text: t.history.emptyText }));

/** Built only when it is opened: the texts may be long. */
function versionsView({ before, after }: NonNullable<Line['versions']>): HTMLElement {
  const details = el('details', { on: { toggle: () => {
    if (details.open && details.childElementCount === 1) details.append(el('div', { class: 'versions' }, version(t.history.before, before), version(t.history.after, after)));
  } } }, el('summary', { text: t.history.compare }));
  return details;
}

const authorOf = (state: BoardState, author: string | null): string => (author === null ? t.history.you : state.people[author]?.name ?? t.history.somebody);

/** What was done to a board, or to one of its cards, from the last action. */
export class HistoryList {
  readonly element: HTMLElement;
  readonly #card: string | undefined;
  readonly #list: KeyedList<Action>;
  readonly #older = textButton(t.history.showOlder, () => void this.#showOlder(), 'small');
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
      this.#empty.textContent = t.history.failed;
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
      ...(left ? [el('p', { text: t.history.more(left) })] : []),
      el('p', { class: 'when' }, when,
        ...(kind === 'do' ? [] : [el('span', { class: 'step', text: t.history[kind] })])));
    // What was done does not change, but the format of the dates may.
    return { element, update: () => {
      when.textContent = `${authorOf(state, author)} · ${formatMoment(at)}`;
      for (const [n, { text }] of linesNow().entries()) lines[n]!.element.textContent = text;
    } };
  }
}
