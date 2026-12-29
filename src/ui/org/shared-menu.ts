import { t } from '../../i18n';
import type { SharedBoardInfo } from '../../org/answers';
import { ORG_LIMITS } from '../../org/limits';
import type { Op } from '../../model/schema';
import type { BoardState } from '../../model/types';
import { ask, askColor, askName, submit } from '../dialogs';
import { el } from '../dom';
import { askForecastRules } from '../forecast-rules';
import { icon } from '../icons';
import { isReading } from '../access';
import { openMenu, type MenuItem } from '../menu';

export interface SharedMenuContext {
  /** Tells the person if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  /** All those of the person, and whether they are an admin. */
  readonly look: () => Promise<{ readonly boards: readonly SharedBoardInfo[]; readonly admin: boolean }>;
  readonly nameOf: (id: string) => string | undefined;
  readonly open: (id: string) => Promise<void>;
  /** Together with the boards that are elsewhere. */
  readonly arrange: (own: readonly MenuItem[]) => Promise<readonly MenuItem[]>;
  readonly create: (name: string) => Promise<void>;
  readonly change: (op: Extract<Op, { t: 'board.set' }>) => Promise<boolean>;
  readonly export: (name: string) => Promise<void>;
  readonly remove: (id: string, name: string) => Promise<void>;
  /** Of the open board. */
  readonly showPeople: (id: string) => void;
  readonly showAbout: (name: string, description: string) => void;
}

export async function askDescription(name: string, current: string): Promise<string | null> {
  const area = el('textarea', { attrs: { id: 'board-description', rows: 5, maxlength: ORG_LIMITS.description, 'aria-labelledby': 'dialog-title', autofocus: true } });
  area.value = current;
  return ask(t.org.menu.descriptionOf(name), [area], submit(t.buttons.save), () => area.value.trim());
}

/** The name of the shared board, with the menu of all of them. */
export class SharedMenu {
  readonly element: HTMLHeadingElement;
  readonly #context: SharedMenuContext;
  readonly #name = el('span');
  readonly #button: HTMLButtonElement;
  #state: BoardState | null = null;
  #current: string | undefined;

  constructor(context: SharedMenuContext) {
    this.#context = context;
    this.#button = el('button', {
      class: 'board-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, on: { click: () => void context.attempt(() => this.#open()) },
    }, this.#name, icon('chevron'));
    this.element = el('h1', { attrs: { hidden: true } }, this.#button);
  }

  update(state: BoardState | null, opening?: string): void {
    this.#state = state;
    this.#current = state?.id ?? opening;
    this.#name.textContent = state?.name ?? (opening && this.#context.nameOf(opening)) ?? '…';
    this.element.hidden = this.#current === undefined;
  }

  /** On the board that is open it may have just changed. */
  #nameNow(id: string, name: string): string {
    return this.#state?.id === id ? this.#state.name : name;
  }

  readonly create = (): Promise<void> => this.#context.attempt(async () => {
    const name = await askName(t.boards.new, t.boards.create);
    if (name) await this.#context.create(name);
  });

  async #open(): Promise<void> {
    const { boards, admin } = await this.#context.look();
    const { attempt, open, arrange } = this.#context;
    const all = boards.map(({ id, name, rights }): MenuItem => ({
      label: rights === 'read' ? t.org.menu.readOnlyBoard(this.#nameNow(id, name)) : this.#nameNow(id, name), checked: id === this.#current, radio: true,
      run: () => { if (id !== this.#current) void attempt(() => open(id)); },
    }));
    const state = this.#state;
    openMenu(this.#button, t.boards.menu, [
      ...await arrange(all),
      ...(admin ? ['separator', { label: t.boards.items.new, icon: 'plus', run: () => void this.create() }] as const : []),
      ...(state ? this.#itemsOf(state, admin) : []),
    ]);
  }

  #itemsOf({ id, name, color, description, forecast }: BoardState, admin: boolean): readonly MenuItem[] {
    const { attempt, change, export: exportBoard, remove, showPeople, showAbout } = this.#context;
    const rules: MenuItem = { label: t.boards.items.forecast, icon: 'hourglass', run: () => void attempt(async () => {
      const op = await askForecastRules(forecast);
      if (op) await change(op);
    }) };
    if (!admin) {
      const items = [...(isReading() ? [] : [rules]), ...(description ? [{ label: t.org.menu.about, icon: 'note' as const, run: () => showAbout(name, description) }] : [])];
      return items.length ? ['separator', ...items] : [];
    }
    return [
      'separator',
      { label: t.boards.items.rename, icon: 'edit', run: () => void attempt(async () => {
        const next = await askName(t.boards.rename, t.buttons.rename, name);
        if (next && next !== name) await change({ t: 'board.set', name: next });
      }) },
      { label: t.boards.items.color, icon: 'drop', run: () => void attempt(async () => {
        const next = await askColor(name, color);
        if (next !== undefined && next !== color) await change({ t: 'board.set', color: next });
      }) },
      rules,
      { label: t.org.menu.description, icon: 'note', run: () => void attempt(async () => {
        const next = await askDescription(name, description);
        if (next !== null && next !== description) await change({ t: 'board.set', description: next });
      }) },
      { label: t.org.menu.people, icon: 'person', run: () => showPeople(id) },
      { label: t.boards.items.export, icon: 'download', run: () => void attempt(() => exportBoard(name)) },
      { label: t.boards.items.delete, icon: 'trash', danger: true, run: () => void attempt(() => remove(id, name)) },
    ];
  }
}
