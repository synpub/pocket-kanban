import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../board/actions';
import { BoardSession } from '../board/session';
import { undoArchiveCard, undoArchiveColumn, undoMoveCard, undoMoveColumn, type Undo } from '../board/undo';
import { messageFor } from '../errors';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState } from '../model/types';
import { collectBlobs, requestPersistence } from '../storage/blobs';
import { commit, createBoard, deleteBoard, duplicateBoard, listBoards } from '../storage/boards';
import { BoardView } from './board-view';
import type { BoardCommands } from './commands';
import { askName, confirmDelete, showShortcuts } from './dialogs';
import { el, isTyping } from './dom';
import { icon } from './icons';
import { openMenu } from './menu';
import { Messages } from './messages';

type Change = (state: BoardState) => readonly Op[];

/** The page of the board: which one is open, its menu, and what each command does. */
export class App implements BoardCommands {
  readonly #messages = new Messages();
  readonly #content = el('div', { class: 'content' });
  readonly #boardName = el('span');
  readonly #boardButton: HTMLButtonElement;
  readonly #heading: HTMLHeadingElement;
  readonly #session: BoardSession;
  #view: BoardView | null = null;
  /** How to take back the last move or archive. */
  #undo: { readonly id: string; readonly run: Undo } | null = null;

  constructor(root: Element) {
    this.#boardButton = el('button', {
      class: 'board-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      on: { click: () => this.#try(() => this.#openBoardMenu()) },
    }, this.#boardName, icon('chevron'));
    this.#heading = el('h1', { attrs: { hidden: true } }, this.#boardButton);
    root.replaceChildren(
      el('header', { class: 'top' }, el('span', { class: 'brand', attrs: { title: 'Pocket Kanban' } }, icon('logo')), this.#heading,
        el('button', { class: 'button quiet', text: 'Shortcuts', attrs: { type: 'button' }, on: { click: showShortcuts } })),
      this.#content, this.#messages.element,
      el('p', { text: 'Press Enter to edit, Shift and an arrow to move, Delete to archive.', attrs: { id: 'card-help', hidden: true } }),
      el('p', { text: 'Press Enter to rename, Shift and an arrow to move.', attrs: { id: 'column-help', hidden: true } }));
    this.#session = new BoardSession({
      onChange: (state) => this.#show(state),
      onDeleted: () => this.#try(async () => {
        await this.#openLatest();
        this.#messages.show('The board was deleted.');
      }),
      onError: (error) => this.#messages.show(messageFor(error)),
    });
    addEventListener('hashchange', () => this.#try(() => this.#openFromAddress()));
    // Back from the browser's history, or after sleeping: something may have been missed, at least the date.
    addEventListener('pageshow', (event) => { if (event.persisted) this.#catchUp(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.#catchUp(); });
    document.addEventListener('keydown', (event) => {
      if (event.key.toLowerCase() !== 'z' || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (isTyping(event.target) || document.querySelector('dialog[open], [role=menu]')) return;
      event.preventDefault();
      this.undo();
    });
  }

  async start(): Promise<void> {
    await this.#try(() => this.#openFromAddress());
    await this.#try(async () => {
      await requestPersistence();
      await collectBlobs();
    });
  }

  async addCard(col: string, title: string): Promise<boolean> {
    const saved = await this.#change((state) => addCard(state, col, title).ops, (state) => `“${title}” added to ${state.cols[col]!.name}`);
    if (saved) this.#content.querySelector(`[data-column="${col}"] .cards`)?.lastElementChild?.scrollIntoView({ block: 'nearest' });
    return saved;
  }

  renameCard(id: string, title: string): Promise<boolean> {
    return this.#change(() => [{ t: 'card.set', id, title }]);
  }

  moveCard(id: string, col: string, index: number): void {
    void this.#moveCard(id, (state) => moveCard(state, id, col, index));
  }

  nudgeCard(id: string, dx: number, dy: number): void {
    void this.#moveCard(id, (state) => nudgeCard(state, id, dx, dy));
  }

  archiveCard(id: string): void {
    const title = this.#session.state?.cards[id]?.title;
    void this.#change(() => [{ t: 'card.archive', id }])
      .then((done) => { if (done) this.#offerUndo(`“${title}” archived`, id, undoArchiveCard(id)); });
  }

  async addColumn(name: string): Promise<boolean> {
    const saved = await this.#change((state) => addColumn(state, name).ops, () => `Column “${name}” added`);
    if (saved) this.#content.querySelector('.new-column')?.scrollIntoView({ inline: 'nearest' });
    return saved;
  }

  renameColumn(id: string, name: string): Promise<boolean> {
    return this.#change(() => [{ t: 'col.set', id, name }]);
  }

  setColumnDone(id: string, done: boolean): void {
    void this.#change(() => [{ t: 'col.set', id, done }]);
  }

  moveColumn(id: string, index: number): void {
    void this.#moveColumn(id, (state) => moveColumn(state, id, index));
  }

  nudgeColumn(id: string, dx: number): void {
    void this.#moveColumn(id, (state) => nudgeColumn(state, id, dx));
  }

  archiveColumn(id: string): void {
    const name = this.#session.state?.cols[id]?.name;
    void this.#change(() => [{ t: 'col.archive', id }])
      .then((done) => { if (done) this.#offerUndo(`Column “${name}” archived, with its cards`, id, undoArchiveColumn(id)); });
  }

  undo(): void {
    const undo = this.#undo;
    if (!undo) return;
    this.#undo = null;
    this.#messages.clear();
    void this.#change(undo.run, () => 'Undone').then((done) => { if (done) this.#view?.focusOn(undo.id); });
  }

  showLostText(text: string): void {
    this.#messages.show(`Not added, because its column is no longer here: “${text}”`);
  }

  /** `say` describes the board after the change, for screen readers. */
  async #change(make: Change, say?: (state: BoardState) => string | null): Promise<boolean> {
    const saved = await this.#session.change(make);
    const state = this.#session.state;
    const words = saved && state && say?.(state);
    if (words) this.#messages.say(words);
    return saved;
  }

  #moveCard(id: string, make: Change): Promise<void> {
    return this.#move(id, make, undoMoveCard, (state) => {
      const { title, col } = state.cards[id]!;
      return `“${title}” moved to ${state.cols[col]!.name}, position ${indexInColumn(state, id) + 1} of ${cardsIn(state, col).length}`;
    });
  }

  #moveColumn(id: string, make: Change): Promise<void> {
    return this.#move(id, make, undoMoveColumn, (state) => {
      const columns = columnsOf(state);
      return `Column “${state.cols[id]!.name}” moved, position ${columns.findIndex((col) => col.id === id) + 1} of ${columns.length}`;
    });
  }

  async #move(id: string, make: Change, undo: typeof undoMoveCard, say: (state: BoardState) => string): Promise<void> {
    let before: BoardState | null = null;
    await this.#change((state) => {
      const ops = make(state);
      if (ops.length) before = state;
      return ops;
    }, (state) => {
      if (!before) return null;
      this.#undo = { id, run: undo(before, state, id) };
      return say(state);
    });
  }

  #offerUndo(text: string, id: string, run: Undo): void {
    this.#undo = { id, run };
    this.#messages.show(text, { label: 'Undo', run: () => this.undo() });
  }

  #show(state: BoardState): void {
    document.title = `${state.name} · Pocket Kanban`;
    this.#boardName.textContent = state.name;
    this.#heading.hidden = false;
    if (this.#view?.board !== state.id) {
      this.#undo = null;
      this.#messages.clear();
      this.#view?.destroy();
      this.#view = new BoardView(state.id, this);
      this.#content.replaceChildren(this.#view.element);
    }
    this.#view.render(state);
  }

  #catchUp(): void {
    void this.#session.refresh();
    if (this.#session.state) this.#view?.render(this.#session.state);
    else void this.#try(async () => {
      const [latest] = await listBoards();
      if (latest && !this.#session.state) await this.#open(latest.id);
    });
  }

  async #open(id: string): Promise<void> {
    // Saves the title being edited, if any, while its board is still the open one.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    await this.#session.open(id);
    // Not a new step in the history: Back leaves the board instead of going through all those opened.
    history.replaceState(null, '', `#${id}`);
  }

  async #openFromAddress(): Promise<void> {
    const id = location.hash.slice(1);
    if (id && id === this.#session.state?.id) return;
    if (id && (await listBoards()).some((board) => board.id === id)) await this.#open(id);
    else await this.#openLatest();
  }

  async #openLatest(): Promise<void> {
    const [latest] = await listBoards();
    if (latest) await this.#open(latest.id);
    else this.#welcome();
  }

  #welcome(): void {
    this.#undo = null;
    this.#view?.destroy();
    this.#view = null;
    document.title = 'Pocket Kanban';
    history.replaceState(null, '', location.pathname + location.search);
    this.#heading.hidden = true;
    this.#content.replaceChildren(el('main', { class: 'welcome' },
      el('h1', { text: 'Your board, in your pocket' }),
      el('p', { text: 'Cards and columns stay in this browser, on this computer. No account needed.' }),
      el('button', { class: 'button primary', text: 'Create a board', attrs: { type: 'button' }, on: { click: () => this.#try(() => this.#createBoard()) } })));
  }

  async #createBoard(): Promise<void> {
    const name = await askName('New board', 'Create board');
    if (name) await this.#open((await createBoard(name)).state.id);
  }

  async #openBoardMenu(): Promise<void> {
    const boards = await listBoards();
    const state = this.#session.state;
    if (!state) return;
    const { id, name } = state;
    openMenu(this.#boardButton, 'Boards', [
      ...boards.map((board) => ({ label: board.name, checked: board.id === id, radio: true, run: () => { if (board.id !== id) this.#try(() => this.#open(board.id)); } })),
      'separator',
      { label: 'New board…', run: () => this.#try(() => this.#createBoard()) },
      { label: 'Rename board…', run: () => this.#try(() => this.#renameBoard(id, name)) },
      { label: 'Duplicate board', run: () => this.#try(async () => {
        await this.#open((await duplicateBoard(id)).state.id);
        this.#messages.show(`This is the copy of “${name}”.`);
      }) },
      { label: 'Delete board…', danger: true, run: () => this.#try(async () => {
        if (!await confirmDelete(name)) return;
        await deleteBoard(id);
        await this.#session.refresh();
      }) },
    ]);
  }

  async #renameBoard(id: string, current: string): Promise<void> {
    const name = await askName('Rename board', 'Rename', current);
    if (!name || name === current) return;
    await commit(id, [{ t: 'board.set', name }]);
    await this.#session.refresh();
  }

  async #try(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.#messages.show(messageFor(error));
    }
  }
}
