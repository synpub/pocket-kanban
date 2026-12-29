import { t } from '../i18n';
import { LIMITS } from '../model/limits';
import type { Column } from '../model/types';
import { EDITS, isReading } from './access';
import type { BoardCommands } from './commands';
import { Composer } from './composer';
import { adopt, el, reconcile } from './dom';
import { editor } from './editor';
import { icon } from './icons';
import { openMenu } from './menu';

/** A column on the board. The element stays the same for as long as the column is on it. */
export class ColumnItem {
  readonly name = el('button', { class: 'column-name', attrs: { type: 'button', 'aria-describedby': 'column-help' }, on: { click: () => this.rename() } });
  readonly #heading = el('h2', {}, this.name);
  readonly #count = el('span', { class: 'count' });
  readonly header: HTMLElement;
  readonly list = el('ul', { class: 'cards' });
  readonly composer: Composer;
  readonly element: HTMLElement;
  readonly #commands: BoardCommands;
  #col: Column;
  #index = 0;
  #total = 0;
  #editing = false;

  constructor(col: Column, commands: BoardCommands) {
    this.#col = col;
    this.#commands = commands;
    const menuButton = el('button', {
      class: 'icon-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', ...EDITS }, on: { click: () => this.#openMenu(menuButton) },
    }, icon('more'));
    this.#menuButton = menuButton;
    this.composer = new Composer({
      open: t.column.addCard, label: t.card.title, add: t.column.addCardButton, maxLength: LIMITS.title,
      onAdd: (title) => commands.addCard(this.#col.id, title),
      onLost: (title) => commands.showLostTexts([title]),
    });
    this.header = el('header', { class: 'column-header' }, this.#heading, this.#count, menuButton);
    this.element = el('section', { class: 'column' }, this.header, this.list, this.composer.element);
    this.element.dataset.column = col.id;
    this.list.dataset.clip = 'list';
    this.name.dataset.columnName = col.id;
  }

  readonly #menuButton: HTMLButtonElement;

  get editing(): boolean {
    return this.#editing;
  }

  /** To call on every column before updating them: a card may come from one that is updated earlier. */
  adopt(cards: readonly Element[]): void {
    adopt(this.list, cards);
  }

  /** `cards` are those shown, out of `count`. */
  update(col: Column, index: number, total: number, cards: readonly Element[], count: number): void {
    this.#col = col;
    this.#index = index;
    this.#total = total;
    this.element.classList.toggle('done', col.done);
    this.element.setAttribute('aria-label', col.name);
    this.#menuButton.setAttribute('aria-label', t.column.menuOf(col.name));
    this.name.replaceChildren(col.name, ...(col.done ? [icon('check')] : col.unplanned ? [icon('noDay')] : []));
    const all = cards.length === count;
    this.#count.textContent = all ? String(count) : `${cards.length} / ${count}`;
    this.#count.title = all ? t.column.cards(count) : t.column.cardsShown(cards.length, count);
    reconcile(this.list, cards);
  }

  /** `text` is what could not be saved, to try again. */
  rename(text?: string): void {
    if (this.#editing || isReading()) return;
    this.#editing = true;
    const area = editor({
      value: this.#col.name,
      text,
      label: t.column.name,
      maxLength: LIMITS.name,
      onDone: (name) => {
        const hadFocus = area === document.activeElement;
        this.#editing = false;
        this.#heading.replaceChildren(this.name);
        if (hadFocus) this.name.focus();
        if (name) void this.#commands.renameColumn(this.#col.id, name).then((saved) => { if (!saved && this.name.isConnected) this.rename(name); });
      },
    });
    this.#heading.replaceChildren(area);
    area.select();
    area.focus();
  }

  #openMenu(anchor: HTMLElement): void {
    const { id, name, done, unplanned } = this.#col;
    openMenu(anchor, t.column.menu(name), [
      { label: t.buttons.rename, icon: 'edit', run: () => this.rename() },
      { label: t.column.completes, icon: 'open', checked: done, run: () => this.#commands.setColumnKind(id, { done: !done }) },
      { label: t.column.unplanned, icon: 'noDay', checked: unplanned, run: () => this.#commands.setColumnKind(id, { unplanned: !unplanned }) },
      'separator',
      { label: t.column.moveLeft, icon: 'left', disabled: this.#index === 0, run: () => this.#commands.nudgeColumn(id, -1) },
      { label: t.column.moveRight, icon: 'right', disabled: this.#index === this.#total - 1, run: () => this.#commands.nudgeColumn(id, 1) },
      'separator',
      { label: t.column.archive, icon: 'archive', run: () => this.#commands.archiveColumn(id) },
    ]);
  }
}
