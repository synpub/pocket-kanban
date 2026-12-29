import { FIRST_VIEW, savedView, saveView, type ViewChoice } from '../board/view-choice';
import { addWhiteboard, whiteboardsOf } from '../board/whiteboards';
import { t } from '../i18n';
import type { Op } from '../model/schema';
import type { BoardState, Whiteboard } from '../model/types';
import { isReading } from './access';
import { askName, confirmRemoval } from './dialogs';
import { el } from './dom';
import { icon } from './icons';
import { openMenu, type MenuItem } from './menu';
import { toolButton } from './parts';
import { askWhiteboard } from './whiteboard-dialogs';

interface ViewsContext {
  /** Tells whether it was saved. */
  readonly change: (make: (state: BoardState) => readonly Op[]) => Promise<boolean>;
  readonly offerUndo: (text: string) => void;
  /** Another view has been chosen: the page has to be drawn again. */
  readonly onChoice: () => void;
}

/** How this tab shows the board: the columns, the forecast, or one of its whiteboards, and with the lines of the dependencies or not. */
export class Views {
  readonly #context: ViewsContext;
  readonly #name = el('span', { class: 'tool-text' });
  readonly #sign = el('span', { class: 'view-sign' });
  /** Which view, and what can be done with the whiteboards. */
  readonly button = el('button', {
    class: 'button quiet tool view-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, on: { click: () => this.#openMenu() },
  }, this.#sign, this.#name, icon('chevron'));
  readonly linesButton = toolButton('needs', t.needs.lines, () => this.#choose({ lines: !this.#choice.lines }));
  #state: BoardState | null = null;
  #choice = FIRST_VIEW;

  constructor(context: ViewsContext) {
    this.#context = context;
    this.linesButton.title = t.needs.linesHint;
  }

  get choice(): ViewChoice {
    return this.#choice;
  }

  update(state: BoardState): void {
    if (state.id !== this.#state?.id) this.#choice = savedView(state.id);
    this.#state = state;
    // Somebody has deleted it: the cards are all in the columns.
    if (this.#choice.whiteboard !== null && !state.whiteboards[this.#choice.whiteboard]) this.#keep({ whiteboard: null });
    const { whiteboard, forecast, lines } = this.#choice;
    const name = whiteboard !== null ? state.whiteboards[whiteboard]!.name : forecast ? t.forecast.name : t.whiteboards.columns;
    this.#sign.replaceChildren(icon(whiteboard !== null ? 'note' : forecast ? 'forecast' : 'columns'));
    this.#name.textContent = name;
    this.button.title = `${t.whiteboards.view}: ${name}`;
    this.button.setAttribute('aria-label', this.button.title);
    this.linesButton.setAttribute('aria-pressed', String(lines));
  }

  #keep(change: Partial<ViewChoice>): void {
    this.#choice = { ...this.#choice, ...change };
    saveView(this.#state!.id, this.#choice);
  }

  #choose(change: Partial<ViewChoice>): void {
    if (!this.#state) return;
    this.#keep(change);
    this.#context.onChoice();
  }

  #openMenu(): void {
    const state = this.#state;
    if (!state) return;
    const words = t.whiteboards;
    const { whiteboard, forecast } = this.#choice;
    const current = whiteboard === null ? undefined : state.whiteboards[whiteboard];
    const all = whiteboardsOf(state);
    const items: MenuItem[] = [
      { label: words.columns, icon: 'columns', radio: true, checked: !current && !forecast, run: () => this.#choose({ whiteboard: null, forecast: false }) },
      { label: t.forecast.name, icon: 'forecast', radio: true, checked: forecast, run: () => this.#choose({ whiteboard: null, forecast: true }) },
      ...(all.length ? [{ group: words.title, items: all.map(({ id, name }) => ({ label: name, icon: 'note' as const, radio: true, checked: id === whiteboard, run: () => this.#choose({ whiteboard: id, forecast: false }) })) }] : []),
      ...(isReading() ? [] : ['separator' as const, { label: words.new, icon: 'plus' as const, run: () => void this.#create() }]),
      ...(isReading() || !current ? [] : [
        { label: words.rename, icon: 'edit' as const, run: () => void this.#rename(current) },
        { label: words.delete, icon: 'trash' as const, danger: true, run: () => void this.#delete(current) },
      ]),
    ];
    openMenu(this.button, words.view, items);
  }

  /** While a question was open, the browser's history may have led to another board. */
  #change(board: string, op: Op): Promise<boolean> {
    return this.#state?.id === board ? this.#context.change(() => [op]) : Promise.resolve(false);
  }

  async #create(): Promise<void> {
    const board = this.#state!.id;
    const wanted = await askWhiteboard();
    if (!wanted) return;
    const { id, ops: [op] } = addWhiteboard(wanted.name, wanted.background);
    if (await this.#change(board, op!) && this.#state?.id === board) this.#choose({ whiteboard: id, forecast: false });
  }

  async #rename({ id, name: current }: Whiteboard): Promise<void> {
    const board = this.#state!.id;
    const name = await askName(t.whiteboards.renameTitle, t.buttons.rename, current);
    if (name && name !== current) await this.#change(board, { t: 'whiteboard.set', id, name });
  }

  async #delete({ id, name }: Whiteboard): Promise<void> {
    const board = this.#state!.id;
    if (!await confirmRemoval(t.whiteboards.deleteQuestion(name), t.whiteboards.deleteText, t.buttons.delete)) return;
    // Somebody else may have been faster.
    if (this.#state?.whiteboards[id] && await this.#change(board, { t: 'whiteboard.remove', id })) this.#context.offerUndo(t.whiteboards.deleted(name));
  }
}
