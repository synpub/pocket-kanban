import { t } from '../../i18n';
import type { OrgApi } from '../../org/api';
import type { BoardDialogContent } from '../board-dialog';
import { el } from '../dom';
import type { ToastAction } from '../messages';
import { AdminBoards } from './admin-boards';
import { AdminOrg } from './admin-org';
import { AdminPeople } from './admin-people';
import { AdminSpace } from './admin-space';

export type AdminTab = keyof typeof t.org.admin.tabs;
const TABS: readonly AdminTab[] = ['org', 'people', 'boards', 'space'];

export interface AdminContext {
  readonly api: OrgApi;
  /** The admin who is using it. */
  readonly me: string;
  /** Tells the person if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string, action?: ToastAction) => void;
}

/** One of the tabs. What it shows is read each time that it is opened. */
export interface AdminPart {
  readonly element: HTMLElement;
  load(): Promise<void>;
}

/** What only the admins do, all in one place (F2-275). */
export class AdminView implements BoardDialogContent {
  readonly element: HTMLElement;
  readonly #context: AdminContext;
  readonly #parts: Readonly<Record<AdminTab, AdminPart>>;
  readonly #buttons: ReadonlyMap<AdminTab, HTMLButtonElement>;
  readonly #panel = el('div', { class: 'settings', attrs: { role: 'tabpanel', id: 'admin-panel', tabindex: -1 } });

  constructor(context: AdminContext, tab: AdminTab, board?: string) {
    this.#context = context;
    this.#parts = { org: new AdminOrg(context), people: new AdminPeople(context), boards: new AdminBoards(context, board), space: new AdminSpace(context) };
    this.#buttons = new Map(TABS.map((name) => [name, el('button', {
      class: 'tab', text: t.org.admin.tabs[name], attrs: { type: 'button', role: 'tab', id: `admin-tab-${name}`, 'aria-controls': 'admin-panel' }, on: { click: () => this.#open(name) },
    })]));
    const tabs = el('div', { class: 'tabs', attrs: { role: 'tablist', 'aria-label': t.org.admin.title }, on: { keydown: (event) => this.#move(event) } }, ...this.#buttons.values());
    this.element = el('div', { class: 'admin' }, tabs, this.#panel);
    this.#open(tab);
  }

  /** The board has nothing to do with it. */
  update(): void {}

  #open(tab: AdminTab): void {
    for (const [name, button] of this.#buttons) {
      button.setAttribute('aria-selected', String(name === tab));
      button.tabIndex = name === tab ? 0 : -1;
    }
    this.#panel.setAttribute('aria-labelledby', `admin-tab-${tab}`);
    const part = this.#parts[tab];
    this.#panel.replaceChildren(part.element);
    void this.#context.attempt(() => part.load());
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
