import { addCard, addColumn, indexInColumn, moveCard, moveColumn, nudgeCard, nudgeColumn } from '../board/actions';
import { adoptDrafts, drafted, Drafts, draftTabs, pendingOps, takeLost } from '../board/drafts';
import { adoptRescued, forget, rescue, rescuedTabs, type Rescued } from '../board/rescued';
import { countCards, countFilters, matcher, NO_FILTER, savedFilter, saveFilter, type Filter } from '../board/filter';
import type { Mark, OpenBoard } from '../board/open-board';
import { ClosedTabs, holdTab } from '../board/tabs';
import { cardOfTrail, goOn, startTrail, type Trail } from '../board/trail';
import { dayOf } from '../board/dates';
import { nudgeNote, placeNote } from '../board/whiteboards';
import { messageFor } from '../errors';
import { cardOf } from '../history/names';
import { LANGUAGE, languageFor, t } from '../i18n';
import type { Op } from '../model/schema';
import { cardsIn, columnsOf, isOnBoard } from '../model/select';
import type { BoardState, Card, Spot } from '../model/types';
import { settings, watchSettings } from '../settings/settings';
import { isReading, setReading } from './access';
import { applyAppearance } from './appearance';
import { ArchiveList } from './archive-list';
import { BoardDialog, type BoardDialogContent } from './board-dialog';
import type { BoardCommands, ColumnKind } from './commands';
import { askForecastRules } from './forecast-rules';
import { toolButton } from './parts';
import { confirmArchive } from './dialogs';
import { el, isTyping } from './dom';
import { CardSteps } from './detail/card-steps';
import { CardPanel } from './detail/panel';
import { FilterBox } from './filter-box';
import { HelpView } from './help-view';
import { HistoryList } from './history-list';
import type { BoardEvents, BoardHost, MakeHost } from './host';
import { icon } from './icons';
import { leave, takeLeft, whenFree, working } from './language-change';
import { SettingsView } from './settings-view';
import { NOTICES_HASH, targetOf } from './places';
import { Stage } from './stage';
import { StepButtons } from './step-buttons';
import { stepMessage } from './step-message';
import { withMentions } from './mentions';
import { Messages } from './messages';
import { Views } from './views';
import { spokenPlace } from './whiteboard-view';

type Change = (state: BoardState) => readonly Op[];

/** The page of the board: which one is open, its menu, and what each command does. */
export class App implements BoardCommands {
  readonly #messages = new Messages();
  readonly #content = el('div', { class: 'content' });
  readonly #host: BoardHost;
  readonly #board: OpenBoard;
  /** The board shown, or on its way here. */
  #current: string | null = null;
  #view: Stage | null = null;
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
  readonly #views = new Views({
    change: (make) => this.#change(make),
    offerUndo: (text) => this.#offerUndo(text),
    onChoice: () => {
      const { state } = this.#board;
      if (!state) return;
      this.#show(state);
      if (this.#views.choice.lines && !this.#view!.linked) this.#messages.show(t.needs.noLines);
    },
  });
  readonly #tools = el('div', { class: 'row', attrs: { hidden: true } }, this.#views.button, this.#filters.element, this.#views.linesButton, ...this.#steps.elements,
    toolButton('history', t.page.history, () => this.#openHistory()), toolButton('archive', t.page.archive, () => this.#openArchive()));
  /** While undoing: what disappears then is not the work of another tab. */
  #stepping = 0;
  #changingLanguage = false;
  /** The card to open as soon as this one is closed, and which way the user is going through those already seen. */
  #next: { readonly trail: Trail; readonly by?: -1 | 1 } | null = null;
  #trail: Trail | null = null;
  /** For screen readers: what can be done with the keys. */
  readonly #cardHelp = el('p', { attrs: { id: 'card-help', hidden: true } });
  readonly #columnHelp = el('p', { attrs: { id: 'column-help', hidden: true } });

  readonly #root: Element;

  constructor(root: Element, makeHost: MakeHost) {
    this.#root = root;
    applyAppearance(settings());
    this.#host = makeHost({
      events: this.#events(),
      attempt: (work) => this.#try(work),
      show: (text, action) => this.#messages.show(text, action),
      keep: (why, words, onClose, buttons) => this.#messages.keep(why, words, onClose, buttons),
      open: (id) => this.#open(id),
      openLatest: () => this.#openLatest(),
      openCard: (board, card) => this.#goTo(board, card),
      openOver: (title, content) => this.#openOver(title, content),
      setAside: () => this.#setAside(),
      typing: () => this.#view?.texts.length ?? 0,
    });
    this.#board = this.#host.board;
    root.replaceChildren(
      el('header', { class: 'top' }, el('span', { class: 'brand', attrs: { title: 'Pocket Kanban' } }, icon('logo')), this.#host.menu.element, this.#tools,
        el('div', { class: 'row app-tools' }, ...this.#host.tools, toolButton('settings', t.page.settings, () => void this.#openSettings()),
          toolButton('help', t.page.help, () => void this.#openHelp()), ...this.#host.lastTools)),
      this.#filters.active.element, this.#content, this.#messages.element,
      this.#cardHelp, this.#columnHelp);
    this.#setAccess(false);
    this.#listen();
  }

  #events(): BoardEvents {
    return {
      onChange: (state) => this.#show(state),
      onError: (error) => this.#messages.show(messageFor(error)),
      onGone: (text, unsaved) => void this.#try(async () => {
        const words = this.#takeDrafts(this.#current);
        await this.#openLatest();
        if (words.length) this.#keep(unsaved, words);
        else this.#messages.show(text);
      }),
      onLogged: () => {
        const { state } = this.#board;
        this.#panel?.onLogged();
        if (state) this.#over?.update(state);
      },
    };
  }

  #listen(): void {
    watchSettings((next) => {
      if (languageFor(next) !== LANGUAGE) void this.#changeLanguage();
      const { state } = this.#board;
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
      if (key === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target) && this.#board.state && !document.querySelector('dialog[open], [role=menu]')) {
        event.preventDefault();
        return this.#filters.open();
      }
      if (key === '?' && !event.ctrlKey && !event.metaKey && !isTyping(event.target) && !document.querySelector('dialog[open], [role=menu]')) {
        event.preventDefault();
        return void this.#openHelp();
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey))) return;
      if (isTyping(event.target) || !this.#board.state || isReading() || document.querySelector('dialog[open]:not(.panel), dialog[open] :is(.settings, .help), [role=menu]')) return;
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
    await this.#try(() => this.#host.started());
  }

  async addCard(col: string, title: string): Promise<boolean> {
    let id = '';
    const saved = await this.#write(title, (state) => {
      const added = addCard(state, col, title, settings().newCards === 'top' ? 0 : Infinity);
      id = added.id;
      return added.ops;
    }, (state) => t.said.cardAdded(title, state.cols[col]!.name));
    if (saved && !this.#tellIfHidden(id)) this.#view?.reveal(id);
    return saved;
  }

  openCard(id: string, trail = startTrail(id), by?: -1 | 1): void {
    const state = this.#board.state;
    if (this.#panel || !state) return;
    const drafts = new Drafts(state.id, id);
    const lost = takeLost(drafts, state.cards[id], true);
    const steps = new CardSteps(trail, (to, way) => { this.#next = { trail: to, by: way }; panel.close(); });
    const panel = new CardPanel({
      id,
      drafts,
      me: this.#board.me,
      change: (make, files) => this.#board.change(make, files),
      file: (sha) => this.#board.file(sha),
      history: (count, card) => this.#board.history(count, card),
      say: (text) => this.#messages.say(text),
      show: (text, action) => this.#messages.show(text, action),
      offerUndo: (text, before) => this.#offerUndo(text, before),
      ...(this.#host.people ? { people: () => this.#host.people!() } : {}),
      openOther: (other) => this.#openNext(other),
      keep: (why, words) => this.#keep(why, words),
    }, steps, {
      onMove: (col) => this.moveCard(id, col, Infinity),
      onArchive: () => void this.#archiveCard(id, () => panel.close()),
      onClose: (gone) => this.#closed(drafts, gone),
    });
    if (lost.length) this.#keep(t.said.changedElsewhere, lost);
    this.#panel = panel;
    this.#trail = trail;
    this.#host.onCard?.({ board: state.id, card: id });
    panel.open(state);
    // Everything outside an open dialog is out of reach, messages included.
    panel.dialog.append(this.#messages.element);
    if (by) steps.focus(by);
  }

  /** From the card that is open. */
  #openNext(card: string): void {
    this.#next = { trail: goOn(this.#trail!, card) };
    this.#panel!.close();
  }

  renameCard(id: string, title: string): Promise<boolean> {
    return this.#write(title, () => [{ t: 'card.set', id, title }]);
  }

  moveCard(id: string, col: string, index: number): void {
    void this.#moveCard(id, (state) => moveCard(state, id, col, index, this.#matcher(state)));
  }

  nudgeCard(id: string, dx: number, dy: number): void {
    void this.#moveCard(id, (state) => nudgeCard(state, id, dx, dy, this.#matcher(state)));
  }

  placeNote(id: string, whiteboard: string, at: Spot | null): void {
    void this.#moveNote(id, whiteboard, (state) => placeNote(state, id, whiteboard, at));
  }

  nudgeNote(id: string, whiteboard: string, dx: number, dy: number): void {
    void this.#moveNote(id, whiteboard, (state) => nudgeNote(state, id, whiteboard, dx, dy));
  }

  archiveCard(id: string): void {
    void this.#archiveCard(id);
  }

  async addColumn(name: string): Promise<boolean> {
    const saved = await this.#write(name, (state) => addColumn(state, name).ops, () => t.said.columnAdded(name));
    if (saved) this.#content.querySelector('.new-column')?.scrollIntoView({ inline: 'nearest' });
    return saved;
  }

  renameColumn(id: string, name: string): Promise<boolean> {
    return this.#write(name, () => [{ t: 'col.set', id, name }]);
  }

  setColumnKind(id: string, kind: ColumnKind): void {
    void this.#change(() => [{ t: 'col.set', id, ...kind }]);
  }

  changeForecastRules(): void {
    const board = this.#board.state!;
    void askForecastRules(board.forecast).then((op) => { if (op && this.#board.state?.id === board.id) void this.#change(() => [op]); });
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

  /** `only` is the one action that may be undone. `focus` goes to what has changed. `onDone` runs before it is shown. */
  async #step(kind: 'undo' | 'redo', { only, focus = false, onDone }: { readonly only?: Mark | null; readonly focus?: boolean; readonly onDone?: (() => void) | undefined } = {}): Promise<void> {
    const panel = this.#panel;
    this.#stepping += 1;
    const result = await this.#board.step(kind, only ?? undefined, onDone);
    const again = kind === 'undo' ? 'redo' : 'undo';
    const opposite = this.#board.next(again);
    // Closed by this, but it will say so only later.
    if (panel && this.#panel === panel && !panel.dialog.open) await new Promise((done) => { panel.dialog.addEventListener('close', done, { once: true }); });
    this.#stepping -= 1;
    if (!result) return;
    const { state } = result.board;
    this.#messages.show(stepMessage(kind, result), result.outcome === 'done'
      ? { label: t.buttons[again], run: () => void this.#step(again, { only: opposite, focus: true }) } : undefined);
    if (!focus) return;
    const box = (this.#panel ?? this.#over)?.dialog;
    // The button of the message is gone.
    if (box) return box.contains(document.activeElement) ? undefined : box.querySelector<HTMLElement>('[autofocus]')?.focus();
    const op = result.action.findLast((entry) => !entry.quiet)?.op;
    if (!op || this.#board.state?.id !== state.id) return;
    this.#view?.focusOn(cardOf(op) ?? ('id' in op ? op.id : ''));
  }

  #openHistory(): void {
    const steps = new StepButtons((kind) => void this.#step(kind));
    steps.update(this.#board.can);
    this.#overSteps = steps;
    this.#openOver(t.page.history, new HistoryList(this.#board, t.history.empty), steps.elements);
  }

  #openArchive(): void {
    const board = this.#board.state?.id;
    this.#openOver(t.page.archive, new ArchiveList({
      // The browser's history may have led to another board while a question was open.
      change: async (make) => this.#board.state?.id === board && this.#board.change(make),
      show: (text) => this.#messages.show(text),
      offerUndo: (text) => this.#offerUndo(text),
      forget: (cards) => { for (const drafts of drafted()) if (drafts.board === board && cards.includes(drafts.card)) takeLost(drafts, undefined); },
    }));
  }

  async #openSettings(): Promise<void> {
    await this.#started.promise;
    this.#openOver(t.page.settings, new SettingsView({ ...this.#host.settings, show: (text) => this.#messages.show(text), say: (text) => this.#messages.say(text) }));
  }

  async #openHelp(): Promise<void> {
    await this.#started.promise;
    this.#openOver(t.page.help, new HelpView(this.#host.help));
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
      await this.#board.change(() => []);
      await whenFree(needed);
      if (!needed()) return;
      this.#setAside(inSettings);
      location.reload();
    } finally {
      this.#changingLanguage = false;
    }
  }

  /** What is being typed waits for the next page: in the drafts, or here. */
  #setAside(settingsOpen = false): void {
    this.#panel?.close();
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    leave({ settings: settingsOpen, board: this.#view?.board ?? null, texts: [...this.#view?.texts ?? []].map(([id, text]) => [id, text]) });
  }

  /** Where the user was, on the language just chosen. */
  async #reopenSettings(): Promise<void> {
    await this.#openSettings();
    this.#over?.dialog.querySelector('select')?.focus();
  }

  #openOver(title: string, content: BoardDialogContent, tools: readonly HTMLElement[] = []): void {
    const state = this.#board.state;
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
    const state = this.#board.state;
    if (!state) return;
    this.#filter = filter;
    saveFilter(state.id, filter);
    this.#show(state);
    const { shown, total } = countCards(state, filter, dayOf(new Date()));
    this.#messages.say(countFilters(filter) ? t.said.filtered(shown, total) : t.said.notFiltered);
  }

  /** What the user has just put on the board must not seem lost. */
  #tellIfHidden(id: string): boolean {
    const state = this.#board.state;
    const card = state?.cards[id];
    if (!state || !card || card.archived || this.#matcher(state)(card)) return false;
    this.#messages.show(t.said.cardHidden(card.title, state.cols[card.col]!.name), { label: t.buttons.clearFilters, run: () => {
      this.#filters.clear();
      this.#view?.focusOn(id);
    } });
    return true;
  }

  showLostTexts(texts: readonly string[], gone?: 'column' | 'whiteboard'): void {
    this.#keep(gone === undefined ? t.said.notAdded : gone === 'column' ? t.said.noColumn : t.whiteboards.notAdded, texts);
  }

  /** `say` describes the board after the change, for screen readers. */
  async #change(make: Change, say?: (state: BoardState) => string | null): Promise<boolean> {
    const saved = await this.#board.change(make);
    const state = this.#board.state;
    const words = saved && state && say?.(state);
    if (words) this.#messages.say(words);
    return saved;
  }

  /** A text that the user has just written: if the board does not take it any more, it is not lost. */
  async #write(text: string, make: Change, say?: (state: BoardState) => string | null): Promise<boolean> {
    if (!this.#host.shared || (this.#board.state && !this.#board.readOnly)) return this.#change(make, say);
    this.#keep(this.#board.readOnly ? t.org.said.readOnlyUnsaved : t.org.said.notSaved, [text]);
    return true;
  }

  async #archiveCard(id: string, before?: () => void): Promise<void> {
    const title = this.#board.state?.cards[id]?.title;
    if (title === undefined || !await confirmArchive(t.archiving.card(title), t.archiving.notDeleted)) return;
    // Another tab may have been faster.
    const card = this.#board.state?.cards[id];
    if (!card || card.archived) return;
    before?.();
    if (await this.#change(() => [{ t: 'card.archive', id }])) this.#offerUndo(t.said.cardArchived(title));
  }

  async #archiveColumn(id: string): Promise<void> {
    const { state } = this.#board;
    const name = state?.cols[id]?.name;
    if (!state || name === undefined) return;
    const count = cardsIn(state, id).length;
    if (!await confirmArchive(t.archiving.column(name), count ? t.archiving.withCards(count) : t.archiving.notDeleted)) return;
    const col = this.#board.state?.cols[id];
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

  async #moveNote(id: string, whiteboard: string, make: Change): Promise<void> {
    let fromDock = false;
    await this.#move((state) => {
      fromDock = !state.cards[id]?.places[whiteboard];
      return make(state);
    }, (state) => spokenPlace(state.cards[id]!, whiteboard, fromDock));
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
    const only = this.#board.next('undo');
    this.#messages.show(text, { label: t.buttons.undo, run: () => void this.#step('undo', { only, focus: true, onDone: before }) });
  }

  /** On a shared board it may have been anybody. */
  get #byAnotherTab(): boolean {
    return !this.#stepping && !this.#host.shared;
  }

  #closed(drafts: Drafts, gone: boolean): void {
    this.#panel = null;
    this.#host.onCard?.(null);
    this.#root.append(this.#messages.element);
    const next = this.#next;
    this.#next = null;
    // Left for later, if this card was among them.
    void this.#try(() => this.#closedTabs.look());
    if (!gone && next && this.#board.state?.cards[cardOfTrail(next.trail)]) return this.openCard(cardOfTrail(next.trail), next.trail, next.by);
    if (!gone) return void this.#tellIfHidden(drafts.card);
    const card = this.#board.state?.cards[drafts.card];
    // Those of an archived card stay with it, too.
    const words = card ? drafts.all().map(([, { text }]) => text) : takeLost(drafts, undefined);
    const text = t.said.cardGone(card !== undefined, this.#byAnotherTab, words.length > 0);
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
    if (this.#board.state) this.#tidyDrafts();
  }

  /** What was being typed in the cards of a board, that will not be saved. */
  #takeDrafts(board: string | null): readonly string[] {
    return drafted().filter((drafts) => drafts.board === board).flatMap((drafts) => takeLost(drafts, undefined));
  }

  /** Saves what can be saved, and shows what no longer has a place. */
  #tidyDrafts(): void {
    if (this.#board.readOnly) {
      const words = this.#takeDrafts(this.#current);
      if (words.length) this.#keep(t.org.said.readOnlyUnsaved, words);
    } else {
      void this.#try(() => this.#savePending());
    }
    void this.#try(async () => {
      const [mine, others] = await Promise.all([this.#host.list(), this.#host.elsewhere?.()]);
      const boards = new Set([...mine.map((board) => board.id), ...(others ?? [])]);
      const state = this.#board.state;
      const words = drafted().filter(({ board, card }) => !boards.has(board) || (board === state?.id && !state.cards[card]))
        .flatMap((drafts) => takeLost(drafts, undefined));
      if (words.length) this.#keep(t.said.cardDeletedUnsaved, words);
    });
  }

  /** What the page had no time to save the last time, for example because it was reloaded. */
  async #savePending(): Promise<void> {
    const board = this.#current;
    // What was kept here may not know yet everybody who can be mentioned.
    if (!drafted().some((drafts) => drafts.board === board)) return;
    await this.#host.arrived?.();
    if (this.#board.state?.id !== board || this.#board.readOnly) return;
    let pending: ReturnType<typeof pendingOps> = [];
    const saved = await this.#board.change((state) => {
      pending = pendingOps(state);
      return pending.map(({ op }) => (this.#host.people ? withMentions(op, state, this.#board.me) : op));
    });
    if (saved) for (const { done } of pending) done();
  }

  /** The page follows what the person can do on the board, also if it changes while they are using it. */
  #setAccess(reading: boolean): void {
    setReading(reading);
    this.#cardHelp.textContent = reading ? t.org.cardHelp : t.page.cardHelp;
    this.#columnHelp.textContent = reading ? '' : t.page.columnHelp;
  }

  #followAccess(state: BoardState): void {
    const { readOnly } = this.#board;
    if (readOnly === isReading()) return;
    const same = this.#view?.board === state.id;
    // It has been made for what the person could do until now.
    if (same) this.#panel?.close();
    this.#setAccess(readOnly);
    if (!same) return;
    // What was said before about it no longer holds.
    this.#messages.clear();
    const words = readOnly ? [...this.#view!.takeTexts(), ...this.#takeDrafts(state.id)] : [];
    if (words.length) this.#keep(t.org.said.readOnlyUnsaved, words);
    else this.#messages.show(readOnly ? t.org.said.readOnly : t.org.said.canEdit);
  }

  #show(state: BoardState): void {
    this.#followAccess(state);
    document.title = `${state.name} · Pocket Kanban`;
    applyAppearance(settings(), state.color);
    this.#host.menu.update(state);
    this.#tools.hidden = false;
    this.#steps.update(this.#board.can);
    this.#overSteps?.update(this.#board.can);
    this.#over?.update(state);
    if (this.#view?.board !== state.id) {
      this.#filter = savedFilter(state.id);
      this.#filters.close();
      this.#tidyDrafts();
      this.#view?.destroy();
      this.#view = new Stage(state.id, this);
      this.#content.replaceChildren(this.#view.element);
    }
    this.#filters.update(state, this.#filter);
    this.#views.update(state);
    this.#view.render(state, this.#matcher(state), this.#views.choice);
    if (!this.#panel) return;
    this.#panel.update(state);
    const { drafts } = this.#panel;
    const card = drafts.board === state.id ? state.cards[drafts.card] : undefined;
    const lost = card ? takeLost(drafts, card) : [];
    if (lost.length) this.#keep(t.said.partRemoved(this.#byAnotherTab), lost);
  }

  #catchUp(): void {
    void this.#board.refresh();
    if (this.#board.state) this.#show(this.#board.state);
    else if (this.#current === null) void this.#try(async () => {
      const [latest] = await this.#host.list();
      if (latest && this.#current === null) await this.#open(latest.id);
    });
  }

  async #open(id: string): Promise<void> {
    // Saves the title being edited, if any, while its board is still the open one.
    this.#panel?.close();
    this.#over?.dialog.close();
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.#messages.clear();
    const before = this.#current;
    this.#current = id;
    try {
      await this.#board.open(id);
    } catch (error) {
      if (this.#current === id) this.#current = before;
      throw error;
    }
    // Another one may have been chosen while this was on its way.
    if (this.#current !== id) return;
    this.#showAddress(id);
    if (!this.#board.state) this.#empty(id, [el('p', { text: t.org.opening, attrs: { role: 'status' } })]);
  }

  async #openFromAddress(): Promise<void> {
    const { hash } = location;
    const target = targetOf(hash);
    if (hash === NOTICES_HASH && this.#host.showNotices) {
      if (this.#current === null) await this.#openLatest();
      else this.#showAddress(this.#current);
      return this.#host.showNotices();
    }
    if (target && target.board === this.#current && !target.card) return;
    if (!target || !(await this.#host.list()).some((board) => board.id === target.board)) {
      await this.#openLatest();
      return target?.card ? this.#messages.show(t.org.notices.gone) : undefined;
    }
    await (target.card ? this.#goTo(target.board, target.card) : this.#open(target.board));
  }

  /** Not a new step in the history: Back leaves the board instead of going through all those opened. */
  #showAddress(board: string): void { history.replaceState(null, '', `#${board}`); }

  async #goTo(board: string, card: string): Promise<void> {
    if (board === this.#current) {
      this.#showAddress(board);
      this.#over?.dialog.close();
    } else await this.#open(board);
    const isThere = (): boolean => this.#board.state?.id === board && isOnBoard(this.#board.state, card);
    // It may be newer than what was already here. Without a connection nobody can know.
    if (!isThere() && await this.#host.arrived?.() === false) return this.#current === board ? this.#messages.show(t.org.problems.offline) : undefined;
    if (this.#current !== board || this.#panel?.drafts.card === card) return;
    if (!isThere()) return this.#messages.show(t.org.notices.gone);
    if (!this.#panel) return this.openCard(card);
    this.#openNext(card);
  }

  async #openLatest(): Promise<void> {
    const [latest] = await this.#host.list();
    if (latest) await this.#open(latest.id);
    else this.#welcome();
  }

  #welcome(): void {
    this.#panel?.close();
    this.#over?.dialog.close();
    this.#current = null;
    history.replaceState(null, '', location.pathname + location.search);
    this.#empty(undefined, this.#host.welcome());
  }

  /** There is no board to show, or not yet. */
  #empty(opening: string | undefined, content: readonly Node[]): void {
    this.#view?.destroy();
    this.#view = null;
    document.title = 'Pocket Kanban';
    applyAppearance(settings());
    this.#host.menu.update(null, opening);
    this.#tools.hidden = true;
    this.#filters.active.element.hidden = true;
    this.#content.replaceChildren(el('main', { class: 'welcome' }, ...content));
  }

  async #try(work: () => Promise<void>): Promise<void> {
    try {
      await working(work);
    } catch (error) {
      this.#messages.show(messageFor(error));
    }
  }
}
