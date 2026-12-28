import { dayOf, dayTitle, formatTime } from '../../board/dates';
import { LANGUAGE, t } from '../../i18n';
import { NOTICE_WORDS } from '../../i18n/notices';
import type { Notice } from '../../org/answers';
import { noticePieces } from '../../org/notice-text';
import type { NoticeKind } from '../../org/notices';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import { KeyedList, type ItemView } from '../keyed';
import { initials, textButton } from '../parts';
import type { NoticesContext } from './notices-view';
import type { TabPart } from './tabs';

export const KIND_ICONS: Readonly<Record<NoticeKind, IconName>> = { mentioned: 'at', assigned: 'person', done: 'check', commented: 'comment', created: 'plus' };

type Listed = Notice & { readonly id: string };
interface Day {
  readonly id: string;
  readonly notices: readonly Listed[];
}

/** They come from the last one. */
function byDay(notices: readonly Notice[]): readonly Day[] {
  const days = Map.groupBy(notices, ({ at }) => dayOf(new Date(at)));
  return [...days].map(([id, all]) => ({ id, notices: all.map((notice) => ({ ...notice, id: `${notice.board} ${notice.seq} ${notice.kind} ${notice.card}` })) }));
}

/** Who did it, and what. For who cannot see it, it is all in the text. */
function faceOf({ author, kind }: Notice): HTMLElement {
  const person = author === null ? el('span', { class: 'person' }, icon('nobody')) : el('span', { class: 'person', text: initials(author) });
  const mark = el('span', { class: 'news-kind' }, icon(KIND_ICONS[kind]));
  mark.dataset.kind = kind;
  return el('span', { class: 'news-face', attrs: { 'aria-hidden': 'true' } }, person, mark);
}

/** What the person was told, from the last one (F2-282). */
export class NoticeList implements TabPart {
  readonly #context: NoticesContext;
  readonly #readAll = textButton(t.org.notices.readAll, () => void this.#context.attempt(() => this.#markAll()), 'small');
  readonly #count = el('p', { class: 'news-count' });
  readonly #top = el('div', { class: 'news-top', attrs: { hidden: true } }, this.#count, this.#readAll);
  readonly #none = el('div', { class: 'news-none', attrs: { hidden: true } }, icon('bell'), el('p', { text: t.org.notices.none }), el('p', { text: t.org.notices.noneText }));
  readonly #days = new KeyedList<Day>(el('div', { class: 'news-days' }), (day) => this.#dayView(day), () => this.#readAll);
  readonly element = el('div', { class: 'news-part' }, this.#top, this.#none, this.#days.element);
  #newest = 0;

  constructor(context: NoticesContext) { this.#context = context; }

  async load(): Promise<void> {
    const notices = await this.#context.api.notices();
    const unread = notices.filter(({ read }) => !read).length;
    this.#newest = Math.max(0, ...notices.map(({ at }) => at));
    this.#none.hidden = notices.length > 0;
    this.#top.hidden = !unread;
    this.#count.textContent = t.org.notices.unread(unread);
    this.#days.render(byDay(notices));
  }

  async #markAll(): Promise<void> {
    await this.#context.readAll(this.#newest);
    await this.load();
  }

  #dayView({ id }: Day): ItemView<Day> {
    const title = el('h3');
    const list = new KeyedList<Listed>(el('ul', { class: 'news' }), (notice) => this.#view(notice), () => this.#readAll);
    return {
      element: el('section', { class: 'news-day' }, title, list.element),
      update: ({ notices }) => {
        title.textContent = dayTitle(id, dayOf(new Date()));
        list.render(notices);
      },
      destroy: () => list.destroy(),
    };
  }

  #view(first: Listed): ItemView<Listed> {
    let notice = first;
    const unread = el('span', { class: 'visually-hidden', text: `${t.org.notices.isUnread}. ` });
    const text = el('span', { class: 'news-text' });
    const where = el('span', { class: 'when' });
    const button = el('button', { attrs: { type: 'button' }, on: { click: () => this.#context.open(notice) } }, unread, faceOf(first), text, where);
    return {
      element: el('li', {}, button),
      update: (next) => {
        notice = next;
        unread.hidden = next.read;
        button.classList.toggle('unread', !next.read);
        text.replaceChildren(...noticePieces(NOTICE_WORDS[LANGUAGE], next).map((piece) => (piece.strong ? el('b', { text: piece.text }) : piece.text)));
        where.replaceChildren(icon('columns'), `${next.boardName} · ${formatTime(next.at)}`);
      },
    };
  }
}
