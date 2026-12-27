import { drafted, takeLost } from '../../board/drafts';
import { messageFor } from '../../errors';
import { t } from '../../i18n';
import { columnsOf } from '../../model/select';
import type { Me, SharedBoardInfo, Space } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import { OrgError } from '../../org/error';
import { forgetEverything, lastBoard, leftBy, rememberBoard } from '../../org/person';
import { columnOps } from '../../settings/new-columns';
import { collectBlobs, requestPersistence } from '../../storage/blobs';
import { dismissLost, endShared, lostBy } from '../../storage/shared';
import { remoteBoard } from '../../sync/http-remote';
import { SharedBoards } from '../../sync/shared-boards';
import { confirmAction, confirmDelete } from '../dialogs';
import { el } from '../dom';
import type { HelpOptions } from '../help-view';
import type { BoardHost, MakeHost, PageTools } from '../host';
import { openMenu } from '../menu';
import { textButton, toolButton } from '../parts';
import { AdminView, type AdminTab } from './admin-view';
import { showLost } from './lost-changes';
import { ProfileView } from './profile-view';
import { SharedMenu } from './shared-menu';
import { isEnding } from './space-bar';
import { StatusButton } from './status-button';

/** The web app knows only the server that it comes from. */
export const HERE = '';
/** Menus do not wait longer for what may have changed on the server. */
const PATIENCE = 1_500;

export interface SignedIn {
  readonly api: OrgApi;
  readonly me: Me;
  readonly boards: readonly SharedBoardInfo[];
  readonly version: string;
}

/** The same help as for the boards of this browser, where it is the same. */
function helpOf(version: string): HelpOptions {
  const { popup: _, start, undo, settings, data, ...rest } = t.help.sections;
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
  readonly settings = { asBrowser: t.org.languageOfBrowser };
  readonly help: HelpOptions;
  readonly #page: PageTools;
  readonly #api: OrgApi;
  readonly #boards: SharedMenu;
  readonly #status: StatusButton;
  #me: Me;
  /** As far as it is known. */
  #known: readonly SharedBoardInfo[];
  /** Just read. */
  #fresh = true;
  /** By this person, right now. */
  readonly #deleted = new Set<string>();
  /** The page is about to be loaded again. */
  #leaving = false;

  constructor(page: PageTools, { api, me, boards, version }: SignedIn) {
    this.#page = page;
    this.#api = api;
    this.#me = me;
    this.#known = boards;
    this.help = helpOf(version);
    this.board = this.#sharedBoards();
    this.#status = new StatusButton(page.show, () => this.#comeBack());
    this.#boards = new SharedMenu({
      attempt: this.#attempt, open: page.open,
      look: async () => {
        await this.#look();
        return { boards: this.#known, admin: this.#isAdmin };
      },
      nameOf: (id) => this.#nameOf(id),
      create: (name) => this.#create(name),
      change: (op) => this.board.change(() => [op]),
      remove: (id, name) => this.#remove(id, name),
      showPeople: (id) => this.#showAdmin('boards', id),
      showAbout: (name, description) => page.openOver(name, { element: el('p', { class: 'org-description', text: description }), update: () => undefined }),
    });
    this.menu = {
      element: this.#boards.element,
      update: (state, opening) => {
        this.#boards.update(state, opening);
        this.#status.update(state || opening ? this.board.status : null);
        if (state) rememberBoard(state.id);
      },
    };
    const person = toolButton('person', t.org.menu.you, () => void this.#attempt(() => this.#openPerson(person)));
    person.setAttribute('aria-haspopup', 'menu');
    this.tools = [this.#status.element];
    this.lastTools = [person];
  }

  /** The last one opened comes first. Without an answer, those already known. */
  async list(): Promise<readonly SharedBoardInfo[]> {
    if (!this.#fresh) await this.#lookAtBoards();
    this.#fresh = false;
    const last = lastBoard();
    return this.#known.toSorted((a, b) => Number(b.id === last) - Number(a.id === last));
  }

  welcome(): readonly Node[] {
    const { noBoards } = t.org;
    return this.#isAdmin
      ? [el('h1', { text: noBoards.admin }), el('p', { text: noBoards.adminText }), textButton(t.page.createBoard, () => void this.#boards.create(), 'primary')]
      : [el('h1', { text: noBoards.user }), el('p', { text: noBoards.userText }), textButton(noBoards.again, () => void this.#attempt(() => this.#page.openLatest()), 'primary')];
  }

  async started(): Promise<void> {
    showLost(await lostBy(HERE, this.#me.id), this.#page);
    this.#started = true;
    this.#visitOthers();
    addEventListener('online', () => void this.#lookAtBoards());
    await requestPersistence();
    await collectBlobs();
    if (this.#isAdmin) await this.#checkSpace();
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
    location.reload();
  }

  #sharedBoards(): SharedBoards {
    const { events, show } = this.#page;
    const user = this.#me.id;
    return new SharedBoards({ server: HERE, user, remote: (board) => remoteBoard({ origin: location.origin, board, user }) }, {
      onChange: events.onChange, onError: events.onError, onConfirmed: events.onLogged,
      onStatus: (status) => this.#status.update(status),
      onLost: (lost) => showLost(lost, this.#page),
      onStepRefused: () => show(t.org.said.stepRefused),
      onRestored: () => show(t.org.said.restored),
      onOver: (why, { id, name }, lost) => {
        if (why === 'signed-out') return this.#comeBack();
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
        this.#known = this.#known.filter((known) => known.id !== id);
        showLost(lost, this.#page);
      },
    });
  }

  async #lookAtBoards(): Promise<void> {
    try {
      this.#known = await this.#api.boards();
      this.#visitOthers();
    } catch (error) {
      if (error instanceof OrgError && error.code === 'signed-out') this.#comeBack();
      else console.warn('[Pocket Kanban]', messageFor(error));
    }
  }

  /** Reads again what may have changed since the page was loaded, but not for long. */
  async #look(): Promise<void> {
    const look = async (): Promise<void> => {
      const [me] = await Promise.all([this.#api.me().catch(() => null), this.#lookAtBoards()]);
      if (me) this.#me = me;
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
    await dismissLost((await endShared({ server: HERE, user: this.#me.id, board: id }, name)).map(({ n }) => n));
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
      { label: t.org.menu.profile, run: () => this.#showProfile() },
      ...(this.#isAdmin ? [{ label: t.org.menu.admin, run: () => this.#showAdmin('org') }] : []),
      'separator',
      { label: t.org.menu.signOut, run: () => void this.#attempt(() => this.#signOut()) },
    ]);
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
  async #mayForget(): Promise<boolean> {
    await this.board.written();
    const left = await leftBy(HERE, this.#me.id) + this.#page.typing();
    return left === 0 || confirmAction(t.org.signOut.question, t.org.signOut.text(left), t.org.menu.signOut);
  }

  async #signOut(): Promise<void> {
    if (await this.#mayForget()) await this.#goodbye(() => this.#api.signOut());
  }

  async #leaveOrg(password: string): Promise<void> {
    if (!await confirmAction(t.org.profile.leaveQuestion, t.org.profile.leaveText, t.org.profile.leaveConfirm) || !await this.#mayForget()) return;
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
    await this.board.close();
    await forgetEverything(HERE, this.#me.id);
    location.assign('/');
  }
}

export const sharedHost = (signedIn: SignedIn): MakeHost => (page) => new SharedHost(page, signedIn);
