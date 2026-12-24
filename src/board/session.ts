import { KanbanError } from '../errors';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { PreparedFile } from '../storage/blobs';
import { commit, loadBoard, openBoard, type Board } from '../storage/boards';
import { watchBoards } from '../storage/channel';
import { reuseEqual } from './reuse';

export interface SessionEvents {
  readonly onChange: (state: BoardState) => void;
  /** The board was deleted, here or in another tab. */
  readonly onDeleted: () => void;
  readonly onError: (error: unknown) => void;
}

/** The board shown in this page: applies the user's changes one after the other, and follows the other tabs. */
export class BoardSession {
  #board: Board | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #events: SessionEvents;
  readonly #stop: () => void;

  constructor(events: SessionEvents) {
    this.#events = events;
    this.#stop = watchBoards((event) => {
      if (event.board !== this.#board?.state.id) return;
      if (event.type === 'deleted') this.#forget();
      else if (event.seq > this.#board.seq) void this.refresh();
    });
  }

  get state(): BoardState | null {
    return this.#board?.state ?? null;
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
    if (shown && (shown.state.id !== board.state.id || shown.seq >= board.seq)) return;
    const state = reuseEqual(shown?.state, board.state);
    this.#board = { state, seq: board.seq };
    this.#events.onChange(state);
  }

  #forget(id = this.#board?.state.id): void {
    if (!this.#board || this.#board.state.id !== id) return;
    this.#board = null;
    this.#events.onDeleted();
  }
}
