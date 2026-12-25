import { browser } from 'wxt/browser';
import { cleanLine } from '../board/text';
import { capture } from '../capture/add';
import { openLastBoard } from '../capture/open-board';
import { NO_PAGE, pageOf, webAddress, type Page } from '../capture/page';
import { lastPlace, type CardPlace } from '../capture/place';
import { messageFor } from '../errors';
import { t } from '../i18n';
import { LIMITS } from '../model/limits';
import { columnsOf } from '../model/select';
import { listBoards, loadBoard } from '../storage/boards';
import { settings, watchSettings } from '../settings/settings';
import { applyAppearance } from './appearance';
import { el } from './dom';
import { icon } from './icons';
import { textButton } from './parts';

/** Opening the popup gives access to the tab in front, and only then. */
async function pageInFront(): Promise<Page> {
  try {
    return pageOf((await browser.tabs.query({ active: true, currentWindow: true }))[0]);
  } catch (error) {
    console.warn('[Pocket Kanban]', error);
    return NO_PAGE;
  }
}

const field = (label: string, input: HTMLElement): HTMLElement => el('label', {}, el('span', { text: label }), input);

/** What opens from the icon of the extension: adds a card about the page in front. */
export class Popup {
  readonly #root: Element;
  readonly #close: () => void;
  readonly #title = el('input', { attrs: { type: 'text', maxlength: LIMITS.title, autocomplete: 'off' }, on: { input: () => this.#title.setCustomValidity('') } });
  readonly #link = el('input', { attrs: { type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://' }, on: { input: () => this.#link.setCustomValidity('') } });
  readonly #board = el('select', { on: { change: () => void this.#try(() => this.#showColumns()) } });
  readonly #column = el('select');
  readonly #add = el('button', { class: 'button primary', text: t.popup.add, attrs: { type: 'submit' } });
  readonly #message = el('p', { class: 'popup-message', attrs: { role: 'alert' } });
  #saving = false;

  constructor(root: Element, close: () => void) {
    this.#root = root;
    this.#close = close;
    document.title = t.popup.page;
    applyAppearance(settings());
    watchSettings((next) => applyAppearance(next));
  }

  async start(): Promise<void> {
    await this.#try(async () => {
      const [boards, place, page] = await Promise.all([listBoards(), lastPlace(), pageInFront()]);
      this.#title.value = page.title;
      this.#link.value = page.link;
      this.#board.replaceChildren(...boards.map(({ id, name }) => el('option', { text: name, attrs: { value: id } })));
      if (boards.some(({ id }) => id === place?.board)) this.#board.value = place!.board;
      if (boards.length) await this.#showColumns(place);
      this.#draw(boards.length > 0);
    });
  }

  #draw(hasBoards: boolean): void {
    const open = textButton(hasBoards ? t.popup.openBoard : t.popup.createBoard, () => void this.#try(async () => {
      await openLastBoard();
      this.#close();
    }), hasBoards ? 'quiet' : 'primary');
    const head = el('header', { class: 'popup-head' }, el('span', { class: 'brand' }, icon('logo')), el('h1', { text: hasBoards ? t.popup.title : 'Pocket Kanban' }), ...(hasBoards ? [open] : []));
    const form = el('form', { attrs: { novalidate: true }, on: { submit: (event) => { event.preventDefault(); void this.#save(); } } },
      field(t.popup.cardTitle, this.#title), field(t.popup.link, this.#link), el('div', { class: 'popup-place' }, field(t.popup.board, this.#board), field(t.popup.column, this.#column)), this.#message, this.#add);
    this.#root.replaceChildren(head, hasBoards ? form : el('div', { class: 'popup-empty' }, el('p', { text: t.popup.noBoards }), open));
    if (!hasBoards) return open.focus();
    this.#title.focus();
    this.#title.select();
  }

  async #showColumns(place: CardPlace | null = null): Promise<void> {
    const columns = columnsOf((await loadBoard(this.#board.value)).state);
    this.#column.replaceChildren(...columns.map(({ id, name }) => el('option', { text: name, attrs: { value: id } })));
    if (columns.some(({ id }) => id === place?.col)) this.#column.value = place!.col;
    this.#add.disabled = !columns.length;
    this.#message.textContent = columns.length ? '' : t.popup.noColumns;
  }

  async #save(): Promise<void> {
    const title = cleanLine(this.#title.value);
    const written = this.#link.value.trim();
    const link = written ? webAddress(written) : '';
    this.#title.setCustomValidity(title ? '' : t.popup.writeTitle);
    this.#link.setCustomValidity(link === null ? t.popup.wrongLink : '');
    const wrong = [this.#title, this.#link].find((input) => !input.checkValidity());
    if (wrong) return void wrong.reportValidity();
    if (this.#saving || this.#add.disabled) return;
    this.#saving = true;
    await this.#try(async () => {
      await capture({ board: this.#board.value, col: this.#column.value }, { title, link: link ?? '' });
      this.#close();
    });
    this.#saving = false;
  }

  async #try(work: () => Promise<void>): Promise<void> {
    try {
      this.#message.textContent = '';
      await work();
    } catch (error) {
      this.#message.textContent = messageFor(error);
      // Something failed before there was anything to show.
      if (!this.#message.isConnected) this.#root.replaceChildren(this.#message);
    }
  }
}
