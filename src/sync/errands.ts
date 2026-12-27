import { boardsHere } from '../storage/shared';
import type { Lost } from './copies';
import type { Remote } from './remote';
import { SharedSession, type SessionDelays } from './shared-session';
import type { Status } from './status';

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

/** `later`: the server cannot be reached, and it would be the same for the others. */
type Outcome = 'done' | 'later';
const LATER: readonly Status['kind'][] = ['offline', 'server', 'daily-limit', 'outdated'];
/** Another tab may have the board, and be waiting too. */
const PATIENCE = 30_000;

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
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    const session = new SharedSession({ server, user, board }, remote(board), {
      onChange: () => {}, onStepRefused: () => {}, onRestored: () => {},
      onError: this.#events.onError, onLost: this.#events.onLost,
      onStatus: ({ kind }) => {
        if (LATER.includes(kind)) resolve('later');
        // With no space left, the others may still have what makes some.
        else if (kind === 'synced' || kind === 'read-only' || kind === 'full') resolve('done');
      },
      onOver: (why, lost) => {
        resolve(why === 'ended' ? 'done' : 'later');
        this.#events.onOver(why, board, lost);
      },
    }, delays);
    const timer = setTimeout(() => resolve('done'), PATIENCE);
    let left: Promise<void> | null = null;
    const leave = (): Promise<void> => {
      resolve('done');
      return (left ??= session.close());
    };
    this.#visiting = { board, leave };
    const outcome = await promise;
    clearTimeout(timer);
    await leave();
    this.#visiting = null;
    return outcome;
  }
}
