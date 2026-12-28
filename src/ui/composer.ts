import { t } from '../i18n';
import { EDITS } from './access';
import { el } from './dom';
import { cleanLine } from '../board/text';
import { icon } from './icons';

interface ComposerOptions {
  /** On the button that opens it. */
  readonly open: string;
  readonly label: string;
  readonly add: string;
  readonly maxLength: number;
  /** Tells whether the text was saved. */
  readonly onAdd: (text: string) => Promise<boolean>;
  /** It was not saved, and there is no field any more to put it back in, or something else is being typed there. */
  readonly onLost: (text: string) => void;
}

/** A button that becomes a field to add items one after the other. */
export class Composer {
  readonly #opener: HTMLButtonElement;
  readonly #area: HTMLTextAreaElement;
  readonly #form: HTMLFormElement;
  readonly element: HTMLElement;
  /** Where the focus was before opening it. */
  #from: HTMLElement | null = null;

  constructor({ open, label, add, maxLength, onAdd, onLost }: ComposerOptions) {
    const submit = (event: Event): void => {
      event.preventDefault();
      const text = cleanLine(this.#area.value);
      this.#area.value = '';
      this.#area.focus();
      if (text) void onAdd(text).then((saved) => { if (!saved && !this.#putBack(text)) onLost(text); });
    };
    this.#opener = el('button', { class: 'composer-open', attrs: { type: 'button' }, on: { click: () => this.open() } }, icon('plus'), open);
    this.#area = el('textarea', {
      attrs: { rows: 1, maxlength: maxLength, 'aria-label': label, placeholder: label },
      on: {
        keydown: (event) => {
          if (event.isComposing) return;
          if (event.key === 'Enter') submit(event);
          if (event.key === 'Escape') this.#close();
        },
        // Left empty, it is only in the way. Otherwise what was typed stays there.
        blur: (event) => {
          if (!this.element.contains(event.relatedTarget as Node | null) && !this.draft) this.#close(false);
        },
      },
    });
    this.#form = el('form', { class: 'composer', attrs: { hidden: true }, on: { submit } }, this.#area, el('div', { class: 'composer-buttons' },
      el('button', { class: 'button primary', text: add, attrs: { type: 'submit' } }),
      el('button', { class: 'button', text: t.buttons.close, attrs: { type: 'button' }, on: { click: () => this.#close() } })));
    this.element = el('div', { class: 'composer-slot', attrs: EDITS }, this.#opener, this.#form);
  }

  /** What was typed and not added yet. */
  get draft(): string {
    return cleanLine(this.#area.value);
  }

  focus(): void {
    (this.#form.hidden ? this.#opener : this.#area).focus();
  }

  open(): void {
    this.#from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.restore(this.#area.value);
    this.#area.focus();
  }

  /** Gives back what was typed, and closes. */
  take(): string {
    const { draft } = this;
    this.#close(false);
    return draft;
  }

  /** Open, with this text, but without taking the focus. */
  restore(text: string): void {
    this.#opener.hidden = true;
    this.#form.hidden = false;
    this.#area.value = text;
  }

  /** Unless something else is being typed by now. */
  #putBack(text: string): boolean {
    if (this.draft || !this.element.isConnected) return false;
    if (this.#form.hidden) this.open();
    this.#area.value = text;
    return true;
  }

  #close(giveBackFocus = true): void {
    if (this.#form.hidden) return;
    this.#opener.hidden = false;
    this.#form.hidden = true;
    this.#area.value = '';
    if (giveBackFocus) (this.#from?.isConnected ? this.#from : this.#opener).focus();
  }
}
