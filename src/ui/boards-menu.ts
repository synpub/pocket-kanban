import { drafted, takeLost } from '../board/drafts';
import { t } from '../i18n';
import type { BoardState } from '../model/types';
import { newColumns } from '../settings/new-columns';
import { commit, createBoard, deleteBoard, duplicateBoard, listBoards } from '../storage/boards';
import { exportBoard } from '../transfer/export';
import { importBoard } from '../transfer/import';
import { askColor, askName, confirmDelete, confirmExport } from './dialogs';
import { askForecastRules } from './forecast-rules';
import { el } from './dom';
import { icon } from './icons';
import { openMenu, type MenuItem } from './menu';
import { saveAs } from './save-as';

interface BoardsContext {
  /** Tells the user if it fails. */
  readonly attempt: (work: () => Promise<void>) => Promise<void>;
  readonly show: (text: string) => void;
  readonly open: (id: string) => Promise<void>;
  /** The open board has been changed, or deleted, without going through it. */
  readonly refresh: () => Promise<void>;
  /** Together with the boards that are elsewhere. */
  readonly arrange: (own: readonly MenuItem[]) => Promise<readonly MenuItem[]>;
  /** After those for a new board. */
  readonly others: readonly MenuItem[];
  /** Where a local board can be copied to. */
  readonly copies: (board: string) => Promise<readonly MenuItem[]>;
}

/** The name of the board, which opens the menu with all of them, and what can be done to a whole board. */
export class BoardsMenu {
  readonly #context: BoardsContext;
  readonly #name = el('span');
  readonly #button: HTMLButtonElement;
  readonly #chooser: HTMLInputElement;
  readonly element: HTMLHeadingElement;
  #state: BoardState | null = null;

  constructor(context: BoardsContext) {
    this.#context = context;
    this.#button = el('button', {
      class: 'board-button', attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, on: { click: () => void context.attempt(() => this.#openMenu()) },
    }, this.#name, icon('chevron'));
    this.element = el('h1', { attrs: { hidden: true } }, this.#button);
    this.#chooser = el('input', { attrs: { type: 'file', accept: '.zip,application/zip', 'aria-label': t.boards.fileToImport }, on: { change: () => {
      const [file] = this.#chooser.files ?? [];
      if (file) void context.attempt(() => this.#import(file));
      // So that choosing the same file again is a change.
      this.#chooser.value = '';
    } } });
  }

  /** Null if there are no boards. */
  update(state: BoardState | null): void {
    this.#state = state;
    this.#name.textContent = state?.name ?? '';
    this.element.hidden = !state;
  }

  readonly create = (): Promise<void> => this.#context.attempt(async () => {
    const name = await askName(t.boards.new, t.boards.create);
    if (name) await this.#context.open((await createBoard(name, Date.now(), newColumns())).state.id);
  });

  readonly exportBoard = (id: string, name: string): void => void this.#context.attempt(() => this.#export(id, name));

  readonly chooseFile = (): void => this.#chooser.click();

  async #openMenu(): Promise<void> {
    const { attempt, open, arrange, others, copies } = this.#context;
    const boards = await arrange((await listBoards()).map((board) => ({
      label: board.name, checked: board.id === this.#state?.id, radio: true, run: () => { if (board.id !== this.#state?.id) void attempt(() => open(board.id)); },
    })));
    if (!this.#state) return;
    const { id, name, color, forecast } = this.#state;
    const places = await copies(id);
    openMenu(this.#button, t.boards.menu, [
      ...boards,
      'separator',
      { label: t.boards.items.new, icon: 'plus', run: () => void this.create() },
      { label: t.boards.items.import, icon: 'upload', run: this.chooseFile },
      ...others,
      'separator',
      { label: t.boards.items.rename, icon: 'edit', run: () => void attempt(() => this.#rename(id, name)) },
      { label: t.boards.items.color, icon: 'drop', run: () => void attempt(() => this.#recolor(id, name, color)) },
      { label: t.boards.items.forecast, icon: 'hourglass', run: () => void attempt(() => this.#changeForecast(id, forecast)) },
      { label: t.boards.items.duplicate, icon: 'copy', run: () => void attempt(async () => {
        await open((await duplicateBoard(id)).state.id);
        this.#context.show(t.boards.duplicated(name));
      }) },
      { label: t.boards.items.export, icon: 'download', run: () => this.exportBoard(id, name) },
      ...places,
      { label: t.boards.items.delete, icon: 'trash', danger: true, run: () => void attempt(() => this.#delete(id, name)) },
    ]);
  }

  async #rename(id: string, current: string): Promise<void> {
    const name = await askName(t.boards.rename, t.buttons.rename, current);
    if (!name || name === current) return;
    await commit(id, [{ t: 'board.set', name }]);
    await this.#context.refresh();
  }

  async #recolor(id: string, name: string, current: BoardState['color']): Promise<void> {
    const color = await askColor(name, current);
    if (color === undefined || color === current) return;
    await commit(id, [{ t: 'board.set', color }]);
    await this.#context.refresh();
  }

  async #changeForecast(id: string, current: BoardState['forecast']): Promise<void> {
    const op = await askForecastRules(current);
    if (!op) return;
    await commit(id, [op]);
    await this.#context.refresh();
  }

  async #export(id: string, board: string): Promise<void> {
    if (!await confirmExport(board)) return;
    this.#context.show(t.boards.exporting);
    const { name, file } = await exportBoard(id);
    saveAs(file, name);
    this.#context.show(t.boards.exported(board));
  }

  async #import(file: File): Promise<void> {
    this.#context.show(t.boards.importing);
    const { id, name, missing } = await importBoard(file);
    await this.#context.open(id);
    this.#context.show(t.boards.imported(name) + (missing ? ` ${t.boards.missing(missing)}` : ''));
  }

  async #delete(id: string, name: string): Promise<void> {
    const answer = await confirmDelete(name);
    if (answer === 'export') return this.#export(id, name);
    if (answer !== 'delete') return;
    await deleteBoard(id);
    // Deleted on purpose, with what was being typed here.
    for (const drafts of drafted()) if (drafts.board === id) takeLost(drafts, undefined);
    await this.#context.refresh();
  }
}
