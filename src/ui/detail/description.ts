import { FIELD } from '../../board/drafts';
import { t } from '../../i18n';
import { LIMITS } from '../../model/limits';
import type { BoardState, Card } from '../../model/types';
import { EDITS, isReading } from '../access';
import { afterPress, el } from '../dom';
import { markdown } from '../markdown';
import { onlyToEdit, textButton } from '../parts';
import { RichText } from '../rich/rich-text';
import { SavedText } from './saved-text';
import { sectionBox, type CardContext, type Section } from './section';

/** Shown as it is; a click turns it into an editor. */
export class Description implements Section {
  readonly element: HTMLElement;
  readonly #editor: RichText;
  readonly #field: SavedText;
  readonly #editing: HTMLElement;
  readonly #edit = onlyToEdit(textButton(t.buttons.edit, () => this.#open(), 'small'));
  readonly #empty = el('button', { class: 'placeholder', text: t.detail.addDescription, attrs: { type: 'button', ...EDITS }, on: { click: () => this.#open() } });
  readonly #shown = el('div', { class: 'written', on: { click: (event) => this.#onClick(event) } });
  /** For who can only read. */
  readonly #none = el('p', { class: 'none', text: t.org.noDescription });
  /** What is shown, to format it only when it changes. */
  #text: string | null = null;

  constructor(card: CardContext) {
    this.#editor = new RichText({
      label: t.detail.description, placeholder: t.detail.writeDescription, maxLength: LIMITS.description,
      onInput: () => this.#field.typed(),
      onLeave: () => {
        // Closing makes what is below move: not under a button being pressed, or it would miss the click.
        if (this.#field.leave()) afterPress(() => { if (!this.#editor.focused) this.#close(); });
      },
      onTooLong: () => card.show(t.tooLong(LIMITS.description)),
    });
    this.#field = new SavedText({
      input: this.#editor, drafts: card.drafts, field: FIELD.desc, clean: (text) => text.toWellFormed(),
      save: (desc) => card.change(() => [{ t: 'card.set', id: card.id, desc }]),
    });
    this.#editing = el('div', { class: 'editing', attrs: { hidden: true } }, this.#editor.element);
    this.#none.hidden = !isReading();
    this.element = sectionBox(t.detail.description, [this.#edit], this.#shown, this.#empty, this.#none, this.#editing);
  }

  update(_: BoardState, { desc }: Card): void {
    this.#field.update(desc);
    if (this.#editing.hidden) this.#close();
  }

  flush(): void {
    this.#field.flush();
  }

  destroy(): void {
    this.#editor.destroy();
  }

  #onClick(event: MouseEvent): void {
    // Following a link, or selecting some text to copy it, is not editing.
    if ((event.target as Element).closest('a') || !getSelection()?.isCollapsed) return;
    this.#open();
  }

  #open(): void {
    if (isReading()) return;
    this.#editing.hidden = false;
    for (const element of [this.#shown, this.#empty, this.#edit]) element.hidden = true;
    this.#editor.focus();
  }

  #close(): void {
    // What is being saved is shown at once: if saving fails, the text is still in the field.
    const text = this.#editor.value;
    const blank = !text.trim();
    if (text !== this.#text) this.#shown.replaceChildren(markdown(text));
    this.#text = text;
    this.#editing.hidden = true;
    this.#shown.hidden = blank;
    this.#edit.hidden = blank;
    this.#empty.hidden = !blank;
    this.#none.hidden = !blank || !isReading();
  }
}
