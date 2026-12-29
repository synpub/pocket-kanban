import type { ViewChoice } from '../board/view-choice';
import type { BoardState, Card } from '../model/types';
import { BoardView } from './board-view';
import type { BoardCommands } from './commands';
import { el } from './dom';
import { ForecastView } from './forecast-view';
import { NeedLines } from './need-lines';
import { WhiteboardView } from './whiteboard-view';

/** The open board, as the tab shows it: its columns, its forecast, or one of its whiteboards. The columns are always there, with what is being typed in them. */
export class Stage {
  readonly element: HTMLElement;
  readonly #commands: BoardCommands;
  readonly #columns: BoardView;
  readonly #lines: NeedLines;
  #whiteboard: WhiteboardView | null = null;
  #forecast: ForecastView | null = null;
  #linked = 0;
  /** What was being typed on the whiteboards that are not in sight. */
  readonly #notes = new Map<string, string>();
  #known: ReadonlySet<string> = new Set();

  constructor(readonly board: string, commands: BoardCommands) {
    this.#commands = commands;
    this.#columns = new BoardView(board, commands);
    this.element = el('div', { class: 'stage' }, this.#columns.element);
    this.#lines = new NeedLines(this.element);
    this.element.append(this.#lines.element);
  }

  /** What is being typed, by the ID of its column or of its whiteboard. */
  get texts(): BoardView['texts'] {
    return [...this.#columns.texts, ...this.#noteTexts];
  }

  set texts(texts: BoardView['texts']) {
    this.#columns.texts = texts.filter(([id]) => !this.#known.has(id));
    for (const [id, text] of texts) if (this.#known.has(id)) this.#keepNote(id, text);
  }

  takeTexts(): readonly string[] {
    const notes = [...this.#notes.values(), this.#whiteboard?.composer.take() ?? ''].filter(Boolean);
    this.#notes.clear();
    return [...this.#columns.takeTexts(), ...notes];
  }

  get #noteTexts(): BoardView['texts'] {
    const { id, composer } = this.#whiteboard ?? {};
    return [...this.#notes, ...(id !== undefined && composer?.draft ? [[id, composer.draft] as const] : [])];
  }

  #keepNote(id: string, text: string): void {
    if (this.#whiteboard?.id === id) this.#whiteboard.composer.restore(text);
    else this.#notes.set(id, text);
  }

  /** How many lines are on the board. */
  get linked(): number {
    return this.#linked;
  }

  render(state: BoardState, matches: (card: Card) => boolean, { whiteboard, forecast, lines }: ViewChoice): void {
    this.#columns.element.hidden = whiteboard !== null || forecast;
    this.#columns.render(state, matches);
    this.#known = new Set(Object.keys(state.whiteboards));
    if (this.#whiteboard?.id !== (whiteboard ?? undefined)) this.#goTo(whiteboard);
    this.#giveBackLost();
    this.#whiteboard?.render(state, matches);
    this.#showForecast(forecast);
    this.#forecast?.render(state, matches);
    this.#linked = this.#lines.update(lines ? state : null, this.#front.element);
  }

  /** What the user sees. */
  get #front(): WhiteboardView | ForecastView | BoardView {
    return this.#whiteboard ?? this.#forecast ?? this.#columns;
  }

  #showForecast(on: boolean): void {
    if (on === (this.#forecast !== null)) return;
    this.#forecast?.destroy();
    // It draws itself again when the time goes by, and the lines have to follow it.
    this.#forecast = on ? new ForecastView(this.board, this.#commands, () => this.#lines.moved()) : null;
    if (this.#forecast) this.#lines.element.before(this.#forecast.element);
  }

  #goTo(whiteboard: string | null): void {
    const { id, composer } = this.#whiteboard ?? {};
    if (id !== undefined && composer?.draft) this.#notes.set(id, composer.draft);
    this.#whiteboard?.destroy();
    this.#whiteboard = whiteboard === null ? null : new WhiteboardView(whiteboard, this.#commands);
    if (!this.#whiteboard) return;
    this.#lines.element.before(this.#whiteboard.element);
    const draft = this.#notes.get(this.#whiteboard.id);
    if (draft) this.#whiteboard.composer.restore(draft);
    this.#notes.delete(this.#whiteboard.id);
  }

  /** What was being typed on a whiteboard that somebody has deleted. */
  #giveBackLost(): void {
    const lost = [...this.#notes].filter(([id]) => !this.#known.has(id));
    for (const [id] of lost) this.#notes.delete(id);
    if (lost.length) this.#commands.showLostTexts(lost.map(([, text]) => text), 'whiteboard');
  }

  /** Brings a card in sight, without selecting it. */
  reveal(id: string): void {
    if (this.#whiteboard) this.#whiteboard.reveal(id);
    else if (this.#forecast) this.#forecast.reveal(id);
    else this.#columns.element.querySelector(`[data-card="${id}"]`)?.closest('li')?.scrollIntoView({ block: 'nearest' });
  }

  focusOn(id: string): void {
    this.#front.focusOn(id);
  }

  destroy(): void {
    const notes = this.#noteTexts.map(([, text]) => text);
    this.#lines.destroy();
    this.#whiteboard?.destroy();
    this.#forecast?.destroy();
    this.#columns.destroy();
    this.element.remove();
    if (notes.length) this.#commands.showLostTexts(notes);
  }
}
