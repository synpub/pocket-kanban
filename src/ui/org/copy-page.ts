import { visitInBackground } from '../../background/messages';
import { countDrafts } from '../../board/drafts';
import { copyBoard, copyInProgress, giveUpCopy, hasChanged, type Access } from '../../copying/copy';
import { messageFor } from '../../errors';
import { t } from '../../i18n';
import { newId } from '../../model/ids';
import { isUser, type Op } from '../../model/schema';
import type { Person } from '../../model/types';
import type { Member, SharedBoardInfo } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import { OrgError } from '../../org/error';
import type { ConnectedServer } from '../../org/server-record';
import { deleteBoard, loadBoard } from '../../storage/boards';
import { endSession } from '../../storage/servers';
import { queue } from '../../storage/shared';
import { el } from '../dom';
import { hint, textButton } from '../parts';
import { localAddress, sharedAddress } from '../places';
import { fullName, rightsChoice } from './admin-boards';
import { entryPage, paragraph } from './entry-page';

/** How long the person waits for the names to be matched: then it is done by itself later. */
const PATIENCE = 10_000;

export interface CopyPageOptions {
  readonly root: Element;
  readonly api: OrgApi;
  readonly server: ConnectedServer;
  /** The local board. */
  readonly board: string;
}

const same = (one: string, other: string): boolean => one.trim().toLocaleLowerCase() === other.trim().toLocaleLowerCase();
const row = (...buttons: readonly HTMLElement[]): HTMLElement => el('div', { class: 'row' }, ...buttons);

/** Takes a local board to a server where this person is an admin, a page after the other (F2-245, F2-246). */
export class CopyPage {
  readonly #options: CopyPageOptions;
  readonly #problem = el('p', { class: 'problem', attrs: { role: 'alert' } });
  #name = '';
  #members: readonly Member[] = [];
  #access: Access = [];
  #stopped = false;

  constructor(options: CopyPageOptions) { this.#options = options; }

  async start(): Promise<void> {
    const { api, board } = this.#options;
    this.#name = (await loadBoard(board)).state.name;
    await this.#attempt(async () => {
      this.#members = (await api.members()).filter(({ removedAt }) => removedAt === null);
      await this.#ask();
    });
  }

  #show(title: string, ...content: readonly HTMLElement[]): void {
    this.#problem.textContent = '';
    const page = entryPage(title, ...content.slice(0, -1), this.#problem, content.at(-1)!);
    this.#options.root.replaceChildren(page);
    // Whoever does not see the page has to know that it is another one.
    const heading = page.querySelector('h1')!;
    heading.tabIndex = -1;
    heading.focus();
  }

  readonly #leave = (): void => location.assign(localAddress(this.#options.board));

  /** Says what goes wrong, on the page that is there. If there is none yet, it makes one. */
  async #attempt(work: () => Promise<void>): Promise<void> {
    const { root, server } = this.#options;
    try {
      this.#problem.textContent = '';
      await work();
    } catch (error) {
      if (error instanceof OrgError && error.code === 'signed-out' && server.session) {
        await endSession(server.id, server.session);
        return location.reload();
      }
      if (!root.contains(this.#problem)) this.#show(this.#title, row(textButton(t.org.entry.retry, () => location.reload(), 'primary'), textButton(t.buttons.cancel, this.#leave)));
      this.#problem.textContent = messageFor(error);
    }
  }

  get #title(): string { return t.org.copying.title(this.#name, this.#options.server.org); }

  /** What will happen, and who will see it. */
  async #ask(): Promise<void> {
    const { copying } = t.org;
    const { server, board } = this.#options;
    const half = await copyInProgress(server.id, board);
    if (half) this.#access = half.access;
    const users = this.#members.filter(({ role }) => role === 'user');
    const choices = users.map((user) => {
      const select = rightsChoice(t.org.admin.rightsOf(fullName(user), this.#name), this.#access.find((one) => one.user === user.id)?.rights ?? 'none');
      return { user: user.id, select, view: el('li', {}, el('div', { class: 'file-name' }, el('span', { text: fullName(user) }), el('span', { class: 'when', text: user.nickname ?? '' })), select) };
    });
    const go = (): void => {
      this.#access = choices.flatMap(({ user, select }) => (select.value === 'none' ? [] : [{ user, rights: select.value as 'read' | 'edit' }]));
      void this.#copy();
    };
    const giveUp = (): void => void this.#attempt(async () => {
      const outcome = await giveUpCopy(this.#options.api, server.id, board);
      if (outcome.kind === 'stopped') return this.#leave();
      // It had arrived, and the answer had not.
      if (outcome.kind === 'done') return this.#match(outcome.board, outcome.seq);
      this.#problem.textContent = copying.elsewhere;
    });
    this.#show(this.#title,
      paragraph(copying.text), paragraph(t.org.entry.notPrivate),
      el('h2', { text: copying.who }), hint(users.length ? t.org.admin.adminsSee : t.org.admin.onlyAdmins),
      ...(users.length ? [el('ul', { class: 'file-list', attrs: { 'aria-label': copying.who } }, ...choices.map(({ view }) => view))] : []),
      ...(half ? [paragraph(copying.half)] : []),
      row(textButton(half ? copying.resume : copying.start, go, 'primary'), ...(half ? [textButton(copying.giveUp, giveUp)] : []), textButton(t.buttons.cancel, this.#leave)));
  }

  async #copy(): Promise<void> {
    const { copying } = t.org;
    const { api, server, board } = this.#options;
    this.#stopped = false;
    const bar = el('progress', { attrs: { max: 1, 'aria-label': copying.sending } });
    const stop = textButton(copying.stop, () => {
      this.#stopped = true;
      stop.disabled = true;
    });
    this.#show(copying.sending, paragraph(copying.sendingText), bar, row(stop));
    const work = async (): Promise<void> => {
      const outcome = await copyBoard({ api, server, board, access: this.#access, isStopped: () => this.#stopped, onProgress: (part) => { bar.value = part; } });
      if (outcome.kind === 'done') return this.#match(outcome.board, outcome.seq);
      await this.#ask();
      if (outcome.kind === 'elsewhere') this.#problem.textContent = copying.elsewhere;
    };
    await this.#attempt(async () => {
      try {
        await work();
      } catch (error) {
        // Back to where it can go on.
        await this.#ask();
        throw error;
      }
    });
  }

  /** The names typed in by hand may be of people who are now there with an account. */
  async #match(copied: SharedBoardInfo, seq: number): Promise<void> {
    const { copying } = t.org;
    const { state } = await loadBoard(this.#options.board);
    const typed = Object.values(state.people).filter(({ id }) => !isUser(id)).toSorted((a, b) => a.name.localeCompare(b.name));
    const given = new Set(this.#access.map(({ user }) => user));
    const here = this.#members.filter(({ id, role }) => role === 'admin' || given.has(id));
    if (!typed.length) return this.#askAboutLocal(copied, seq);
    const choices = typed.map((person) => ({ person, ...this.#personChoice(person, here) }));
    const next = (): void => void this.#attempt(async () => {
      const ops = choices.flatMap(({ person, select }): Op[] => (select.value ? [{ t: 'person.merge', from: person.id, to: select.value }] : []));
      if (ops.length) await this.#send(copied.id, ops);
      this.#askAboutLocal(copied, seq);
    });
    this.#show(copying.people, paragraph(copying.peopleText), el('div', { class: 'org-form' }, ...choices.map(({ element }) => element)), row(textButton(copying.next, next, 'primary')));
  }

  #personChoice({ id, name }: Person, here: readonly Member[]): { readonly select: HTMLSelectElement; readonly element: HTMLElement } {
    const select = el('select', { attrs: { id: `person-${id}` } }, el('option', { text: t.org.copying.nobody, attrs: { value: '' } }),
      ...here.map((member) => el('option', { text: fullName(member), attrs: { value: member.id } })));
    select.value = here.find((member) => same(fullName(member), name))?.id ?? '';
    return { select, element: el('div', { class: 'form-field' }, el('label', { text: name, attrs: { for: select.id } }), select) };
  }

  /** A change like the others. If it cannot leave now, the service worker sends it later. */
  async #send(board: string, ops: readonly Op[]): Promise<void> {
    const { server } = this.#options;
    await queue({ server: server.id, user: server.user.id, board }, { batch: { id: newId(), kind: 'do', ops }, at: Date.now() });
    await visitInBackground(server.id, board, PATIENCE);
  }

  /** From now on they are two boards, that know nothing of each other. */
  #askAboutLocal(copied: SharedBoardInfo, seq: number): void {
    const { copying } = t.org;
    const { server, board } = this.#options;
    const go = (): void => location.assign(sharedAddress(server.id, copied.id));
    const remove = (): void => void this.#attempt(async () => {
      // Another tab may have it open, and somebody may be writing there.
      if (await hasChanged(board, seq) || countDrafts(new Set([board]))) {
        this.#show(copying.changed, paragraph(copying.changedText), row(textButton(copying.open, go, 'primary')));
        return;
      }
      await deleteBoard(board);
      go();
    });
    this.#show(copying.done(copied.name, server.org), paragraph(copying.doneText), row(textButton(copying.keep, go, 'primary'), textButton(copying.remove, remove, 'danger')));
  }
}
