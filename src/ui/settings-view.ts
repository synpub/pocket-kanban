import { dayOf, formatDay } from '../board/dates';
import { formatSize } from '../board/files';
import { messageFor } from '../errors';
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

const PARTS: Readonly<Record<CardPart, string>> = {
  number: 'Number', labels: 'Labels', due: 'Due date', people: 'People', checks: 'Checklist items done', comments: 'Number of comments', files: 'Number of files',
};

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
    const importButton = textButton('Import a board…', context.importBoard);
    this.element = el('div', { class: 'settings' }, ...this.#appearance(), ...this.#behavior(),
      part('Space used by attachments', this.#boards.element, hint('A file in more than one board is saved only once.'), el('div', { class: 'row' }, importButton)),
      part('Initial settings', hint('Everything on this page goes back to how it was at the beginning. Your boards stay as they are.'),
        el('div', { class: 'row' }, textButton('Restore the initial settings', () => void this.#reset()))));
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
    const field = switchField(PARTS[name], (on) => this.#save({ hidden: CARD_PARTS.filter((other) => (other === name ? !on : settings().hidden.includes(other))) }));
    this.#shown.push(({ hidden }) => field.show(!hidden.includes(name)));
    return field.element;
  }

  #appearance(): readonly HTMLElement[] {
    const today = dayOf(new Date());
    return [
      part('Appearance',
        this.#bind('theme', (save) => choiceField('Theme', { system: 'As the system', light: 'Light', dark: 'Dark' }, save)),
        this.#bind('color', (save) => colorField('Color', save)), hint('A board can have its own color: choose it from the menu of the board.')),
      part('Cards and columns',
        this.#bind('density', (save) => choiceField('Cards', { comfortable: 'Comfortable', compact: 'Compact' }, save)),
        this.#bind('width', (save) => choiceField('Columns', { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' }, save)),
        el('fieldset', {}, el('legend', { text: 'On the cards, show' }), el('div', { class: 'checks-grid' }, ...CARD_PARTS.map((name) => this.#partSwitch(name)))),
        hint('Opening a card always shows everything.')),
      part('Dates',
        this.#bind('dates', (save) => choiceField('Format', {
          'language': `As the language: ${formatDay(today, 'language')}`, 'day-first': `Day first: ${formatDay(today, 'day-first')}`,
          'month-first': `Month first: ${formatDay(today, 'month-first')}`, 'year-first': `Year first: ${formatDay(today, 'year-first')}`,
        }, save)),
        this.#bind('week', (save) => choiceField('The week starts on', { language: 'As the language', monday: 'Monday', sunday: 'Sunday' }, save))),
    ];
  }

  #behavior(): readonly HTMLElement[] {
    return [
      part('New boards and cards',
        this.#bind('columns', (save) => new ColumnsField(save, this.#context.say)), hint('These are the columns of the next boards you create.'),
        this.#bind('newCards', (save) => choiceField('Add new cards', { top: 'At the top of the column', bottom: 'At the bottom of the column' }, save))),
      part('Behavior',
        this.#bind('confirm', (save) => switchField('Ask before archiving or removing something', save)), hint('What cannot be undone always asks.'),
        this.#bind('animate', (save) => switchField('Animate the cards when they move', save))),
    ];
  }

  #boardView({ id }: BoardSpace): ItemView<BoardSpace> {
    const name = el('span');
    const size = el('span', { class: 'when' });
    let board = '';
    const button = textButton('Export…', () => this.#context.exportBoard(id, board), 'small');
    return {
      element: el('li', {}, el('div', { class: 'file-name' }, name, size), button),
      update: (space) => {
        board = space.name;
        name.textContent = space.name;
        size.textContent = formatSize(space.used) + (space.removed ? `, and ${formatSize(space.removed)} of removed files, kept for 30 days` : '');
        button.setAttribute('aria-label', `Export ${space.name}…`);
      },
    };
  }

  async #reset(): Promise<void> {
    if (!await confirmAction('Restore the initial settings?', 'What you have chosen on this page is lost. Your boards are not touched.', 'Restore')) return;
    try {
      resetSettings();
      this.#context.show('The initial settings are back.');
    } catch (error) {
      this.#context.show(messageFor(error));
    }
  }
}
