import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import { readBlob, type PreparedFile } from '../storage/blobs';
import { commit, loadBoard, openBoard, type Board } from '../storage/boards';
import { readHistory, type History } from '../storage/history';
import { stepBoard, type StepResult } from '../storage/steps';
import { watchBoards } from '../storage/channel';
import type { Mark, OpenBoard } from './open-board';
import { reuseEqual } from './reuse';

export interface SessionEvents {
  readonly onChange: (state: BoardState) => void;
  /** The board was deleted, here or in another tab. */
  readonly onDeleted: () => void;
  readonly onError: (error: unknown) => void;
}

/** The board shown in this page: applies the user's changes one after the other, and follows the other tabs. */
export class BoardSession implements OpenBoard {
  readonly me = null;
  readonly readOnly = false;
  #board: Board | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #events: SessionEvents;
  readonly #stop: () => void;

  constructor(events: SessionEvents) {
    this.#events = events;
    this.#stop = watchBoards((event) => {
      if (event.board !== this.#board?.state.id) return;
      if (event.type === 'deleted') this.#forget();
      // With the same number, only what can be undone may have changed.
      else if (event.seq >= this.#board.seq) void this.refresh();
    });
  }

  get state(): BoardState | null {
    return this.#board?.state ?? null;
  }

  next(): Mark | null {
    return this.#board?.seq ?? null;
  }

  get can(): { readonly undo: boolean; readonly redo: boolean } {
    return { undo: this.#board?.canUndo ?? false, redo: this.#board?.canRedo ?? false };
  }

  /** Changes already made are saved first, in the board they belong to. */
  open(id: string): Promise<void> {
    const run = async (): Promise<void> => {
      const board = await openBoard(id);
      this.#board = null;
      this.#show(board);
    };
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /**
   * `make` receives the board as the changes before this one have left it, so quick changes in a
   * row do not work on old data. Tells whether the change was saved.
   */
  change(make: (state: BoardState) => readonly Op[], files: readonly PreparedFile[] = []): Promise<boolean> {
    const board = this.state?.id;
    const run = async (): Promise<boolean> => {
      try {
        const state = this.state;
        if (!state || state.id !== board) return false;
        const ops = make(state);
        if (ops.length) this.#show(await commit(state.id, ops, { files }));
        return true;
      } catch (error) {
        this.#events.onError(error);
        await this.refresh();
        return false;
      }
    };
    const result = this.#queue.then(run);
    this.#queue = result;
    return result;
  }

  /** Undoes, or redoes, the last action: with `only`, just that one. `onDone` runs before the board is shown. Null if it failed. */
  step(kind: 'undo' | 'redo', only?: Mark, onDone?: () => void): Promise<StepResult | null> {
    const board = this.state?.id;
    const run = async (): Promise<StepResult | null> => {
      try {
        if (board === undefined || this.state?.id !== board) return null;
        const result = await stepBoard(board, kind, only === undefined ? {} : { only: Number(only) });
        if (result.outcome === 'done') onDone?.();
        this.#show(result.board);
        return result;
      } catch (error) {
        this.#events.onError(error);
        await this.refresh();
        return null;
      }
    };
    const result = this.#queue.then(run);
    this.#queue = result;
    return result;
  }

  async history(count: number, card?: string): Promise<History> {
    return this.state ? readHistory(this.state.id, count, card) : { actions: [], more: false };
  }

  file(sha: string): Promise<Blob | null> { return readBlob(sha); }

  /** Reads the board again, in case something was missed. */
  async refresh(): Promise<void> {
    const id = this.#board?.state.id;
    if (id === undefined) return;
    try {
      this.#show(await loadBoard(id));
    } catch (error) {
      if (error instanceof KanbanError && error.code === 'not-found') this.#forget(id);
      else this.#events.onError(error);
    }
  }

  close(): void {
    this.#stop();
    this.#board = null;
  }

  /** Reads and writes may finish out of order: an older board never replaces a newer one, or a different one. */
  #show(board: Board): void {
    const shown = this.#board;
    const steps = shown?.canUndo !== board.canUndo || shown.canRedo !== board.canRedo;
    if (shown && (shown.state.id !== board.state.id || shown.seq > board.seq || (shown.seq === board.seq && !steps))) return;
    const state = reuseEqual(shown?.state, board.state);
    this.#board = { ...board, state };
    this.#events.onChange(state);
  }

  #forget(id = this.#board?.state.id): void {
    if (!this.#board || this.#board.state.id !== id) return;
    this.#board = null;
    this.#events.onDeleted();
  }
}
