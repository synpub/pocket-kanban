import { dayOf, formatDay } from '../board/dates';
import { formatSize } from '../board/files';
import { messageFor } from '../errors';
import { CHROME_LANGUAGE, t } from '../i18n';
import { LANGUAGE_NAMES } from '../i18n/language';
import { newColumns } from '../settings/new-columns';
import { CARD_PARTS, changeSettings, resetSettings, settings, watchSettings, type CardPart, type Settings } from '../settings/settings';
import { boardSpaces, type BoardSpace } from '../storage/space';
import { confirmAction } from './dialogs';
import { el } from './dom';
import { KeyedList, type ItemView } from './keyed';
import { textButton } from './parts';
import { choiceField, colorField, ColumnsField, switchField, type Field } from './settings-fields';

interface SettingsContext {
  readonly show: (text: string) => void;
  /** Only for screen readers. */
  readonly say: (text: string) => void;
  readonly exportBoard: (id: string, name: string) => void;
  readonly importBoard: () => void;
}

const part = (title: string, ...body: readonly Node[]): HTMLElement => el('section', { class: 'part', attrs: { 'aria-label': title } }, el('h3', { text: title }), ...body);
const hint = (text: string): HTMLElement => el('p', { class: 'hint', text });

/** The preferences of the user. Each change is saved and shown at once, here and in the other tabs. */
export class SettingsView {
  readonly element: HTMLElement;
  readonly #context: SettingsContext;
  readonly #shown: ((settings: Settings) => void)[] = [];
  readonly #boards: KeyedList<BoardSpace>;
  readonly #fields: { destroy?(): void }[] = [];
  readonly #stop: () => void;

  constructor(context: SettingsContext) {
    this.#context = context;
    this.#boards = new KeyedList(el('ul', { class: 'file-list' }), (board) => this.#boardView(board), () => importButton);
    const importButton = textButton(t.boards.items.import, context.importBoard);
    this.element = el('div', { class: 'settings' }, ...this.#appearance(), ...this.#behavior(),
      part(t.settings.space, this.#boards.element, hint(t.settings.spaceHint), el('div', { class: 'row' }, importButton)),
      part(t.settings.initial, hint(t.settings.initialHint),
        el('div', { class: 'row' }, textButton(t.settings.reset, () => void this.#reset()))));
    this.#show(settings());
    this.#stop = watchSettings((next) => this.#show(next));
  }

  /** The boards may have changed. */
  update(): void {
    boardSpaces().then((boards) => this.#boards.render(boards), (error: unknown) => this.#context.show(messageFor(error)));
  }

  destroy(): void {
    this.#stop();
    for (const field of this.#fields) field.destroy?.();
  }

  #show(next: Settings): void {
    for (const show of this.#shown) show(next);
  }

  #save(change: Partial<Settings>): void {
    try {
      changeSettings(change);
    } catch (error) {
      this.#context.show(messageFor(error));
      this.#show(settings());
    }
  }

  /** Keeps a field in line with its setting. */
  #bind<K extends keyof Settings>(name: K, make: (save: (value: Settings[K]) => void) => Field<Settings[K]>): HTMLElement {
    const field = make((value) => this.#save({ [name]: value } as Pick<Settings, K>));
    this.#shown.push((next) => field.show(next[name]));
    this.#fields.push(field);
    return field.element;
  }

  #partSwitch(name: CardPart): HTMLElement {
    const field = switchField(t.settings.parts[name], (on) => this.#save({ hidden: CARD_PARTS.filter((other) => (other === name ? !on : settings().hidden.includes(other))) }));
    this.#shown.push(({ hidden }) => field.show(!hidden.includes(name)));
    return field.element;
  }

  #appearance(): readonly HTMLElement[] {
    const today = dayOf(new Date());
    return [
      part(t.settings.appearance,
        this.#bind('language', (save) => choiceField(t.settings.language, { chrome: t.settings.languageOfChrome(LANGUAGE_NAMES[CHROME_LANGUAGE]), ...LANGUAGE_NAMES }, save)),
        this.#bind('theme', (save) => choiceField(t.settings.theme, { system: t.settings.system, light: t.settings.light, dark: t.settings.dark }, save)),
        this.#bind('color', (save) => colorField(t.settings.color, save)), hint(t.settings.colorHint)),
      part(t.settings.cardsAndColumns,
        this.#bind('density', (save) => choiceField(t.settings.cards, { comfortable: t.settings.comfortable, compact: t.settings.compact }, save)),
        this.#bind('width', (save) => choiceField(t.settings.columns, { narrow: t.settings.narrow, normal: t.settings.normal, wide: t.settings.wide }, save)),
        el('fieldset', {}, el('legend', { text: t.settings.show }), el('div', { class: 'checks-grid' }, ...CARD_PARTS.map((name) => this.#partSwitch(name)))),
        hint(t.settings.showHint)),
      part(t.settings.dates,
        this.#bind('dates', (save) => choiceField(t.settings.format, {
          'language': t.settings.asLanguage(formatDay(today, 'language')), 'day-first': t.settings.dayFirst(formatDay(today, 'day-first')),
          'month-first': t.settings.monthFirst(formatDay(today, 'month-first')), 'year-first': t.settings.yearFirst(formatDay(today, 'year-first')),
        }, save)),
        this.#bind('week', (save) => choiceField(t.settings.week, { language: t.settings.weekOfLanguage, monday: t.settings.monday, sunday: t.settings.sunday }, save))),
    ];
  }

  #newColumns(): HTMLElement {
    const field = new ColumnsField((columns) => this.#save({ columns }), this.#context.say);
    this.#shown.push((next) => field.show(newColumns(next)));
    this.#fields.push(field);
    return field.element;
  }

  #behavior(): readonly HTMLElement[] {
    return [
      part(t.settings.newBoards,
        this.#newColumns(), hint(t.settings.newBoardsHint),
        this.#bind('newCards', (save) => choiceField(t.settings.newCards, { top: t.settings.top, bottom: t.settings.bottom }, save))),
      part(t.settings.behavior,
        this.#bind('confirm', (save) => switchField(t.settings.confirm, save)), hint(t.settings.confirmHint),
        this.#bind('animate', (save) => switchField(t.settings.animate, save))),
    ];
  }

  #boardView({ id }: BoardSpace): ItemView<BoardSpace> {
    const name = el('span');
    const size = el('span', { class: 'when' });
    let board = '';
    const button = textButton(t.settings.export, () => this.#context.exportBoard(id, board), 'small');
    return {
      element: el('li', {}, el('div', { class: 'file-name' }, name, size), button),
      update: (space) => {
        board = space.name;
        name.textContent = space.name;
        size.textContent = space.removed ? t.settings.spaceOfRemoved(formatSize(space.used), formatSize(space.removed)) : formatSize(space.used);
        button.setAttribute('aria-label', t.settings.exportNamed(space.name));
      },
    };
  }

  async #reset(): Promise<void> {
    if (!await confirmAction(t.settings.resetQuestion, t.settings.resetText, t.buttons.restore)) return;
    try {
      resetSettings();
      this.#context.show(t.settings.resetDone);
    } catch (error) {
      this.#context.show(messageFor(error));
    }
  }
}
