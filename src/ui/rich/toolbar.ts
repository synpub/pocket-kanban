import type { Command, EditorState } from 'prosemirror-state';
import { isWebAddress } from '../markdown';
import { el } from '../dom';
import { icon } from '../icons';
import { textButton } from '../parts';
import { ACTIONS, linkAt, setLink } from './commands';

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** `Mod-Shift-x` as it is written on the keys. */
const keyName = (key: string): string => key.split('-').map((part) => ({
  Mod: isMac ? '⌘' : 'Ctrl', Shift: isMac ? '⇧' : 'Shift', Alt: isMac ? '⌥' : 'Alt',
})[part] ?? part.toUpperCase()).join(isMac ? '' : '+');

export interface ToolbarTarget {
  readonly state: () => EditorState;
  readonly run: (command: Command) => void;
  readonly focus: () => void;
}

/** What someone writes for a site: without `https://`, that is what they mean. */
function addressFrom(typed: string): string | null {
  const text = typed.trim();
  const address = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d/.test(text) ? text : `https://${text}`;
  return isWebAddress(address) && !/\s/.test(address) ? new URL(address).href : null;
}

export class Toolbar {
  readonly element: HTMLElement;
  readonly #target: ToolbarTarget;
  readonly #buttons: readonly HTMLButtonElement[];
  readonly #bar: HTMLElement;
  readonly #link: HTMLButtonElement;
  readonly #address = el('input', { attrs: { type: 'text', inputmode: 'url', placeholder: 'https://…', 'aria-label': 'Address of the link', autocomplete: 'off', maxlength: 2000 }, on: { input: () => this.#address.setCustomValidity('') } });
  readonly #remove = textButton('Remove', () => this.#apply(''), 'small');
  readonly #form: HTMLFormElement;

  constructor(label: string, target: ToolbarTarget) {
    this.#target = target;
    const button = (name: string, picture: Parameters<typeof icon>[0], key: string, run: () => void): HTMLButtonElement =>
      el('button', { class: 'icon-button', attrs: { type: 'button', 'aria-label': name, title: `${name} (${keyName(key)})`, tabindex: -1 }, on: { click: run } }, icon(picture));
    this.#link = button('Link', 'link', 'Mod-k', () => this.openLink());
    this.#buttons = [...ACTIONS.map((action) => button(action.name, action.icon, action.key, () => target.run(action.run))), this.#link];
    this.#buttons[0]!.tabIndex = 0;
    this.#bar = el('div', {
      class: 'rich-tools', attrs: { role: 'toolbar', 'aria-label': `Format: ${label}` },
      // The cursor stays in the text.
      on: { mousedown: (event) => event.preventDefault(), keydown: (event) => this.#onKey(event) },
    }, ...this.#buttons);
    this.#form = el('form', {
      class: 'rich-link', attrs: { hidden: true, novalidate: true },
      on: {
        submit: (event) => { event.preventDefault(); event.stopPropagation(); this.#onSubmit(); },
        keydown: (event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          this.#close();
        },
      },
    }, this.#address, el('button', { class: 'button small primary', text: 'Apply', attrs: { type: 'submit' } }), this.#remove, textButton('Cancel', () => this.#close(), 'small'));
    this.element = el('div', { class: 'rich-top' }, this.#bar, this.#form);
  }

  update(state: EditorState): void {
    for (const [n, { isOn, run }] of ACTIONS.entries()) this.#show(this.#buttons[n]!, isOn(state), run(state));
    this.#show(this.#link, linkAt(state) !== null, !state.selection.$from.parent.type.spec.code);
  }

  openLink(): void {
    if (this.#link.getAttribute('aria-disabled') === 'true') return;
    const href = linkAt(this.#target.state());
    this.#address.value = href ?? '';
    this.#address.setCustomValidity('');
    this.#remove.hidden = href === null;
    this.#form.hidden = false;
    this.#address.focus();
    this.#address.select();
  }

  #show(button: HTMLButtonElement, on: boolean, can: boolean): void {
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-disabled', String(!can));
  }

  #onSubmit(): void {
    const address = this.#address.value.trim() ? addressFrom(this.#address.value) : '';
    if (address !== null) return this.#apply(address);
    this.#address.setCustomValidity('Only http and https addresses can be links.');
    this.#address.reportValidity();
  }

  #apply(address: string): void {
    this.#close();
    this.#target.run(setLink(address));
  }

  #close(): void {
    this.#target.focus();
    this.#form.hidden = true;
  }

  #onKey(event: KeyboardEvent): void {
    const at = this.#buttons.indexOf(event.target as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = this.#buttons.at(to % this.#buttons.length)!;
    for (const button of this.#buttons) button.tabIndex = button === next ? 0 : -1;
    next.focus();
  }
}
