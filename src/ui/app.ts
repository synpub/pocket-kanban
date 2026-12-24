import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../board/actions';
import { adoptDrafts, drafted, Drafts, draftTabs, pendingOps, takeLost } from '../board/drafts';
import { adoptRescued, forget, rescue, rescuedTabs, type Rescued } from '../board/rescued';
import { BoardSession } from '../board/session';
import { ClosedTabs, holdTab } from '../board/tabs';
import { messageFor } from '../errors';
import { cardOf } from '../history/names';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState } from '../model/types';
import { collectBlobs, requestPersistence } from '../storage/blobs';
import { commit, createBoard, deleteBoard, duplicateBoard, listBoards } from '../storage/boards';
import { BoardView } from './board-view';
import type { BoardCommands } from './commands';
import { plural } from './parts';
import { askName, confirmArchive, confirmDelete, showShortcuts } from './dialogs';
import { el, isTyping } from './dom';
import { CardPanel } from './detail/panel';
import { HistoryDialog } from './history-dialog';
import { icon } from './icons';
import { openMenu } from './menu';
import { StepButtons } from './step-buttons';
import { stepMessage } from './step-message';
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
  #panel: CardPanel | null = null;
  readonly #closedTabs = new ClosedTabs(() => [...new Set([...draftTabs(), ...rescuedTabs()])], (tab) => this.#takeOver(tab));
  #history: HistoryDialog | null = null;
  readonly #steps = new StepButtons((kind) => void this.#step(kind));
  readonly #tools = el('div', { class: 'row', attrs: { hidden: true } }, ...this.#steps.elements,
    el('button', { class: 'button quiet', text: 'History', attrs: { type: 'button', 'aria-haspopup': 'dialog' }, on: { click: () => this.#openHistory() } }));
  /** While undoing: what disappears then is not the work of another tab. */
  #stepping = 0;

  readonly #root: Element;

  constructor(root: Element) {
    this.#root = root;
    this.#boardButton = el('button', {
      class: 'board-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      on: { click: () => this.#try(() => this.#openBoardMenu()) },
    }, this.#boardName, icon('chevron'));
    this.#heading = el('h1', { attrs: { hidden: true } }, this.#boardButton);
    root.replaceChildren(
      el('header', { class: 'top' }, el('span', { class: 'brand', attrs: { title: 'Pocket Kanban' } }, icon('logo')), this.#heading, this.#tools,
        el('button', { class: 'button quiet', text: 'Shortcuts', attrs: { type: 'button' }, on: { click: showShortcuts } })),
      this.#content, this.#messages.element,
      el('p', { text: 'Press Enter to open, F2 to edit the title, Shift and an arrow to move, Delete to archive.', attrs: { id: 'card-help', hidden: true } }),
      el('p', { text: 'Press Enter to rename, Shift and an arrow to move.', attrs: { id: 'column-help', hidden: true } }));
    this.#session = new BoardSession({
      onChange: (state) => this.#show(state),
      onDeleted: () => this.#try(async () => {
        const board = this.#view?.board;
        const words = drafted().filter((drafts) => drafts.board === board).flatMap((drafts) => takeLost(drafts, undefined));
        await this.#openLatest();
        if (words.length) this.#keep('The board was deleted in another tab, before this was saved:', words);
        else this.#messages.show('The board was deleted.');
      }),
      onError: (error) => this.#messages.show(messageFor(error)),
    });
    addEventListener('hashchange', () => this.#try(() => this.#openFromAddress()));
    // Back from the browser's history, or after sleeping: something may have been missed, at least the date.
    addEventListener('pageshow', (event) => { if (event.persisted) this.#catchUp(); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.#panel?.flush();
      else this.#catchUp();
    });
    // A file dropped by mistake outside a card would take the place of the board.
    for (const type of ['dragover', 'drop'] as const) {
      document.addEventListener(type, (event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        if (type === 'dragover' && !this.#panel?.dialog.contains(event.target as Node)) event.dataTransfer.dropEffect = 'none';
      });
    }
    document.addEventListener('keydown', (event) => {
      const key = event.key.toLowerCase();
      if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey))) return;
      if (isTyping(event.target) || !this.#session.state || document.querySelector('dialog[open]:not(.panel), [role=menu]')) return;
      event.preventDefault();
      void this.#step(key === 'y' || event.shiftKey ? 'redo' : 'undo', { focus: true });
    });
  }

  async start(): Promise<void> {
    await this.#try(async () => {
      await holdTab();
      addEventListener('storage', () => this.#try(() => this.#closedTabs.look()));
      await this.#closedTabs.look();
    });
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

  openCard(id: string): void {
    const state = this.#session.state;
    if (this.#panel || !state) return;
    const drafts = new Drafts(state.id, id);
    const lost = takeLost(drafts, state.cards[id], true);
    const panel = new CardPanel({
      id,
      drafts,
      change: (make, files) => this.#session.change(make, files),
      say: (text) => this.#messages.say(text),
      show: (text, action) => this.#messages.show(text, action),
      offerUndo: (text, before) => this.#offerUndo(text, before),
      keep: (why, words) => this.#keep(why, words),
    }, {
      onMove: (col) => this.moveCard(id, col, Infinity),
      onArchive: () => void this.#archiveCard(id, () => panel.close()),
      onClose: (gone) => this.#closed(drafts, gone),
    });
    if (lost.length) this.#keep('Not saved, because it was changed in another tab:', lost);
    this.#panel = panel;
    panel.open(state);
    // Everything outside an open dialog is out of reach, messages included.
    panel.dialog.append(this.#messages.element);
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
    void this.#archiveCard(id);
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
    void this.#archiveColumn(id);
  }

  /** `only` is the last op of the one action that may be undone. `focus` goes to what has changed. `onDone` runs before it is shown. */
  async #step(kind: 'undo' | 'redo', { only, focus = false, onDone }: { readonly only?: number; readonly focus?: boolean; readonly onDone?: (() => void) | undefined } = {}): Promise<void> {
    const panel = this.#panel;
    this.#stepping += 1;
    const result = await this.#session.step(kind, only, onDone);
    // Closed by this, but it will say so only later.
    if (panel && this.#panel === panel && !panel.dialog.open) await new Promise((done) => { panel.dialog.addEventListener('close', done, { once: true }); });
    this.#stepping -= 1;
    if (!result) return;
    const { seq, state } = result.board;
    const again = kind === 'undo' ? 'redo' : 'undo';
    this.#messages.show(stepMessage(kind, result), result.outcome === 'done'
      ? { label: kind === 'undo' ? 'Redo' : 'Undo', run: () => void this.#step(again, { only: seq, focus: true }) } : undefined);
    if (!focus) return;
    const box = (this.#panel ?? this.#history)?.dialog;
    // The button of the message is gone.
    if (box) return box.contains(document.activeElement) ? undefined : box.querySelector<HTMLElement>('[autofocus]')?.focus();
    const op = result.action.findLast((entry) => !entry.quiet)?.op;
    if (!op || this.#session.state?.id !== state.id) return;
    this.#view?.focusOn(cardOf(op) ?? ('id' in op ? op.id : ''));
  }

  #openHistory(): void {
    const state = this.#session.state;
    if (!state || this.#history) return;
    const buttons = new StepButtons((kind) => void this.#step(kind));
    buttons.update(this.#session.can);
    this.#history = new HistoryDialog(buttons, () => {
      const inside = this.#history?.dialog.contains(this.#messages.element);
      this.#history = null;
      if (inside) this.#root.append(this.#messages.element);
    });
    this.#history.open(state);
    this.#history.dialog.append(this.#messages.element);
  }

  showLostText(text: string): void {
    this.#keep('Not added, because its column is no longer here:', [text]);
  }

  /** `say` describes the board after the change, for screen readers. */
  async #change(make: Change, say?: (state: BoardState) => string | null): Promise<boolean> {
    const saved = await this.#session.change(make);
    const state = this.#session.state;
    const words = saved && state && say?.(state);
    if (words) this.#messages.say(words);
    return saved;
  }

  async #archiveCard(id: string, before?: () => void): Promise<void> {
    const title = this.#session.state?.cards[id]?.title;
    if (!await confirmArchive(`Archive “${title}”?`, 'It leaves the board, but it is not deleted.')) return;
    // Another tab may have been faster.
    const card = this.#session.state?.cards[id];
    if (!card || card.archived) return;
    before?.();
    if (await this.#change(() => [{ t: 'card.archive', id }])) this.#offerUndo(`“${title}” archived`);
  }

  async #archiveColumn(id: string): Promise<void> {
    const { state } = this.#session;
    const name = state?.cols[id]?.name;
    const count = state ? cardsIn(state, id).length : 0;
    const text = count ? `It leaves the board with its ${plural(count, 'card')}, but nothing is deleted.` : 'It leaves the board, but it is not deleted.';
    if (!await confirmArchive(`Archive the column “${name}”?`, text)) return;
    const col = this.#session.state?.cols[id];
    if (!col || col.archived) return;
    if (await this.#change(() => [{ t: 'col.archive', id }])) this.#offerUndo(`Column “${name}” archived, with its cards`);
  }

  #moveCard(id: string, make: Change): Promise<void> {
    return this.#move(make, (state) => {
      const { title, col } = state.cards[id]!;
      return `“${title}” moved to ${state.cols[col]!.name}, position ${indexInColumn(state, id) + 1} of ${cardsIn(state, col).length}`;
    });
  }

  #moveColumn(id: string, make: Change): Promise<void> {
    return this.#move(make, (state) => {
      const columns = columnsOf(state);
      return `Column “${state.cols[id]!.name}” moved, position ${columns.findIndex((col) => col.id === id) + 1} of ${columns.length}`;
    });
  }

  async #move(make: Change, say: (state: BoardState) => string): Promise<void> {
    let moved = false;
    await this.#change((state) => {
      const ops = make(state);
      moved = ops.length > 0;
      return ops;
    }, (state) => (moved ? say(state) : null));
  }

  #offerUndo(text: string, before?: () => void): void {
    const only = this.#session.seq;
    this.#messages.show(text, { label: 'Undo', run: () => void this.#step('undo', { only, focus: true, onDone: before }) });
  }

  #closed(drafts: Drafts, gone: boolean): void {
    this.#panel = null;
    this.#root.append(this.#messages.element);
    // Left for later, if this card was among them.
    void this.#try(() => this.#closedTabs.look());
    if (!gone) return;
    const card = this.#session.state?.cards[drafts.card];
    // Those of an archived card stay with it, too.
    const words = card ? drafts.all().map(([, { text }]) => text) : takeLost(drafts, undefined);
    const text = `This card was ${card ? 'archived' : 'deleted'}${this.#stepping ? '' : ' in another tab'}`;
    if (words.length) this.#keep(`${text}, before this was saved:`, words);
    else this.#messages.show(`${text}.`);
  }

  #keep(why: string, words: readonly string[]): void {
    this.#showRescued(rescue(why, words));
  }

  #showRescued({ id, why, words }: Rescued): void {
    this.#messages.keep(why, words, () => forget(id));
  }

  /** What was being typed, or still to be read, in a tab that is now closed: also this one before a reload. */
  #takeOver(tab: string): void {
    const words = adoptDrafts(tab, this.#panel?.drafts.card);
    for (const rescued of adoptRescued(tab)) this.#showRescued(rescued);
    if (words.length) this.#keep('This was being written in another tab, now closed:', words);
    if (this.#session.state) this.#tidyDrafts();
  }

  /** Saves what can be saved, and shows what no longer has a place. */
  #tidyDrafts(): void {
    this.#savePending();
    void this.#try(async () => {
      const boards = new Set((await listBoards()).map((board) => board.id));
      const state = this.#session.state;
      const words = drafted().filter(({ board, card }) => !boards.has(board) || (board === state?.id && !state.cards[card]))
        .flatMap((drafts) => takeLost(drafts, undefined));
      if (words.length) this.#keep('The card was deleted before this was saved:', words);
    });
  }

  /** What the page had no time to save the last time, for example because it was reloaded. */
  #savePending(): void {
    let pending: ReturnType<typeof pendingOps> = [];
    void this.#session.change((state) => {
      pending = pendingOps(state);
      return pending.map(({ op }) => op);
    }).then((saved) => { if (saved) for (const { done } of pending) done(); });
  }

  #show(state: BoardState): void {
    document.title = `${state.name} · Pocket Kanban`;
    this.#boardName.textContent = state.name;
    this.#heading.hidden = false;
    this.#tools.hidden = false;
    this.#steps.update(this.#session.can);
    this.#history?.buttons.update(this.#session.can);
    this.#history?.update(state);
    if (this.#view?.board !== state.id) {
      this.#tidyDrafts();
      this.#messages.clear();
      this.#view?.destroy();
      this.#view = new BoardView(state.id, this);
      this.#content.replaceChildren(this.#view.element);
    }
    this.#view.render(state);
    if (!this.#panel) return;
    this.#panel.update(state);
    const { drafts } = this.#panel;
    const card = drafts.board === state.id ? state.cards[drafts.card] : undefined;
    const lost = card ? takeLost(drafts, card) : [];
    if (lost.length) this.#keep(`What this belonged to was removed${this.#stepping ? '' : ' in another tab'}:`, lost);
  }

  #catchUp(): void {
    void this.#session.refresh();
    if (this.#session.state) this.#show(this.#session.state);
    else void this.#try(async () => {
      const [latest] = await listBoards();
      if (latest && !this.#session.state) await this.#open(latest.id);
    });
  }

  async #open(id: string): Promise<void> {
    // Saves the title being edited, if any, while its board is still the open one.
    this.#panel?.close();
    this.#history?.dialog.close();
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
    this.#panel?.close();
    this.#history?.dialog.close();
    this.#view?.destroy();
    this.#view = null;
    document.title = 'Pocket Kanban';
    history.replaceState(null, '', location.pathname + location.search);
    this.#heading.hidden = true;
    this.#tools.hidden = true;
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
        // Deleted on purpose, with what was being typed here.
        for (const drafts of drafted()) if (drafts.board === id) takeLost(drafts, undefined);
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
