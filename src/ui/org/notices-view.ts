import { t } from '../../i18n';
import type { Notice, SharedBoardInfo } from '../../org/answers';
import type { OrgApi } from '../../org/api';
import { inOrder, USUAL_WISHES, type NoticeKind } from '../../org/notices';
import type { BoardDialogContent } from '../board-dialog';
import { el } from '../dom';
import { icon, type IconName } from '../icons';
import { hint, part } from '../parts';
import { KIND_ICONS, NoticeList } from './notice-list';
import { choiceField, switchField, type Field } from '../settings-fields';
import type { Alerts } from './home';
import { Tabs, type TabPart } from './tabs';

export interface NoticesContext {
  readonly api: OrgApi;
  readonly alerts: Alerts;
  readonly boards: () => readonly SharedBoardInfo[];
  /** The board in front of the person. */
  readonly current: () => string | null;
  /** Tells the person if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string) => void;
  readonly open: (notice: Notice) => void;
  /** All those until that moment. */
  readonly readAll: (until: number) => Promise<void>;
}

/** A line with its icon at the beginning, and its switch at the end. */
function asWish(name: IconName, field: Field<boolean>): Field<boolean> {
  field.element.className = 'wish';
  field.element.append(field.element.firstElementChild!);
  field.element.prepend(icon(name));
  return field;
}

/** What to be told about, for each board, and where (F2-280, F2-284). */
class NoticeSettings implements TabPart {
  readonly #context: NoticesContext;
  readonly #kinds: Readonly<Record<NoticeKind, Field<boolean>>>;
  readonly #boards: Field<string> | null;
  readonly #system = asWish('bell', switchField(t.org.notices.turnOn, (on) => void this.#context.attempt(() => this.#turn(on))));
  readonly #problem = el('p', { class: 'problem', attrs: { role: 'alert' } });
  readonly element: HTMLElement;
  #wishes: ReadonlyMap<string, readonly NoticeKind[]> = new Map();
  #board: string;
  /** One after the other: the last choice is the one that stays. */
  #saving: Promise<void> = Promise.resolve();

  constructor(context: NoticesContext) {
    this.#context = context;
    const words = t.org.notices;
    const boards = context.boards();
    this.#board = (boards.find(({ id }) => id === context.current()) ?? boards[0])?.id ?? '';
    const field = (kind: NoticeKind): Field<boolean> => asWish(KIND_ICONS[kind], switchField(words.wishes[kind], (on) => this.#wish(kind, on)));
    this.#kinds = { assigned: field('assigned'), mentioned: field('mentioned'), done: field('done'), created: field('created'), commented: field('commented') };
    this.#boards = boards.length ? choiceField(words.board, Object.fromEntries(boards.map(({ id, name }) => [id, name])), (board) => {
      this.#board = board;
      this.#show();
    }) : null;
    this.element = el('div', { class: 'news-settings' },
      ...(this.#boards ? [part(words.when, el('div', { class: 'wishes' }, this.#boards.element, ...Object.values(this.#kinds).map(({ element }) => element)), hint(words.whenText))] : []),
      part(words.system, el('div', { class: 'wishes' }, this.#system.element), this.#problem, hint(context.alerts.text)));
  }

  async load(): Promise<void> {
    const [wishes, state] = await Promise.all([this.#context.api.wishes(), this.#context.alerts.state()]);
    this.#wishes = new Map(wishes.map(({ board, kinds }) => [board, kinds]));
    this.#show();
    this.#showSystem(state);
  }

  #show(): void {
    this.#boards?.show(this.#board);
    const wanted = this.#wishes.get(this.#board) ?? USUAL_WISHES;
    for (const [kind, field] of Object.entries(this.#kinds) as [NoticeKind, Field<boolean>][]) field.show(wanted.includes(kind));
  }

  #showSystem(state: Awaited<ReturnType<Alerts['state']>>): void {
    this.#system.show(state === 'on');
    this.#system.element.querySelector('input')!.disabled = state === 'impossible';
    this.#problem.textContent = state === 'denied' || state === 'impossible' ? t.org.notices[state] : '';
  }

  #wish(kind: NoticeKind, on: boolean): void {
    const board = this.#board;
    const before = this.#wishes.get(board) ?? USUAL_WISHES;
    const kinds = inOrder([...before.filter((other) => other !== kind), ...(on ? [kind] : [])]);
    this.#wishes = new Map([...this.#wishes, [board, kinds]]);
    this.#saving = this.#saving.then(() => this.#context.attempt(async () => {
      try {
        await this.#context.api.setWishes(board, kinds);
      } catch (error) {
        // What is shown is always what the server has.
        await this.load().catch(() => undefined);
        throw error;
      }
    }));
  }

  /** The first thing that it does is to ask the browser: later, the click would no longer count. */
  async #turn(on: boolean): Promise<void> {
    const { alerts, api } = this.#context;
    try {
      this.#showSystem(await (on ? alerts.turnOn(api) : alerts.turnOff(api)));
    } catch (error) {
      this.#showSystem(await alerts.state());
      throw error;
    }
  }
}

export class NoticesView implements BoardDialogContent {
  readonly element: HTMLElement;
  readonly #list: NoticeList;
  readonly #attempt: NoticesContext['attempt'];

  constructor(context: NoticesContext) {
    const { title, tabs: names } = t.org.notices;
    this.#attempt = context.attempt;
    this.#list = new NoticeList(context);
    this.element = new Tabs<keyof typeof names>({ id: 'notices', label: title, names, parts: { list: this.#list, settings: new NoticeSettings(context) }, attempt: context.attempt }, 'list').element;
  }

  /** Something new has arrived. */
  refresh(): void { void this.#attempt(() => this.#list.load()); }

  /** The board has nothing to do with it. */
  update(): void {}
}
