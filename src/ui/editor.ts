import { el } from './dom';

interface EditorOptions {
  readonly value: string;
  /** What to start from, if it is not the value. */
  readonly text?: string;
  readonly label: string;
  readonly maxLength: number;
  /** Called once: with the new text, or with null if there is nothing to save. */
  readonly onDone: (text: string | null) => void;
}

/** Edits a one-line text in place. Enter or leaving saves, Esc cancels. */
export function editor({ value, text: start = value, label, maxLength, onDone }: EditorOptions): HTMLTextAreaElement {
  let done = false;
  const finish = (save: boolean): void => {
    if (done) return;
    done = true;
    const text = cleanLine(area.value);
    onDone(save && text && text !== value ? text : null);
  };
  const area = el('textarea', {
    class: 'editor',
    attrs: { rows: 1, maxlength: maxLength, 'aria-label': label },
    on: {
      keydown: (event) => {
        // While composing, for example in Japanese, Enter chooses a word.
        if (event.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(event.key === 'Enter');
        }
      },
      blur: () => finish(true),
    },
  });
  area.value = start;
  return area;
}

/** Pasted text may have more lines. */
export const cleanLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
