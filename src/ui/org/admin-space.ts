import { formatSize } from '../../board/files';
import { LOCALE, t } from '../../i18n';
import type { Space } from '../../org/answers';
import { el } from '../dom';
import { hint, part } from '../parts';
import type { AdminContext, AdminPart } from './admin-view';
import { isEnding, spaceBar } from './space-bar';

const characters = new Intl.NumberFormat(LOCALE);

function boardView({ name, bytes, characters: texts }: Space['boards'][number]): HTMLElement {
  const { textsOf, used, boardMore } = t.org.admin;
  // What is nearer to its end is what counts.
  const [room, text] = texts.used / texts.limit > bytes.used / bytes.limit
    ? [texts, textsOf(characters.format(texts.used), characters.format(texts.limit))]
    : [bytes, used(formatSize(bytes.used), formatSize(bytes.limit))];
  return el('li', {}, spaceBar(name, room, text), ...(isEnding(room) ? [hint(boardMore(name))] : []));
}

/** How much space is used, and what to do when it ends (F2-275). */
export class AdminSpace implements AdminPart {
  readonly element: HTMLElement = el('div', { class: 'settings' });
  readonly #context: AdminContext;

  constructor(context: AdminContext) {
    this.#context = context;
  }

  async load(): Promise<void> {
    const { server, files, boards } = await this.#context.api.space();
    const { admin } = t.org;
    this.element.replaceChildren(
      el('div', { class: 'part' }, spaceBar(admin.server, server), hint(admin.serverHint), hint(admin.serverMore)),
      el('div', { class: 'part' }, spaceBar(admin.files, files), hint(admin.filesMore)),
      part(admin.boardSpace, boards.length ? el('ul', { class: 'spaces' }, ...boards.map(boardView)) : hint(admin.noBoards)));
  }
}
