import { allCardsIn, purge, restoreCard, searchArchive } from '../board/archive';
import { t } from '../i18n';
import type { Op } from '../model/schema';
import type { BoardState, Card, Column } from '../model/types';
import { confirmAction } from './dialogs';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { onlyToEdit, searchField, textButton } from './parts';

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
  readonly #search = searchField(t.archive.search, { input: () => { this.#count = PAGE; this.#render(); } });
  readonly #columns: KeyedList<Column>;
  readonly #cards: KeyedList<Card>;
  readonly #columnsPart: HTMLElement;
  readonly #cardsPart: HTMLElement;
  readonly #empty = el('p', { class: 'none' });
  readonly #more = textButton(t.archive.showMore, () => this.#showMore(), 'small');
  #state: BoardState | null = null;
  #count = PAGE;

  constructor(context: ArchiveContext) {
    this.#context = context;
    this.#columns = new KeyedList(el('ul', { class: 'file-list' }), (col) => this.#columnView(col), () => this.#search);
    this.#cards = new KeyedList(el('ul', { class: 'file-list' }), (card) => this.#cardView(card), () => this.#search);
    const part = (title: string, label: string, ...children: readonly HTMLElement[]): HTMLElement =>
      el('section', { class: 'part', attrs: { 'aria-label': label } }, el('div', { class: 'part-head' }, el('h2', { text: title })), ...children);
    this.#columnsPart = part(t.archive.columns, t.archive.archivedColumns, this.#columns.element);
    this.#cardsPart = part(t.archive.cards, t.archive.archivedCards, this.#cards.element, el('div', {}, this.#more));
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
    this.#empty.textContent = text ? t.archive.notFound : t.archive.empty;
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
      const back = onlyToEdit(textButton(t.buttons.restore, () => void restore(item), 'small'));
      const purgeButton = onlyToEdit(textButton(t.buttons.deleteForever, () => void remove(item), 'small'));
      return {
        element: el('li', {}, el('div', { class: 'file-name' }, name, where), back, purgeButton),
        update: (next) => {
          item = next;
          name.textContent = nameOf(item);
          where.textContent = about(item, this.#state!);
          back.setAttribute('aria-label', t.archive.restore(nameOf(item)));
          purgeButton.setAttribute('aria-label', t.archive.deleteForever(nameOf(item)));
        },
      };
    };
  }

  readonly #columnView = this.#view<Column>(({ name }) => name, ({ id }, state) => t.column.cards(allCardsIn(state, id).length), async ({ id, name }) => {
    if (await this.#context.change(() => [{ t: 'col.restore', id }])) this.#context.offerUndo(t.archive.columnRestored(name));
  }, ({ id, name }) => this.#purge('col', id, name, t.archive.deleteColumn(allCardsIn(this.#state!, id).length)));

  readonly #cardView = this.#view<Card>(({ title }) => title, ({ col }, { cols }) => t.archive.from(cols[col]!.name, cols[col]!.archived), async ({ id, title }) => {
    if (!await this.#context.change((state) => restoreCard(state, id))) return;
    const card = this.#state?.cards[id];
    if (card) this.#context.offerUndo(t.archive.cardRestored(title, this.#state!.cols[card.col]!.name));
  }, ({ id, title }) => this.#purge('card', id, title, t.archive.deleteCard));

  async #purge(kind: 'card' | 'col', id: string, name: string, what: string): Promise<void> {
    if (!await confirmAction(t.archive.delete(name), what, t.buttons.deleteForever)) return;
    let gone: readonly string[] = [];
    const deleted = await this.#context.change((state) => {
      gone = kind === 'card' ? [id] : allCardsIn(state, id).map((card) => card.id);
      const ops = purge(state, kind, id);
      if (!ops.length) gone = [];
      return ops;
    });
    if (!deleted || this.#state?.[kind === 'card' ? 'cards' : 'cols'][id]) return;
    this.#context.forget(gone);
    this.#context.show(t.archive.deleted(name));
  }
}
