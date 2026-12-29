import { drafted, takeLost } from '../../board/drafts';
import { messageFor } from '../../errors';
import { exportShared } from '../../copying/export-shared';
import { t } from '../../i18n';
import { columnsOf } from '../../model/select';
import type { Me, SharedBoardInfo, Space } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import { OrgError } from '../../org/error';
import { columnOps } from '../../settings/new-columns';
import { collectBlobs, requestPersistence } from '../../storage/blobs';
import { dismissLost, endShared, lostBy } from '../../storage/shared';
import { remoteBoard } from '../../sync/http-remote';
import type { Remote } from '../../sync/remote';
import { SharedBoards } from '../../sync/shared-boards';
import { confirmAction, confirmDelete, confirmExport } from '../dialogs';
import { el } from '../dom';
import type { HelpOptions } from '../help-view';
import type { BoardHost, MakeHost, PageTools } from '../host';
import { openMenu } from '../menu';
import { textButton, toolButton } from '../parts';
import { saveAs } from '../save-as';
import { AdminView, type AdminTab } from './admin-view';
import { extensionHelp } from './extension-help';
import type { Home } from './home';
import { NoticeCenter } from './notice-center';
import { showLost } from './lost-changes';
import { ProfileView } from './profile-view';
import { SharedMenu } from './shared-menu';
import { isEnding } from './space-bar';
import { StatusButton } from './status-button';

/** Menus do not wait longer for what may have changed on the server. */
const PATIENCE = 1_500;

export interface SignedIn {
  readonly home: Home;
  readonly api: OrgApi;
  readonly me: Me;
  readonly boards: readonly SharedBoardInfo[];
  readonly version: string;
}

/** The same help as for the boards of this browser, where it is the same. */
function helpOf(version: string): HelpOptions {
  const { popup: _, sharing: __, start, undo, settings, data, ...rest } = t.help.sections;
  const { help } = t.org;
  return {
    version,
    sections: {
      start: { ...start, text: [...start.text.slice(0, -1), help.board] }, ...rest,
      undo: { ...undo, text: help.undo }, settings: { ...settings, text: [help.settings] }, data: { ...data, title: help.dataTitle, text: help.data },
    },
  };
}

/** The boards of an Org, on its server, for a person who has signed in. */
export class SharedHost implements BoardHost {
  readonly shared = true;
  readonly board: SharedBoards;
  readonly menu: BoardHost['menu'];
  readonly tools: readonly HTMLElement[];
  readonly lastTools: readonly HTMLElement[];
  readonly settings: BoardHost['settings'];
  readonly help: HelpOptions;
  readonly #page: PageTools;
  readonly #api: OrgApi;
  readonly #home: Home;
  readonly #boards: SharedMenu;
  readonly #status: StatusButton;
  readonly #notices: NoticeCenter;
  #me: Me;
  /** As far as it is known. */
  #known: readonly SharedBoardInfo[];
  /** Just read. */
  #fresh = true;
  /** By this person, right now. */
  readonly #deleted = new Set<string>();
  /** The page is about to be loaded again. */
  #leaving = false;

  constructor(page: PageTools, { home, api, me, boards, version }: SignedIn) {
    this.#page = page;
    this.#home = home;
    this.settings = home.settings;
    this.#api = api;
    this.#me = me;
    this.#known = boards;
    this.help = helpOf(version);
    this.board = this.#sharedBoards();
    this.#status = new StatusButton(page.show, () => home.outdated(api).catch((error: unknown) => ({ text: messageFor(error) })));
    this.#boards = new SharedMenu({
      attempt: this.#attempt, open: page.open,
      look: async () => {
        await this.#look();
        return { boards: this.#known, admin: this.#isAdmin };
      },
      nameOf: (id) => this.#nameOf(id),
      create: (name) => this.#create(name),
      change: (op) => this.board.change(() => [op]),
      export: (name) => this.#export(name),
      remove: (id, name) => this.#remove(id, name),
      arrange: (own) => home.menu(own, page),
      showPeople: (id) => this.#showAdmin('boards', id),
      showAbout: (name, description) => page.openOver(name, { element: el('p', { class: 'org-description', text: description }), update: () => undefined }),
    });
    this.menu = {
      element: this.#boards.element,
      update: (state, opening) => {
        this.#boards.update(state, opening);
        this.#status.update(state || opening ? this.board.status : null);
        if (state) home.opened(state.id);
      },
    };
    const person = toolButton('person', t.org.menu.you, () => void this.#attempt(() => this.#openPerson(person)));
    person.setAttribute('aria-haspopup', 'menu');
    this.#notices = new NoticeCenter({ home, api, user: me.id, page, attempt: this.#attempt, comeBack: () => this.#comeBack(), boards: () => this.#known });
    this.tools = [this.#status.element, this.#notices.button, ...(home.recommends ? [this.#extensionButton()] : [])];
    this.lastTools = [person];
  }

  /** The last one opened comes first. Without an answer, those already known. */
  async list(): Promise<readonly SharedBoardInfo[]> {
    if (!this.#fresh) await this.#lookAtBoards();
    this.#fresh = false;
    const last = this.#home.last();
    return this.#known.toSorted((a, b) => Number(b.id === last) - Number(a.id === last));
  }

  elsewhere(): Promise<ReadonlySet<string>> { return this.#home.elsewhere(); }

  welcome(): readonly Node[] {
    const { noBoards } = t.org;
    return this.#isAdmin
      ? [el('h1', { text: noBoards.admin }), el('p', { text: noBoards.adminText }), textButton(t.page.createBoard, () => void this.#boards.create(), 'primary')]
      : [el('h1', { text: noBoards.user }), el('p', { text: noBoards.userText }), textButton(noBoards.again, () => void this.#attempt(() => this.#page.openLatest()), 'primary')];
  }

  async started(): Promise<void> {
    showLost(await lostBy(this.#home.server, this.#me.id), this.#page);
    this.#started = true;
    this.#visitOthers();
    addEventListener('online', () => void this.#lookAtBoards());
    this.#notices.start();
    await this.#home.started(this.#api, this.#page);
    if (this.#home.stale) await this.#attempt(() => this.#catchUp());
    await requestPersistence();
    await collectBlobs();
    if (this.#isAdmin) await this.#checkSpace();
  }

  arrived(): Promise<boolean> { return this.board.complete; }
  onCard(card: { readonly board: string; readonly card: string } | null): void { this.#notices.onCard(card); }
  showNotices(): void { this.#notices.open(); }

  async people(): Promise<readonly string[]> {
    const { state } = this.board;
    return state ? this.#api.peopleOn(state.id) : [];
  }

  /** There may be boards now for who had none. */
  async #catchUp(): Promise<void> {
    const before = this.#known.length;
    await this.#look();
    if (!before && this.#known.length) await this.#page.openLatest();
  }

  /** What was found here at the beginning has been shown: before, what is found now would be shown twice. */
  #started = false;

  /** What was done on the boards that are not open must reach the server too, or be shown if it no longer can. */
  #visitOthers(): void { if (this.#started && !this.#leaving) void this.board.visitOthers(this.#known.map(({ id }) => id)); }

  get #isAdmin(): boolean { return this.#me.role === 'admin'; }

  #nameOf(id: string): string | undefined { return this.#known.find((board) => board.id === id)?.name; }

  /** If the person is no longer signed in, the page to do it again comes back. */
  readonly #attempt = (work: () => Promise<void>): Promise<void> => this.#page.attempt(async () => {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof OrgError) || error.code !== 'signed-out') throw error;
      this.#comeBack();
    }
  });

  #comeBack(): void {
    if (this.#leaving) return;
    this.#leaving = true;
    this.#page.setAside();
    void this.#home.comeBack();
  }

  #remote(board: string): Remote {
    const { origin, session } = this.#home;
    return remoteBoard({ origin, board, user: this.#me.id, ...(session ? { session } : {}) });
  }

  #sharedBoards(): SharedBoards {
    const { events, show } = this.#page;
    const user = this.#me.id;
    return new SharedBoards({ server: this.#home.server, user, remote: (board) => this.#remote(board) }, {
      onChange: events.onChange, onError: events.onError, onConfirmed: events.onLogged,
      onStatus: (status) => {
        this.#status.update(status);
        // From now on it can only be read.
        if (status.kind === 'outdated' && this.board.state) events.onChange(this.board.state);
      },
      onLost: (lost) => showLost(lost, this.#page),
      onStepRefused: () => show(t.org.said.stepRefused),
      onRestored: () => show(t.org.said.restored),
      onOver: (why, { id, name }, lost) => {
        if (why === 'signed-out') return this.#comeBack();
        this.#notices.look();
        const board = name ?? this.#nameOf(id) ?? t.org.said.aBoard;
        this.#known = this.#known.filter((known) => known.id !== id);
        // Whoever deletes a board has already been asked about all that is on it.
        if (this.#deleted.has(id)) return void this.#attempt(async () => {
          await dismissLost(lost.map(({ n }) => n));
          await this.#page.openLatest();
        });
        events.onGone(t.org.said.ended(board), t.org.said.endedUnsaved(board));
        showLost(lost, this.#page, true);
      },
      onGoneElsewhere: (id, lost) => {
        this.#notices.look();
        this.#known = this.#known.filter((known) => known.id !== id);
        showLost(lost, this.#page);
      },
    });
  }

  async #lookAtBoards(): Promise<void> {
    try {
      this.#known = await this.#api.boards();
      this.#visitOthers();
      await this.#home.learned(this.#me, this.#known);
    } catch (error) {
      if (error instanceof OrgError && error.code === 'signed-out') this.#comeBack();
      else console.warn('[Pocket Kanban]', messageFor(error));
    }
  }

  /** Reads again what may have changed since the page was loaded, but not for long. */
  async #look(): Promise<void> {
    const look = async (): Promise<void> => {
      const [me] = await Promise.all([this.#api.me().catch(() => null), this.#lookAtBoards()]);
      if (!me) return;
      this.#me = me;
      await this.#home.learned(me, this.#known);
    };
    await Promise.race([look(), new Promise((resolve) => { setTimeout(resolve, PATIENCE); })]);
  }

  async #create(name: string): Promise<void> {
    const board = await this.#api.createBoard(name);
    this.#known = [...this.#known, board];
    this.#fresh = true;
    await this.#page.open(board.id);
    if (await this.board.arrived) await this.board.change((state) => (state.id === board.id && !columnsOf(state).length ? columnOps() : []));
  }

  async #export(board: string): Promise<void> {
    if (!await confirmExport(board, t.org.menu.exportText)) return;
    const { confirmed } = this.board;
    if (!confirmed) return;
    this.#page.show(t.boards.exporting);
    const { name, file } = await exportShared(confirmed, this.#remote(confirmed.state.id));
    saveAs(file, name);
    this.#page.show(t.boards.exported(board));
  }

  async #remove(id: string, name: string): Promise<void> {
    if (await confirmDelete(name, false) !== 'delete') return;
    this.#deleted.add(id);
    try {
      await this.#api.deleteBoard(id, name);
    } catch (error) {
      this.#deleted.delete(id);
      throw error;
    }
    // On purpose, with what was being typed here.
    for (const drafts of drafted()) if (drafts.board === id) takeLost(drafts, undefined);
    this.#page.show(t.org.said.deleted(name));
    // The server may have already told.
    if (this.board.state?.id !== id) return;
    await this.board.close();
    this.#known = this.#known.filter((board) => board.id !== id);
    await dismissLost((await endShared({ server: this.#home.server, user: this.#me.id, board: id }, name)).map(({ n }) => n));
    await this.#page.openLatest();
    this.#page.show(t.org.said.deleted(name));
  }

  async #checkSpace(): Promise<void> {
    let space: Space;
    try {
      space = await this.#api.space();
    } catch {
      // It is only a warning: it will come the next time.
      return;
    }
    if ([space.server, space.files, ...space.boards.flatMap(({ bytes, characters }) => [bytes, characters])].some(isEnding)) {
      this.#page.show(t.org.said.spaceEnding, { label: t.org.said.look, run: () => this.#showAdmin('space') });
    }
  }

  async #openPerson(button: HTMLElement): Promise<void> {
    await this.#look();
    openMenu(button, `${this.#me.firstName} ${this.#me.lastName}`, [
      { label: t.org.menu.profile, icon: 'person', run: () => this.#showProfile() },
      ...(this.#isAdmin ? [{ label: t.org.menu.admin, icon: 'shield' as const, run: () => this.#showAdmin('org') }] : []),
      ...(this.#home.recommends ? [{ label: t.org.extension.menu, icon: 'extension' as const, run: () => this.#showExtension() }] : []),
      'separator',
      { label: this.#home.farewell.label, icon: 'exit', run: () => void this.#attempt(() => this.#signOut()) },
    ]);
  }

  /** In sight: in the menu of the person, few would look for it (F2-240). */
  #extensionButton(): HTMLElement {
    const button = toolButton('extension', t.org.extension.get, () => this.#showExtension());
    button.classList.add('get-extension');
    return button;
  }

  #showExtension(): void {
    this.#page.openOver(t.org.extension.title, { element: extensionHelp(this.#api), update: () => undefined });
  }

  #showProfile(): void {
    this.#page.openOver(t.org.profile.title, new ProfileView({
      api: this.#api, me: this.#me, attempt: this.#attempt, show: this.#page.show,
      onChange: (me) => { this.#me = me; },
      leave: (password) => this.#leaveOrg(password),
    }));
  }

  #showAdmin(tab: AdminTab, board?: string): void {
    this.#page.openOver(t.org.admin.title, new AdminView({ api: this.#api, me: this.#me.id, attempt: this.#attempt, show: this.#page.show }, tab, board));
  }

  /** False if the person would rather keep what is only here. */
  async #mayForget(asked = false): Promise<boolean> {
    await this.board.written();
    const left = await this.#home.left() + this.#page.typing();
    const { question, text, confirm, always } = this.#home.farewell;
    return (left === 0 && (asked || !always)) || confirmAction(question, text(left), confirm);
  }

  async #signOut(): Promise<void> {
    if (await this.#mayForget()) await this.#goodbye(() => this.#home.signOut(this.#api));
  }

  async #leaveOrg(password: string): Promise<void> {
    if (!await confirmAction(t.org.profile.leaveQuestion, t.org.profile.leaveText, t.org.profile.leaveConfirm) || !await this.#mayForget(true)) return;
    await this.#goodbye(() => this.#api.leave(password));
  }

  /** Nothing of theirs stays in this browser (F2-238). */
  async #goodbye(end: () => Promise<unknown>): Promise<void> {
    // The board will say that they are no longer signed in: it is known.
    this.#leaving = true;
    try {
      await end();
    } catch (error) {
      this.#leaving = false;
      throw error;
    }
    this.#notices.stop();
    await this.board.close();
    await this.#home.forget();
    this.#home.goodbye();
  }
}

export const sharedHost = (signedIn: SignedIn): MakeHost => (page) => new SharedHost(page, signedIn);
