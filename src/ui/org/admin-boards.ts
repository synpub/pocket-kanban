import { t } from '../../i18n';
import type { Member, Rights, SharedBoardInfo } from '../../org/answers';
import { el } from '../dom';
import { hint } from '../parts';
import type { AdminContext, AdminPart } from './admin-view';

type Choice = Rights | 'none';
const CHOICES: readonly Choice[] = ['none', 'read', 'edit'];

/** What somebody can do on a board. */
export function rightsChoice(label: string, value: Choice, onChange: (rights: Choice) => void = () => undefined): HTMLSelectElement {
  const select = el('select', { attrs: { 'aria-label': label }, on: { change: () => onChange(select.value as Choice) } },
    ...CHOICES.map((choice) => el('option', { text: t.org.admin.rights[choice], attrs: { value: choice } })));
  select.value = value;
  return select;
}

export const fullName = ({ firstName, lastName }: Pick<Member, 'firstName' | 'lastName'>): string => `${firstName} ${lastName}`;

/** Who sees each board. */
export class AdminBoards implements AdminPart {
  readonly element: HTMLElement = el('div', { class: 'help' });
  readonly #context: AdminContext;
  /** To show first of all. */
  #open: string | undefined;

  constructor(context: AdminContext, open?: string) {
    this.#context = context;
    this.#open = open;
  }

  async load(): Promise<void> {
    const { api } = this.#context;
    const [boards, members] = await Promise.all([api.boards(), api.members()]);
    const users = members.filter(({ role, removedAt }) => role === 'user' && removedAt === null);
    const open = this.#open;
    this.element.replaceChildren(
      hint(!boards.length ? t.org.admin.noBoards : users.length ? t.org.admin.adminsSee : t.org.admin.onlyAdmins),
      ...(users.length ? boards.map((board) => this.#boardView(board, users, board.id === open)) : []));
    this.element.querySelector('details[open]')?.scrollIntoView({ block: 'nearest' });
  }

  #boardView(board: SharedBoardInfo, users: readonly Member[], open: boolean): HTMLElement {
    const list = el('ul', { class: 'file-list', attrs: { 'aria-label': t.org.admin.whoSees(board.name) } });
    // Built only when it is needed: there may be many people on many boards.
    const build = (): void => { if (!list.childElementCount) list.append(...users.map((user) => this.#personView(board, user))); };
    const box = el('details', { attrs: { open }, on: { toggle: () => {
      if (!box.open) return;
      this.#open = board.id;
      build();
    } } }, el('summary', {}, el('h3', { text: board.name })), list);
    if (open) build();
    return box;
  }

  #personView(board: SharedBoardInfo, user: Member): HTMLElement {
    const { api, attempt, show } = this.#context;
    let now: Choice = user.boards.find(({ id }) => id === board.id)?.rights ?? 'none';
    const select = rightsChoice(t.org.admin.rightsOf(fullName(user), board.name), now, (rights) => void attempt(async () => {
      try {
        await api.giveBoard(board.id, user.id, rights === 'none' ? null : rights);
        now = rights;
        show(t.org.form.saved);
      } finally {
        // If it was not possible, it is as before.
        select.value = now;
      }
    }));
    return el('li', {}, el('div', { class: 'file-name' }, el('span', { text: fullName(user) }), el('span', { class: 'when', text: user.nickname ?? '' })), select);
  }
}
