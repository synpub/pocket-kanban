import { el } from '../dom';

/** What one of the tabs shows. It is read each time that the tab is opened. */
export interface TabPart {
  readonly element: HTMLElement;
  load(): Promise<void>;
}

interface TabsOptions<T extends string> {
  /** Of its elements. */
  readonly id: string;
  readonly label: string;
  readonly names: Readonly<Record<T, string>>;
  /** In the order in which they are shown. */
  readonly parts: Readonly<Record<T, TabPart>>;
  /** Tells the person if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
}

/** More than one thing in the same dialog, one at a time. */
export class Tabs<T extends string> {
  readonly element: HTMLElement;
  readonly #options: TabsOptions<T>;
  readonly #buttons: ReadonlyMap<T, HTMLButtonElement>;
  readonly #panel: HTMLElement;

  constructor(options: TabsOptions<T>, first: T) {
    const { id, label, names, parts } = options;
    this.#options = options;
    this.#panel = el('div', { class: 'settings', attrs: { role: 'tabpanel', id: `${id}-panel`, tabindex: -1 } });
    this.#buttons = new Map((Object.keys(parts) as T[]).map((name) => [name, el('button', {
      class: 'tab', text: names[name], attrs: { type: 'button', role: 'tab', id: `${id}-tab-${name}`, 'aria-controls': `${id}-panel` }, on: { click: () => this.#open(name) },
    })]));
    const tabs = el('div', { class: 'tabs', attrs: { role: 'tablist', 'aria-label': label }, on: { keydown: (event) => this.#move(event) } }, ...this.#buttons.values());
    this.element = el('div', { class: 'tabbed' }, tabs, this.#panel);
    this.#open(first);
  }

  #open(tab: T): void {
    const { id, parts, attempt } = this.#options;
    for (const [name, button] of this.#buttons) {
      button.setAttribute('aria-selected', String(name === tab));
      button.tabIndex = name === tab ? 0 : -1;
    }
    this.#panel.setAttribute('aria-labelledby', `${id}-tab-${tab}`);
    const part = parts[tab];
    this.#panel.replaceChildren(part.element);
    void attempt(() => part.load());
  }

  #move(event: KeyboardEvent): void {
    const buttons = [...this.#buttons.values()];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const button = buttons.at(to % buttons.length)!;
    button.focus();
    button.click();
  }
}
