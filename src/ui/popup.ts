import { browser } from 'wxt/browser';
import { cleanLine } from '../board/text';
import { capture } from '../capture/add';
import { openLastBoard } from '../capture/open-board';
import { NO_PAGE, pageOf, webAddress, type Page } from '../capture/page';
import { lastPlace, type CardPlace } from '../capture/place';
import { listTargets, stateOf, type Target } from '../capture/targets';
import { visitInBackground } from '../background/messages';
import { messageFor } from '../errors';
import { t } from '../i18n';
import { LIMITS } from '../model/limits';
import { columnsOf } from '../model/select';
import type { BoardState } from '../model/types';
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

/** To see the columns of a board that has never been here. */
const PATIENCE = 10_000;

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
  #targets: readonly Target[] = [];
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
      const [targets, place, page] = await Promise.all([listTargets(), lastPlace(), pageInFront()]);
      this.#targets = targets;
      this.#title.value = page.title;
      this.#link.value = page.link;
      this.#board.replaceChildren(...this.#boardOptions());
      const last = targets.findIndex(({ place: at, board }) => board === place?.board && (at?.server ?? '') === (place.server ?? ''));
      if (last >= 0) this.#board.value = String(last);
      this.#draw(targets.length > 0);
      if (targets.length) await this.#showColumns(place);
    });
  }

  /** Under the name of their Org, if there are others than the local ones. */
  #boardOptions(): readonly HTMLElement[] {
    const options = this.#targets.map(({ name, org }, at) => ({ org, option: el('option', { text: name, attrs: { value: String(at) } }) }));
    if (options.every(({ org }) => org === null)) return options.map(({ option }) => option);
    return this.#targets.map(({ place, org }) => ({ key: place?.server ?? '', label: org ?? t.org.servers.local }))
      .filter(({ key }, at, all) => all.findIndex((other) => other.key === key) === at)
      .map(({ key, label }) => el('optgroup', { attrs: { label } }, ...options.filter((_, at) => (this.#targets[at]!.place?.server ?? '') === key).map(({ option }) => option)));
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
    const chosen = this.#board.value;
    const target = this.#targets[Number(chosen)]!;
    this.#add.disabled = true;
    this.#column.replaceChildren();
    const state = await this.#stateOf(target);
    // Another one has been chosen meanwhile.
    if (this.#board.value !== chosen) return;
    const columns = state ? columnsOf(state) : [];
    this.#column.replaceChildren(...columns.map(({ id, name }) => el('option', { text: name, attrs: { value: id } })));
    if (columns.some(({ id }) => id === place?.col)) this.#column.value = place!.col;
    this.#add.disabled = !columns.length;
    this.#message.textContent = columns.length ? '' : state ? t.popup.noColumns : t.org.popup.notHere;
  }

  /** One that has never been opened is asked to its server. */
  async #stateOf(target: Target): Promise<BoardState | null> {
    const state = await stateOf(target);
    if (state || !target.place) return state;
    this.#message.textContent = t.org.popup.reading;
    await visitInBackground(target.place.server, target.board, PATIENCE);
    return stateOf(target);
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
      this.#add.disabled = true;
      const target = this.#targets[Number(this.#board.value)]!;
      const captured = await capture(target, this.#column.value, { title, link: link ?? '' });
      if (captured === 'added') this.#close();
      else this.#tell(captured === 'waiting' ? t.org.popup.waiting : t.org.popup.refused);
    });
    this.#add.disabled = false;
    this.#saving = false;
  }

  /** Nothing else to do: the card must not be added twice. */
  #tell(text: string): void {
    const close = textButton(t.buttons.close, this.#close, 'primary');
    this.#message.textContent = text;
    this.#root.querySelector('form')!.replaceWith(el('div', { class: 'popup-empty' }, this.#message, close));
    close.focus();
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
