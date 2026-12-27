import { t } from '../i18n';
import { el } from './dom';
import { iconButton } from './parts';

const SHOWN_FOR = 8000;

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

/** Messages at the bottom of the page, and words only for screen readers. */
export class Messages {
  readonly #spoken = el('p', { class: 'visually-hidden', attrs: { role: 'status' } });
  readonly #toasts = el('div', { class: 'toasts', attrs: { role: 'region', 'aria-label': t.page.messages } });
  readonly #kept = el('div', { class: 'toasts kept', attrs: { role: 'region', 'aria-label': t.page.notSaved } });
  readonly element = el('div', {}, this.#spoken, this.#kept, this.#toasts);

  say(text: string): void {
    // The same words twice in a row would not be read again.
    this.#spoken.textContent = this.#spoken.textContent === text ? `${text}\u00A0` : text;
  }

  /** One at a time. It waits as long as the pointer or the focus is on it. */
  show(text: string, action?: ToastAction): void {
    let timer: ReturnType<typeof setTimeout>;
    const close = (): void => {
      clearTimeout(timer);
      toast.remove();
    };
    const start = (): void => { clearTimeout(timer); timer = setTimeout(close, SHOWN_FOR); };
    const stop = (): void => clearTimeout(timer);
    const toast = el('div', { class: 'toast', on: { mouseenter: stop, mouseleave: start, focusin: stop, focusout: start } }, el('p', { text }));
    if (action) {
      toast.append(el('button', { class: 'button', text: action.label, attrs: { type: 'button' }, on: { click: () => { close(); action.run(); } } }));
    }
    this.#toasts.replaceChildren(toast);
    this.say(text);
    start();
  }

  /** With words of the user that are nowhere else: it stays until they close it. */
  keep(text: string, words: readonly string[], onClose: () => void, buttons: readonly HTMLElement[] = []): void {
    const toast = el('div', { class: 'toast' }, el('div', { class: 'lost', attrs: { tabindex: 0, role: 'group', 'aria-label': text } },
      el('p', { text }), ...words.map((word) => el('blockquote', { text: word })), ...buttons), iconButton('close', t.buttons.close, () => { toast.remove(); onClose(); }));
    this.#kept.append(toast);
    this.say(text);
  }

  clear(): void {
    this.#toasts.replaceChildren();
  }
}
