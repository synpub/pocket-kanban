import type { Node } from 'prosemirror-model';
import type { EditorView } from 'prosemirror-view';
import { matching, mentionBefore, type Mentionable } from '../../board/mentions';
import { t } from '../../i18n';
import { el } from '../dom';
import { initials } from '../parts';

/** Stands for what is not text, such as a picture: nobody has it in their name. */
const OTHER = '\uFFFC';
let lists = 0;

/** What a text says, without its formatting: where to look for mentions. */
export const plainText = (doc: Node): string => {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock) return !node.type.spec.code;
    if (!node.type.spec.code) {
      let text = '';
      node.forEach((child) => { text += child.isText && !child.marks.some(({ type }) => type.name === 'code') ? child.text! : OTHER; });
      blocks.push(text);
    }
    return false;
  });
  return blocks.join('\n');
};

/** The people that can be mentioned, under what is being typed after an `@` (F2-281). The focus stays in the text. */
export class MentionList {
  readonly #view: EditorView;
  readonly #people: () => Promise<readonly Mentionable[]>;
  readonly #id = `mentions-${++lists}`;
  readonly element = el('ul', {
    class: 'mention-list', attrs: { id: this.#id, role: 'listbox', 'aria-label': t.org.notices.mention, hidden: true },
    // Before a click, or while it is scrolled, the text would lose the focus.
    on: { mousedown: (event) => event.preventDefault() },
  });
  /** Read at the first `@`. */
  #known: readonly Mentionable[] | null = null;
  #found: readonly Mentionable[] = [];
  #at = 0;
  /** What was being typed when the person closed it: it does not come back for the same mention. */
  #dismissed: number | null = null;

  constructor(view: EditorView, people: () => Promise<readonly Mentionable[]>) {
    this.#view = view;
    this.#people = people;
    view.dom.setAttribute('aria-controls', this.#id);
    view.dom.setAttribute('aria-autocomplete', 'list');
  }

  get isOpen(): boolean { return !this.element.hidden; }

  /** Where the mention being typed begins, with what there is after the `@`. */
  #typed(): { readonly from: number; readonly query: string } | null {
    const { selection } = this.#view.state;
    const { $from, empty, from } = selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code || $from.marks().some(({ type }) => type.name === 'code')) return null;
    const query = mentionBefore($from.parent.textBetween(0, $from.parentOffset, undefined, OTHER));
    return query === null ? null : { from: from - query.length - 1, query };
  }

  /** After each change, and each time that the cursor moves. */
  update(): void {
    const typed = this.#view.hasFocus() ? this.#typed() : null;
    if (!typed) this.#dismissed = null;
    if (!typed || typed.from === this.#dismissed) return this.close();
    if (!this.#known) {
      this.#known = [];
      void this.#people().then((people) => {
        this.#known = people;
        this.update();
      });
      return;
    }
    const found = matching(this.#known, typed.query);
    if (found.map(({ id }) => id).join() !== this.#found.map(({ id }) => id).join()) this.#at = 0;
    this.#found = found;
    if (!found.length) return this.close();
    this.#show(typed.from);
  }

  close(): void {
    this.element.hidden = true;
    this.#view.dom.removeAttribute('aria-activedescendant');
  }

  /** Tells whether the key was for the list. */
  onKey(event: KeyboardEvent): boolean {
    if (!this.isOpen || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      this.#at = (this.#at + step + this.#found.length) % this.#found.length;
      this.#mark();
    } else if (event.key === 'Enter' || event.key === 'Tab') this.#choose(this.#at);
    else return false;
    event.preventDefault();
    return true;
  }

  /** Escape closes only the list, not what is around it. */
  onEscape(event: KeyboardEvent): void {
    if (!this.isOpen) return;
    event.preventDefault();
    event.stopPropagation();
    this.#dismissed = this.#typed()?.from ?? null;
    this.close();
  }

  #choose(at: number): void {
    const typed = this.#typed();
    const person = this.#found[at];
    if (!typed || !person) return;
    const { state } = this.#view;
    this.#view.dispatch(state.tr.insertText(`@${person.nickname ?? person.name} `, typed.from, state.selection.from).scrollIntoView());
    this.#view.focus();
    this.close();
  }

  #show(from: number): void {
    this.element.replaceChildren(...this.#found.map(({ name, nickname }, n) => el('li', {
      attrs: { id: `${this.#id}-${n}`, role: 'option' }, on: { click: () => this.#choose(n) },
    }, el('span', { class: 'person', text: initials(name), attrs: { 'aria-hidden': 'true' } }), el('span', { class: 'who' },
      el('b', { text: name }), ...(nickname ? [' ', el('span', { class: 'nickname', text: `@${nickname}` })] : [])))));
    this.element.hidden = false;
    this.#mark();
    const { left, bottom } = this.#view.coordsAtPos(from);
    const box = this.element.offsetParent?.getBoundingClientRect();
    if (!box) return;
    this.element.style.top = `${bottom - box.top + 4}px`;
    this.element.style.left = `${Math.max(0, Math.min(left - box.left, box.width - this.element.offsetWidth - 2))}px`;
  }

  #mark(): void {
    [...this.element.children].forEach((option, n) => option.setAttribute('aria-selected', String(n === this.#at)));
    this.#view.dom.setAttribute('aria-activedescendant', `${this.#id}-${this.#at}`);
    this.element.children[this.#at]?.scrollIntoView({ block: 'nearest' });
  }
}
