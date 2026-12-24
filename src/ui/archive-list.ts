import { allCardsIn, purge, restoreCard, searchArchive } from '../board/archive';
import type { Op } from '../model/schema';
import type { BoardState, Card, Column } from '../model/types';
import { confirmAction } from './dialogs';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { plural, searchField, textButton } from './parts';

const PAGE = 50;

export interface ArchiveContext {
  readonly change: (make: (state: BoardState) => readonly Op[]) => Promise<boolean>;
  readonly show: (text: string) => void;
  readonly offerUndo: (text: string) => void;
  /** These cards were deleted on purpose, with what was being typed in them. */
  readonly forget: (cards: readonly string[]) => void;
}

/** The cards and the columns that left the board, to bring back or to delete for good. */
export class ArchiveList {
  readonly element: HTMLElement;
  readonly #context: ArchiveContext;
  readonly #search = searchField('Search the archive', { input: () => { this.#count = PAGE; this.#render(); } });
  readonly #columns: KeyedList<Column>;
  readonly #cards: KeyedList<Card>;
  readonly #columnsPart: HTMLElement;
  readonly #cardsPart: HTMLElement;
  readonly #empty = el('p', { class: 'none' });
  readonly #more = textButton('Show more', () => this.#showMore(), 'small');
  #state: BoardState | null = null;
  #count = PAGE;

  constructor(context: ArchiveContext) {
    this.#context = context;
    this.#columns = new KeyedList(el('ul', { class: 'file-list' }), (col) => this.#columnView(col), () => this.#search);
    this.#cards = new KeyedList(el('ul', { class: 'file-list' }), (card) => this.#cardView(card), () => this.#search);
    const part = (title: string, ...children: readonly HTMLElement[]): HTMLElement =>
      el('section', { class: 'part', attrs: { 'aria-label': `Archived ${title.toLowerCase()}` } }, el('div', { class: 'part-head' }, el('h2', { text: title })), ...children);
    this.#columnsPart = part('Columns', this.#columns.element);
    this.#cardsPart = part('Cards', this.#cards.element, el('div', {}, this.#more));
    this.element = el('div', { class: 'archive' }, this.#search, this.#empty, this.#columnsPart, this.#cardsPart);
  }

  update(state: BoardState): void {
    this.#state = state;
    this.#render();
  }

  #render(): void {
    if (!this.#state) return;
    const text = this.#search.value.trim();
    const { columns, cards } = searchArchive(this.#state, text);
    this.#columns.render(columns);
    this.#cards.render(cards.slice(0, this.#count));
    this.#columnsPart.hidden = !columns.length;
    this.#cardsPart.hidden = !cards.length;
    this.#more.hidden = cards.length <= this.#count;
    this.#empty.hidden = columns.length + cards.length > 0;
    this.#empty.textContent = text ? 'Nothing in the archive has these words.' : 'The archive is empty. Cards and columns you archive are kept here.';
  }

  #showMore(): void {
    const shown = this.#count;
    this.#count += PAGE;
    this.#render();
    this.#cards.element.children[shown]?.querySelector('button')?.focus();
  }

  #view<T extends Card | Column>(nameOf: (item: T) => string, about: (item: T, state: BoardState) => string, restore: (item: T) => Promise<void>, remove: (item: T) => Promise<void>): (first: T) => ItemView<T> {
    return (first) => {
      let item = first;
      const name = el('span');
      const where = el('span', { class: 'when' });
      const back = textButton('Restore', () => void restore(item), 'small');
      const purgeButton = textButton('Delete forever', () => void remove(item), 'small');
      return {
        element: el('li', {}, el('div', { class: 'file-name' }, name, where), back, purgeButton),
        update: (next) => {
          item = next;
          name.textContent = nameOf(item);
          where.textContent = about(item, this.#state!);
          back.setAttribute('aria-label', `Restore ${nameOf(item)}`);
          purgeButton.setAttribute('aria-label', `Delete forever ${nameOf(item)}`);
        },
      };
    };
  }

  readonly #columnView = this.#view<Column>(({ name }) => name, ({ id }, state) => plural(allCardsIn(state, id).length, 'card'), async ({ id, name }) => {
    if (await this.#context.change(() => [{ t: 'col.restore', id }])) this.#context.offerUndo(`Column “${name}” restored, with its cards`);
  }, ({ id, name }) => {
    const count = allCardsIn(this.#state!, id).length;
    return this.#purge('col', id, name, count ? `It will be deleted with its ${plural(count, 'card')}, and with everything in them.` : 'There are no cards in it.');
  });

  readonly #cardView = this.#view<Card>(({ title }) => title, ({ col }, { cols }) => `From “${cols[col]!.name}”${cols[col]!.archived ? ', which is in the archive too' : ''}`, async ({ id, title }) => {
    if (!await this.#context.change((state) => restoreCard(state, id))) return;
    const card = this.#state?.cards[id];
    if (card) this.#context.offerUndo(`“${title}” restored to “${this.#state!.cols[card.col]!.name}”`);
  }, ({ id, title }) => this.#purge('card', id, title, 'It will be deleted with its comments, its files and its history.'));

  async #purge(kind: 'card' | 'col', id: string, name: string, what: string): Promise<void> {
    if (!await confirmAction(`Delete “${name}” forever?`, `${what} This cannot be undone.`, 'Delete forever')) return;
    let gone: readonly string[] = [];
    const deleted = await this.#context.change((state) => {
      gone = kind === 'card' ? [id] : allCardsIn(state, id).map((card) => card.id);
      const ops = purge(state, kind, id);
      if (!ops.length) gone = [];
      return ops;
    });
    if (!deleted || this.#state?.[kind === 'card' ? 'cards' : 'cols'][id]) return;
    this.#context.forget(gone);
    this.#context.show(`“${name}” deleted forever.`);
  }
}
