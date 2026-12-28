import { messageFor } from '../../errors';
import { t } from '../../i18n';
import type { Notice, SharedBoardInfo, Unread } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import { Bell } from '../../sync/bell';
import { remoteLine } from '../../sync/http-remote';
import { el } from '../dom';
import type { PageTools } from '../host';
import { toolButton } from '../parts';
import type { Home } from './home';
import { NoticesView } from './notices-view';

export interface NoticeCenterOptions {
  readonly home: Home;
  readonly api: OrgApi;
  readonly user: string;
  readonly page: PageTools;
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly comeBack: () => void;
  readonly boards: () => readonly SharedBoardInfo[];
}

type OfCard = Pick<Notice, 'board' | 'card'>;
const MANY = 99;

/** The bell at the top: how many notices there are, what they say, and which ones have been read (F2-282). */
export class NoticeCenter {
  readonly button: HTMLButtonElement;
  readonly #options: NoticeCenterOptions;
  readonly #count = el('span', { class: 'on', attrs: { hidden: true } });
  #unread: Unread = { unread: 0, latest: [] };
  #bell: Bell | null = null;
  /** The card that the person has open. */
  #card: OfCard | null = null;
  #view: NoticesView | null = null;

  constructor(options: NoticeCenterOptions) {
    this.#options = options;
    this.button = toolButton('bell', t.org.notices.title, () => this.open());
    this.button.classList.add('bell');
    this.button.append(this.#count);
  }

  start(): void {
    const { home: { origin, session }, api, user, comeBack } = this.#options;
    if (this.#bell) return;
    const bell = new Bell(remoteLine({ origin, user, ...(session ? { session } : {}) }), () => api.unread(), {
      onUnread: (unread) => {
        // Also if they were read elsewhere.
        const isNew = JSON.stringify(unread) !== JSON.stringify(this.#unread);
        this.#show(unread);
        if (isNew) this.#view?.refresh();
        this.#readShown();
      },
      onOver: comeBack,
      onError: (error) => console.warn('[Pocket Kanban]', messageFor(error)),
    });
    this.#bell = bell;
    addEventListener('online', () => bell.hurry());
    // Something about the card that is open may have arrived while the person was elsewhere.
    addEventListener('focus', () => this.#readShown());
  }

  stop(): void { this.#bell?.close(); }

  /** The person has lost a board, and what was said about it. */
  look(): void { void this.#bell?.look(); }

  open(): void {
    if (this.#view?.element.isConnected) return;
    const { api, home, page, attempt, boards } = this.#options;
    this.#view = new NoticesView({
      api, attempt, boards, current: () => home.last(), alerts: home.alerts, show: page.show,
      open: ({ board, card, read }) => void attempt(async () => {
        if (!read) await this.#read({ board, card });
        await page.openCard(board, card);
      }),
      readAll: async (until) => this.#show(await api.markRead({ until })),
    });
    page.openOver(t.org.notices.title, this.#view);
  }

  /** The person has opened a card, or has closed it. */
  onCard(card: OfCard | null): void {
    this.#card = card;
    this.#readShown();
  }

  /** What is in front of the person does not have to be told (F2-284). */
  #readShown(): void {
    const { unread, latest } = this.#unread;
    const shown = this.#card;
    if (!shown || !unread || !document.hasFocus()) return;
    // Only the last ones are known here: the card may be among the others.
    if (unread > latest.length || latest.some(({ board, card }) => board === shown.board && card === shown.card)) void this.#read(shown);
  }

  /** It is not what the person was doing: if it fails, the notice only stays there. */
  async #read(card: OfCard): Promise<void> {
    try {
      this.#show(await this.#options.api.markRead(card));
    } catch (error) {
      console.warn('[Pocket Kanban]', messageFor(error));
    }
  }

  #show(unread: Unread): void {
    this.#unread = unread;
    const { unread: n } = unread;
    this.#count.hidden = !n;
    this.#count.textContent = n > MANY ? `${MANY}+` : String(n);
    this.button.setAttribute('aria-label', n ? `${t.org.notices.title}: ${t.org.notices.unread(n)}` : t.org.notices.title);
    this.#options.home.heard(unread, document.hasFocus()).catch((error: unknown) => console.warn('[Pocket Kanban]', messageFor(error)));
  }
}
