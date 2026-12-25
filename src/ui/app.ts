import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../board/actions';
import { adoptDrafts, drafted, Drafts, draftTabs, pendingOps, takeLost } from '../board/drafts';
import { adoptRescued, forget, rescue, rescuedTabs, type Rescued } from '../board/rescued';
import { countCards, countFilters, matcher, NO_FILTER, savedFilter, saveFilter, type Filter } from '../board/filter';
import { BoardSession } from '../board/session';
import { ClosedTabs, holdTab } from '../board/tabs';
import { dayOf } from '../board/dates';
import { messageFor } from '../errors';
import { cardOf } from '../history/names';
import { LANGUAGE, languageFor, t } from '../i18n';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf } from '../model/select';
import type { BoardState, Card } from '../model/types';
import { collectBlobs, requestPersistence } from '../storage/blobs';
import { listBoards } from '../storage/boards';
import { settings, watchSettings } from '../settings/settings';
import { applyAppearance } from './appearance';
import { ArchiveList } from './archive-list';
import { BoardDialog } from './board-dialog';
import { BoardView } from './board-view';
import { BoardsMenu } from './boards-menu';
import type { BoardCommands } from './commands';
import { textButton, toolButton } from './parts';
import { confirmArchive } from './dialogs';
import { el, isTyping } from './dom';
import { CardPanel } from './detail/panel';
import { FilterBox } from './filter-box';
import { HelpView } from './help-view';
import { HistoryList } from './history-list';
import { icon } from './icons';
import { leave, takeLeft, whenFree, working } from './language-change';
import { SettingsView } from './settings-view';
import { StepButtons } from './step-buttons';
import { stepMessage } from './step-message';
import { Messages } from './messages';

type Change = (state: BoardState) => readonly Op[];

/** The page of the board: which one is open, its menu, and what each command does. */
export class App implements BoardCommands {
  readonly #messages = new Messages();
  readonly #content = el('div', { class: 'content' });
  readonly #session: BoardSession;
  #view: BoardView | null = null;
  #panel: CardPanel | null = null;
  readonly #closedTabs = new ClosedTabs(() => [...new Set([...draftTabs(), ...rescuedTabs()])], (tab) => this.#takeOver(tab));
  /** The history, the archive or the settings, when open. */
  #over: BoardDialog | null = null;
  #overSteps: StepButtons | null = null;
  /** Once the first board, or the welcome page, is there. Showing it closes what is open over it. */
  readonly #started = Promise.withResolvers<void>();
  readonly #steps = new StepButtons((kind) => void this.#step(kind));
  #filter = NO_FILTER;
  readonly #filters = new FilterBox((filter) => this.#setFilter(filter));
  readonly #boards = new BoardsMenu({
    attempt: (work) => this.#try(work),
    show: (text) => this.#messages.show(text),
    open: (id) => this.#open(id),
    refresh: () => this.#session.refresh(),
  });
  readonly #tools = el('div', { class: 'row', attrs: { hidden: true } }, this.#filters.element, ...this.#steps.elements,
    toolButton('history', t.page.history, () => this.#openHistory()), toolButton('archive', t.page.archive, () => this.#openArchive()));
  /** While undoing: what disappears then is not the work of another tab. */
  #stepping = 0;
  #changingLanguage = false;

  readonly #root: Element;

  constructor(root: Element) {
    this.#root = root;
    applyAppearance(settings());
    root.replaceChildren(
      el('header', { class: 'top' }, el('span', { class: 'brand', attrs: { title: 'Pocket Kanban' } }, icon('logo')), this.#boards.element, this.#tools,
        el('div', { class: 'row app-tools' }, toolButton('settings', t.page.settings, () => void this.#openSettings()), toolButton('help', t.page.help, () => void this.#openHelp()))),
      this.#filters.active.element, this.#content, this.#messages.element,
      el('p', { text: t.page.cardHelp, attrs: { id: 'card-help', hidden: true } }),
      el('p', { text: t.page.columnHelp, attrs: { id: 'column-help', hidden: true } }));
    this.#session = new BoardSession({
      onChange: (state) => this.#show(state),
      onDeleted: () => this.#try(async () => {
        const board = this.#view?.board;
        const words = drafted().filter((drafts) => drafts.board === board).flatMap((drafts) => takeLost(drafts, undefined));
        await this.#openLatest();
        if (words.length) this.#keep(t.said.boardDeletedUnsaved, words);
        else this.#messages.show(t.said.boardDeleted);
      }),
      onError: (error) => this.#messages.show(messageFor(error)),
    });
    watchSettings((next) => {
      if (languageFor(next) !== LANGUAGE) void this.#changeLanguage();
      const { state } = this.#session;
      applyAppearance(next, state?.color);
      if (state) this.#show(state);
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
      if (key === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target) && this.#session.state && !document.querySelector('dialog[open], [role=menu]')) {
        event.preventDefault();
        return this.#filters.open();
      }
      if (key === '?' && !event.ctrlKey && !event.metaKey && !isTyping(event.target) && !document.querySelector('dialog[open], [role=menu]')) {
        event.preventDefault();
        return void this.#openHelp();
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey))) return;
      if (isTyping(event.target) || !this.#session.state || document.querySelector('dialog[open]:not(.panel), dialog[open] :is(.settings, .help), [role=menu]')) return;
      event.preventDefault();
      void this.#step(key === 'y' || event.shiftKey ? 'redo' : 'undo', { focus: true });
    });
  }

  async start(): Promise<void> {
    const left = takeLeft();
    await this.#try(async () => {
      await holdTab();
      if (left) {
        // Every tab has changed language together: each takes back its own texts, before the others can.
        this.#closedTabs.pause();
        this.#takeOver(left.tab);
      }
      addEventListener('storage', () => this.#try(() => this.#closedTabs.look()));
      await this.#closedTabs.look();
    });
    await this.#try(() => this.#openFromAddress());
    this.#started.resolve();
    if (left?.texts.length) {
      if (this.#view?.board === left.board) this.#view!.texts = left.texts;
      else this.showLostTexts(left.texts.map(([, text]) => text));
    }
    if (left?.settings) await this.#reopenSettings();
    await this.#try(async () => {
      await requestPersistence();
      await collectBlobs();
    });
  }

  async addCard(col: string, title: string): Promise<boolean> {
    let id = '';
    const saved = await this.#change((state) => {
      const added = addCard(state, col, title, settings().newCards === 'top' ? 0 : Infinity);
      id = added.id;
      return added.ops;
    }, (state) => t.said.cardAdded(title, state.cols[col]!.name));
    if (saved && !this.#tellIfHidden(id)) this.#content.querySelector(`[data-card="${id}"]`)?.closest('li')?.scrollIntoView({ block: 'nearest' });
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
    if (lost.length) this.#keep(t.said.changedElsewhere, lost);
    this.#panel = panel;
    panel.open(state);
    // Everything outside an open dialog is out of reach, messages included.
    panel.dialog.append(this.#messages.element);
  }

  renameCard(id: string, title: string): Promise<boolean> {
    return this.#change(() => [{ t: 'card.set', id, title }]);
  }

  moveCard(id: string, col: string, index: number): void {
    void this.#moveCard(id, (state) => moveCard(state, id, col, index, this.#matcher(state)));
  }

  nudgeCard(id: string, dx: number, dy: number): void {
    void this.#moveCard(id, (state) => nudgeCard(state, id, dx, dy, this.#matcher(state)));
  }

  archiveCard(id: string): void {
    void this.#archiveCard(id);
  }

  async addColumn(name: string): Promise<boolean> {
    const saved = await this.#change((state) => addColumn(state, name).ops, () => t.said.columnAdded(name));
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
      ? { label: t.buttons[again], run: () => void this.#step(again, { only: seq, focus: true }) } : undefined);
    if (!focus) return;
    const box = (this.#panel ?? this.#over)?.dialog;
    // The button of the message is gone.
    if (box) return box.contains(document.activeElement) ? undefined : box.querySelector<HTMLElement>('[autofocus]')?.focus();
    const op = result.action.findLast((entry) => !entry.quiet)?.op;
    if (!op || this.#session.state?.id !== state.id) return;
    this.#view?.focusOn(cardOf(op) ?? ('id' in op ? op.id : ''));
  }

  #openHistory(): void {
    const steps = new StepButtons((kind) => void this.#step(kind));
    steps.update(this.#session.can);
    this.#overSteps = steps;
    this.#openOver(t.page.history, new HistoryList(t.history.empty), steps.elements);
  }

  #openArchive(): void {
    const board = this.#session.state?.id;
    this.#openOver(t.page.archive, new ArchiveList({
      // The browser's history may have led to another board while a question was open.
      change: async (make) => this.#session.state?.id === board && this.#session.change(make),
      show: (text) => this.#messages.show(text),
      offerUndo: (text) => this.#offerUndo(text),
      forget: (cards) => { for (const drafts of drafted()) if (drafts.board === board && cards.includes(drafts.card)) takeLost(drafts, undefined); },
    }));
  }

  async #openSettings(): Promise<void> {
    await this.#started.promise;
    this.#openOver(t.page.settings, new SettingsView({ show: (text) => this.#messages.show(text), say: (text) => this.#messages.say(text), exportBoard: this.#boards.exportBoard, importBoard: this.#boards.chooseFile }));
  }

  async #openHelp(): Promise<void> {
    await this.#started.promise;
    this.#openOver(t.page.help, new HelpView());
  }

  /** The page is loaded again, as its language never changes: when nothing would be interrupted, or lost. */
  async #changeLanguage(): Promise<void> {
    if (this.#changingLanguage) return;
    this.#changingLanguage = true;
    const needed = (): boolean => languageFor(settings()) !== LANGUAGE;
    try {
      await this.#started.promise;
      await whenFree(needed);
      if (!needed()) return;
      const inSettings = Boolean(this.#over?.dialog.querySelector('.settings'));
      this.#panel?.close();
      if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
      // After the changes that are still being saved. If one is refused, its text is back in its field.
      await this.#session.change(() => []);
      await whenFree(needed);
      if (!needed()) return;
      leave({ settings: inSettings, board: this.#view?.board ?? null, texts: [...this.#view?.texts ?? []].map(([id, text]) => [id, text]) });
      location.reload();
    } finally {
      this.#changingLanguage = false;
    }
  }

  /** Where the user was, on the language just chosen. */
  async #reopenSettings(): Promise<void> {
    await this.#openSettings();
    this.#over?.dialog.querySelector('select')?.focus();
  }

  #openOver(title: string, content: ConstructorParameters<typeof BoardDialog>[0]['content'], tools: readonly HTMLElement[] = []): void {
    const state = this.#session.state;
    if (this.#over) return;
    const over = new BoardDialog({ title, content, tools, onClose: () => {
      this.#over = null;
      this.#overSteps = null;
      // Unless they are already in what was opened next.
      if (over.dialog.contains(this.#messages.element)) this.#root.append(this.#messages.element);
    } });
    this.#over = over;
    over.open(state);
    // Everything outside an open dialog is out of reach, messages included.
    over.dialog.append(this.#messages.element);
  }

  #matcher(state: BoardState): (card: Card) => boolean {
    return matcher(state, this.#filter, dayOf(new Date()));
  }

  #setFilter(filter: Filter): void {
    const state = this.#session.state;
    if (!state) return;
    this.#filter = filter;
    saveFilter(state.id, filter);
    this.#show(state);
    const { shown, total } = countCards(state, filter, dayOf(new Date()));
    this.#messages.say(countFilters(filter) ? t.said.filtered(shown, total) : t.said.notFiltered);
  }

  /** What the user has just put on the board must not seem lost. */
  #tellIfHidden(id: string): boolean {
    const state = this.#session.state;
    const card = state?.cards[id];
    if (!state || !card || card.archived || this.#matcher(state)(card)) return false;
    this.#messages.show(t.said.cardHidden(card.title, state.cols[card.col]!.name), { label: t.buttons.clearFilters, run: () => {
      this.#filters.clear();
      this.#view?.focusOn(id);
    } });
    return true;
  }

  showLostTexts(texts: readonly string[]): void {
    this.#keep(t.said.noColumn, texts);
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
    if (title === undefined || !await confirmArchive(t.archiving.card(title), t.archiving.notDeleted)) return;
    // Another tab may have been faster.
    const card = this.#session.state?.cards[id];
    if (!card || card.archived) return;
    before?.();
    if (await this.#change(() => [{ t: 'card.archive', id }])) this.#offerUndo(t.said.cardArchived(title));
  }

  async #archiveColumn(id: string): Promise<void> {
    const { state } = this.#session;
    const name = state?.cols[id]?.name;
    if (!state || name === undefined) return;
    const count = cardsIn(state, id).length;
    if (!await confirmArchive(t.archiving.column(name), count ? t.archiving.withCards(count) : t.archiving.notDeleted)) return;
    const col = this.#session.state?.cols[id];
    if (!col || col.archived) return;
    if (await this.#change(() => [{ t: 'col.archive', id }])) this.#offerUndo(t.said.columnArchived(name));
  }

  async #moveCard(id: string, make: Change): Promise<void> {
    const moved = await this.#move(make, (state) => {
      const { title, col } = state.cards[id]!;
      return t.said.cardMoved(title, state.cols[col]!.name, indexInColumn(state, id) + 1, cardsIn(state, col).length);
    });
    // In its panel it is in full view: it is said when that is closed.
    if (moved && !this.#panel) this.#tellIfHidden(id);
  }

  async #moveColumn(id: string, make: Change): Promise<void> {
    await this.#move(make, (state) => {
      const columns = columnsOf(state);
      return t.said.columnMoved(state.cols[id]!.name, columns.findIndex((col) => col.id === id) + 1, columns.length);
    });
  }

  async #move(make: Change, say: (state: BoardState) => string): Promise<boolean> {
    let moved = false;
    const saved = await this.#change((state) => {
      const ops = make(state);
      moved = ops.length > 0;
      return ops;
    }, (state) => (moved ? say(state) : null));
    return saved && moved;
  }

  #offerUndo(text: string, before?: () => void): void {
    const only = this.#session.seq;
    this.#messages.show(text, { label: t.buttons.undo, run: () => void this.#step('undo', { only, focus: true, onDone: before }) });
  }

  #closed(drafts: Drafts, gone: boolean): void {
    this.#panel = null;
    this.#root.append(this.#messages.element);
    // Left for later, if this card was among them.
    void this.#try(() => this.#closedTabs.look());
    if (!gone) return void this.#tellIfHidden(drafts.card);
    const card = this.#session.state?.cards[drafts.card];
    // Those of an archived card stay with it, too.
    const words = card ? drafts.all().map(([, { text }]) => text) : takeLost(drafts, undefined);
    const text = t.said.cardGone(card !== undefined, !this.#stepping, words.length > 0);
    if (words.length) this.#keep(text, words);
    else this.#messages.show(text);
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
    if (words.length) this.#keep(t.said.fromClosedTab, words);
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
      if (words.length) this.#keep(t.said.cardDeletedUnsaved, words);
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
    applyAppearance(settings(), state.color);
    this.#boards.update(state);
    this.#tools.hidden = false;
    this.#steps.update(this.#session.can);
    this.#overSteps?.update(this.#session.can);
    this.#over?.update(state);
    if (this.#view?.board !== state.id) {
      this.#filter = savedFilter(state.id);
      this.#filters.close();
      this.#tidyDrafts();
      this.#messages.clear();
      this.#view?.destroy();
      this.#view = new BoardView(state.id, this);
      this.#content.replaceChildren(this.#view.element);
    }
    this.#filters.update(state, this.#filter);
    this.#view.render(state, this.#matcher(state));
    if (!this.#panel) return;
    this.#panel.update(state);
    const { drafts } = this.#panel;
    const card = drafts.board === state.id ? state.cards[drafts.card] : undefined;
    const lost = card ? takeLost(drafts, card) : [];
    if (lost.length) this.#keep(t.said.partRemoved(!this.#stepping), lost);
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
    this.#over?.dialog.close();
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
    this.#over?.dialog.close();
    this.#view?.destroy();
    this.#view = null;
    document.title = 'Pocket Kanban';
    applyAppearance(settings());
    history.replaceState(null, '', location.pathname + location.search);
    this.#boards.update(null);
    this.#tools.hidden = true;
    this.#filters.active.element.hidden = true;
    this.#content.replaceChildren(el('main', { class: 'welcome' },
      el('h1', { text: t.page.welcome }),
      el('p', { text: t.page.welcomeText }),
      textButton(t.page.createBoard, () => void this.#boards.create(), 'primary'), textButton(t.page.importBoard, this.#boards.chooseFile)));
  }

  async #try(work: () => Promise<void>): Promise<void> {
    try {
      await working(work);
    } catch (error) {
      this.#messages.show(messageFor(error));
    }
  }
}
