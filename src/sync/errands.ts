import { boardsHere } from '../storage/shared';
import type { Lost } from './copies';
import type { Remote } from './remote';
import type { SessionDelays } from './shared-session';
import { visit, type Outcome } from './visit';

export interface ErrandsOptions {
  /** As in `Place`. */
  readonly server: string;
  readonly user: string;
  readonly remote: (board: string) => Remote;
  readonly delays: SessionDelays;
  /** That one looks after itself. */
  readonly isOpen: (board: string) => boolean;
}

export interface ErrandsEvents {
  readonly onError: (error: unknown) => void;
  readonly onLost: (lost: readonly Lost[]) => void;
  readonly onOver: (why: 'signed-out' | 'ended', board: string, lost: readonly Lost[]) => void;
}

/**
 * Looks after the boards that are not open, one at a time: takes to the server what was done on them (F2-253), and finds
 * out which ones are no longer accessible, so that nothing is lost in silence and no copy is left behind (F2-263).
 */
export class Errands {
  readonly #options: ErrandsOptions;
  readonly #events: ErrandsEvents;
  /** Those that the server gives to the person, the last time that it was asked. */
  #listed: ReadonlySet<string> | null = null;
  #visiting: { readonly board: string; readonly leave: () => Promise<void> } | null = null;
  #running: Promise<void> | null = null;
  #again = false;
  /** Goes up at each stop. */
  #turn = 0;

  constructor(options: ErrandsOptions, events: ErrandsEvents) {
    this.#options = options;
    this.#events = events;
  }

  /** The list may be old: it only says which boards to ask about. */
  run(listed?: readonly string[]): Promise<void> {
    if (listed) this.#listed = new Set(listed);
    this.#again = true;
    this.#running ??= this.#runAll().finally(() => { this.#running = null; });
    return this.#running;
  }

  /** With a board, only if it is that one. */
  async stop(board?: string): Promise<void> {
    if (board === undefined) {
      this.#turn += 1;
      this.#again = false;
    }
    if (board === undefined || this.#visiting?.board === board) await this.#visiting?.leave();
  }

  async #runAll(): Promise<void> {
    while (this.#again) {
      this.#again = false;
      try {
        await this.#round();
      } catch (error) {
        this.#events.onError(error);
      }
    }
  }

  async #round(): Promise<void> {
    const { server, user, isOpen } = this.#options;
    const turn = this.#turn;
    const visited = new Set<string>();
    for (;;) {
      const here = await boardsHere(server, user);
      const next = here.find(({ board, pending }) => !visited.has(board) && !isOpen(board) && (pending || this.#listed?.has(board) === false));
      if (!next || turn !== this.#turn) return;
      visited.add(next.board);
      if (await this.#visit(next.board) === 'later') return;
    }
  }

  async #visit(board: string): Promise<Outcome> {
    const { server, user, remote, delays } = this.#options;
    const { onError, onLost, onOver } = this.#events;
    const { outcome, leave } = visit({ server, user, board }, remote(board), delays, { onError, onLost, onOver: (why, lost) => onOver(why, board, lost) });
    this.#visiting = { board, leave };
    const found = await outcome;
    await leave();
    this.#visiting = null;
    return found;
  }
}
