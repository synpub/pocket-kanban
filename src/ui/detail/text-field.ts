import type { Drafts } from '../../board/drafts';
import { cleanLine } from '../../board/text';
import { isReading } from '../access';
import { el } from '../dom';
import { SavedText } from './saved-text';

interface TextFieldOptions {
  readonly label: string;
  readonly maxLength: number;
  readonly drafts: Drafts;
  /** Its name among the drafts. */
  readonly field: string;
  readonly save: (text: string) => Promise<boolean>;
  readonly onEnter: () => void;
}

/** One line of text that saves itself. Long ones wrap, but Enter leaves the field. */
export class TextField {
  readonly area: HTMLTextAreaElement;
  readonly #text: SavedText;

  constructor({ label, maxLength, drafts, field, save, onEnter }: TextFieldOptions) {
    const area = el('textarea', {
      attrs: { rows: 1, maxlength: maxLength, 'aria-label': label, readonly: isReading() },
      on: {
        input: () => this.#text.typed(),
        keydown: (event) => {
          if (event.key !== 'Enter' || event.isComposing) return;
          event.preventDefault();
          this.#text.flush();
          onEnter();
        },
        blur: () => void this.#text.leave(),
      },
    });
    this.area = area;
    this.#text = new SavedText({
      input: {
        get value() { return area.value; },
        set value(text) { area.value = text; },
        get focused() { return document.activeElement === area; },
      },
      drafts, field, clean: cleanLine, required: true, save,
    });
  }

  update(value: string): void {
    this.#text.update(value);
  }

  flush(): void {
    this.#text.flush();
  }

  destroy(): void {
    this.#text.destroy();
  }
}
