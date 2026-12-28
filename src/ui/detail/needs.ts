import { candidates } from '../../board/needs';
import { t } from '../../i18n';
import { isCompleted, progressOf } from '../../model/needs';
import type { BoardState, Card } from '../../model/types';
import { el } from '../dom';
import { icon } from '../icons';
import { KeyedList, type ItemView } from '../keyed';
import { iconButton, onlyToEdit, searchField, textButton } from '../parts';
import { sectionBox, type CardContext, type Section } from './section';

/** More than these are not of help: a few letters are enough to find the right one. */
const SHOWN = 30;

interface Other {
  readonly id: string;
  readonly title: string;
  readonly col: string;
  readonly completed: boolean;
  /** On the board, or in the archive. */
  readonly archived: boolean;
}

const otherOf = (state: BoardState, card: Card): Other => {
  const col = state.cols[card.col]!;
  return { id: card.id, title: card.title, col: col.name, completed: isCompleted(state, card), archived: card.archived || col.archived };
};

/** The cards that this one depends on, and how many of them are completed (F1-100). */
export class Needs implements Section {
  readonly element: HTMLElement;
  readonly #card: CardContext;
  readonly #progress = el('span', { class: 'progress' });
  readonly #none = el('span', { class: 'none', text: t.needs.none });
  readonly #list: KeyedList<Other>;
  readonly #found: KeyedList<Other>;
  readonly #notFound = el('p', { class: 'hint', text: t.needs.notFound });
  readonly #text = searchField(t.needs.search, { input: () => this.#find() });
  readonly #picker = el('div', { class: 'picker', attrs: { hidden: true } });
  readonly #button = onlyToEdit(textButton(t.buttons.edit, () => this.#show(Boolean(this.#picker.hidden)), 'small'));
  #state: BoardState | null = null;

  constructor(card: CardContext) {
    this.#card = card;
    // Only in a dialog of its own would it take the focus.
    this.#text.autofocus = false;
    this.#list = new KeyedList(el('ul', { class: 'needs' }), (other) => this.#view(other), () => this.#button);
    this.#found = new KeyedList(el('ul', { class: 'choices' }), (other) => this.#candidate(other), () => this.#text);
    this.#picker.append(this.#text, this.#found.element, this.#notFound);
    this.#show(false);
    this.element = sectionBox(t.needs.title, [this.#progress, this.#button], this.#none, this.#list.element, this.#picker);
  }

  update(state: BoardState, card: Card): void {
    this.#state = state;
    const { done, total } = progressOf(state, card);
    this.#progress.textContent = total ? t.needs.progress(done, total) : '';
    this.#none.hidden = total > 0;
    this.#list.element.hidden = !total;
    this.#list.render(card.needs.map((id) => otherOf(state, state.cards[id]!)));
    this.#find();
  }

  #show(open: boolean): void {
    this.#picker.hidden = !open;
    this.#button.textContent = open ? t.buttons.done : t.buttons.edit;
    this.#button.setAttribute('aria-expanded', String(open));
    this.#button.setAttribute('aria-label', open ? t.needs.finish : t.needs.edit);
    if (!open) return;
    this.#text.value = '';
    this.#find();
    this.#text.focus();
  }

  #find(): void {
    const state = this.#state;
    if (!state || this.#picker.hidden) return;
    const found = candidates(state, this.#card.id, this.#text.value).slice(0, SHOWN);
    this.#notFound.hidden = found.length > 0;
    this.#found.render(found.map((card) => otherOf(state, card)));
  }

  #set(other: string, on: boolean): void {
    void this.#card.change(() => [{ t: 'card.need', id: this.#card.id, other, on }]);
  }

  #view({ id }: Other): ItemView<Other> {
    const element = el('li');
    const open = el('button', { class: 'need-title', attrs: { type: 'button' }, on: { click: () => this.#card.openOther(id) } });
    // What is in the archive cannot be opened.
    const title = el('span', { class: 'need-title' });
    const where = el('span', { class: 'hint' });
    const remove = onlyToEdit(iconButton('close', '', () => this.#set(id, false)));
    element.append(icon('open'), open, title, where, remove);
    return {
      element,
      update: (other) => {
        element.classList.toggle('completed', other.completed);
        const sign = icon(other.completed ? 'done' : 'open');
        element.firstElementChild!.replaceWith(sign);
        open.textContent = other.title;
        open.setAttribute('aria-label', other.completed ? `${other.title}, ${t.needs.completed}` : other.title);
        title.textContent = other.title;
        open.title = t.needs.open(other.title);
        open.hidden = other.archived;
        title.hidden = !other.archived;
        where.textContent = other.archived ? `${other.col} · ${t.needs.archived}` : other.col;
        remove.setAttribute('aria-label', t.needs.remove(other.title));
        remove.title = t.buttons.remove;
      },
    };
  }

  #candidate({ id }: Other): ItemView<Other> {
    const where = el('span', { class: 'hint' });
    const title = el('span');
    const button = el('button', { class: 'candidate', attrs: { type: 'button' }, on: { click: () => this.#set(id, true) } }, title, where);
    return {
      element: el('li', {}, button),
      update: (other) => {
        title.textContent = other.title;
        where.textContent = other.col;
      },
    };
  }
}
