import type { Drafts } from '../../board/drafts';

/** Without typing for this long, the text is saved. */
const SAVED_AFTER = 2000;

/** Where the text is written. */
export interface TextInput {
  value: string;
  readonly focused: boolean;
  /** Something is being chosen, that will complete the text. */
  readonly choosing?: boolean;
}

interface SavedTextOptions {
  readonly input: TextInput;
  readonly drafts: Drafts;
  /** Its name among the drafts. */
  readonly field: string;
  /** What of the text is saved. */
  readonly clean: (text: string) => string;
  /** The text cannot be blank. */
  readonly required?: boolean;
  readonly save: (text: string) => Promise<boolean>;
}

/**
 * A text that saves itself, while leaving, or after a pause. Changes from other tabs never replace
 * what is being typed, which is among the drafts from the first key until it is saved.
 */
export class SavedText {
  readonly #options: SavedTextOptions;
  /** Null until the first update. */
  #saved: string | null = null;
  #sending: string | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #destroyed = false;

  constructor(options: SavedTextOptions) {
    this.#options = options;
  }

  get #text(): string {
    return this.#options.clean(this.#options.input.value);
  }

  update(value: string): void {
    const { input, drafts, field } = this.#options;
    if (this.#saved === null) {
      this.#saved = value;
      const draft = drafts.get(field);
      input.value = draft?.text ?? value;
      if (draft) this.#schedule();
      return;
    }
    const dirty = this.#text !== this.#saved;
    this.#saved = value;
    // Not even to tidy up the spaces, while the user is still typing there.
    if (!dirty && (this.#text !== value || !input.focused) && input.value !== value) input.value = value;
  }

  typed(): void {
    this.#keep();
    this.#schedule();
  }

  flush(): void {
    clearTimeout(this.#timer);
    const text = this.#text;
    if (this.#destroyed || this.#saved === null || text === (this.#sending ?? this.#saved) || (this.#options.required && !text)) return;
    this.#sending = text;
    void this.#options.save(text).then((saved) => {
      if (this.#sending === text) this.#sending = null;
      if (!saved) return;
      this.#saved = text;
      this.#keep();
    });
  }

  /** Saves the text. Tells whether the user has really left it. */
  leave(): boolean {
    this.flush();
    // The whole window lost the focus: the user is still here, and will come back.
    if (this.#destroyed || this.#options.input.focused) return false;
    if (this.#options.required && !this.#text && this.#saved !== null) {
      this.#options.input.value = this.#saved;
      this.#keep();
    }
    return true;
  }

  /** What it was about is gone: nothing to save any more. */
  destroy(): void {
    clearTimeout(this.#timer);
    this.#destroyed = true;
  }

  /** Among the drafts, or no longer if there is nothing left to save. */
  #keep(): void {
    const { input, drafts, field } = this.#options;
    drafts.set(field, this.#text === this.#saved ? null : { text: input.value, base: this.#saved ?? '' });
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    // Half a nickname could be that of somebody else.
    this.#timer = setTimeout(() => (this.#options.input.choosing ? this.#schedule() : this.flush()), SAVED_AFTER);
  }
}
