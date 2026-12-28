import { Selection, EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { DecorationSet, Decoration, EditorView } from 'prosemirror-view';
import type { Mentionable } from '../../board/mentions';
import { el } from '../dom';
import { fromMarkdown } from './parse';
import { pasteProps } from './paste';
import { plugins } from './plugins';
import { MentionList, plainText } from './mention-list';
import { isEmpty } from './schema';
import { toMarkdown } from './serialize';
import { Toolbar } from './toolbar';

interface RichTextOptions {
  readonly label: string;
  readonly placeholder?: string;
  /** Of the Markdown. */
  readonly maxLength: number;
  readonly onInput: () => void;
  /** The focus has gone elsewhere, not just to a button of the editor. */
  readonly onLeave?: () => void;
  readonly onTooLong: () => void;
  /** Those whom a text can mention. Without it, an `@` is like any other character. */
  readonly people?: () => Promise<readonly Mentionable[]>;
}

/** A small visual editor. Its value is Markdown, which the user never has to see. */
export class RichText {
  readonly element: HTMLElement;
  readonly #options: RichTextOptions;
  readonly #view: EditorView;
  readonly #toolbar: Toolbar;
  readonly #mentions: MentionList | null;
  /** As it was given: a text that was not changed is not rewritten either. */
  #given = '';
  #start: EditorState;
  #value = '';

  constructor(options: RichTextOptions) {
    const { label, placeholder = '' } = options;
    this.#options = options;
    this.#start = EditorState.create({ doc: fromMarkdown(''), plugins });
    this.#toolbar = new Toolbar(label, { state: () => this.#view.state, run: (command) => this.#run(command), focus: () => this.#view.focus() });
    this.#view = new EditorView(null, {
      state: this.#start,
      attributes: { class: 'written', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label },
      dispatchTransaction: (tr) => this.#dispatch(tr),
      ...pasteProps(),
      // Esc is for what contains the editor, which could not see it otherwise.
      handleDOMEvents: {
        keydown: (_, event) => {
          if (event.key !== 'Escape' || event.isComposing) return false;
          this.#mentions?.onEscape(event);
          return true;
        },
        focus: () => { this.#mentions?.update(); return false; },
        blur: () => { this.#mentions?.close(); return false; },
      },
      // Files are for the card.
      handlePaste: (_, event) => !!event.clipboardData?.files.length && !event.clipboardData.types.includes('text/plain'),
      handleKeyDown: (_, event) => {
        if (this.#mentions?.onKey(event)) return true;
        if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return false;
        event.preventDefault();
        this.#toolbar.openLink();
        return true;
      },
      decorations: ({ doc }) => (placeholder && isEmpty(doc) && doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph'
        ? DecorationSet.create(doc, [Decoration.node(0, doc.content.size, { class: 'blank', 'data-placeholder': placeholder })]) : DecorationSet.empty),
    });
    this.#mentions = options.people ? new MentionList(this.#view, options.people) : null;
    this.element = el('div', { class: 'rich', on: { focusout: (event) => this.#onFocusOut(event) } }, this.#toolbar.element, this.#view.dom, ...(this.#mentions ? [this.#mentions.element] : []));
    this.#toolbar.update(this.#start);
  }

  get value(): string {
    return this.#value;
  }

  set value(text: string) {
    this.#given = text;
    this.#value = text;
    // Closed as soon as its text was saved.
    if (this.#view.isDestroyed) return;
    this.#start = this.#showing(text);
    this.#view.updateState(this.#start);
    this.#toolbar.update(this.#start);
  }

  /** Changed elsewhere while the user is here: only what differs is replaced, so that the cursor stays where it is. */
  #showing(text: string): EditorState {
    const { state } = this.#view;
    const doc = fromMarkdown(text);
    const start = this.focused && text ? state.doc.content.findDiffStart(doc.content) : null;
    const end = start === null ? null : state.doc.content.findDiffEnd(doc.content);
    if (start !== null && end) {
      // What is repeated could be counted from both sides.
      const overlap = Math.max(0, start - Math.min(end.a, end.b));
      const tr = state.tr.replace(start, end.a + overlap, doc.slice(start, end.b + overlap)).setMeta('addToHistory', false);
      // What is added right at the cursor goes after it.
      const at = (pos: number): number => tr.mapping.map(pos, -1);
      tr.setSelection(TextSelection.between(tr.doc.resolve(at(state.selection.anchor)), tr.doc.resolve(at(state.selection.head))));
      if (tr.doc.eq(doc)) return state.apply(tr);
    }
    return EditorState.create({ doc, plugins });
  }

  /** What it says, without the formatting. */
  get plain(): string { return plainText(this.#view.state.doc); }

  get focused(): boolean {
    return this.element.contains(document.activeElement);
  }

  /** Whom to mention. */
  get choosing(): boolean {
    return this.#mentions?.isOpen ?? false;
  }

  /** At the end of the text, unless the cursor was already somewhere. */
  focus(): void {
    const { state } = this.#view;
    if (state.selection.eq(this.#start.selection)) this.#view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)));
    this.#view.focus();
  }

  destroy(): void {
    this.#view.destroy();
  }

  #run(command: Command): void {
    command(this.#view.state, this.#view.dispatch, this.#view);
    this.#view.focus();
  }

  #dispatch(tr: Transaction): void {
    const state = this.#view.state.apply(tr);
    if (!tr.docChanged) {
      this.#view.updateState(state);
      this.#mentions?.update();
      return this.#toolbar.update(state);
    }
    const value = state.doc.eq(this.#start.doc) ? this.#given : toMarkdown(state.doc);
    // Shorter than before is always allowed, or there would be no way out.
    if (value.length > this.#options.maxLength && value.length > this.#value.length) {
      this.#view.updateState(this.#view.state);
      return this.#options.onTooLong();
    }
    this.#view.updateState(state);
    this.#toolbar.update(state);
    this.#mentions?.update();
    if (value === this.#value) return;
    this.#value = value;
    this.#options.onInput();
  }

  #onFocusOut({ relatedTarget }: FocusEvent): void {
    // The whole window lost the focus: the user is still here, and will come back.
    if (relatedTarget instanceof Element && this.element.contains(relatedTarget)) return;
    if (!relatedTarget && this.focused) return;
    this.#options.onLeave?.();
  }
}
