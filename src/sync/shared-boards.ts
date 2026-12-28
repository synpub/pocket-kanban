import type { Mark, OpenBoard } from '../board/open-board';
import type { Op } from '../model/schema';
import type { BoardState } from '../model/types';
import type { PreparedFile } from '../storage/blobs';
import type { Action, History } from '../storage/history';
import type { StepResult } from '../storage/steps';
import type { Lost } from './copies';
import { Errands } from './errands';
import { RecentFiles } from './recent-files';
import type { Remote } from './remote';
import type { SharedHistory } from './shared-history';
import { SESSION_DELAYS, SharedSession, type SessionDelays, type SharedEvents } from './shared-session';
import type { Status } from './status';

export interface SharedBoardsEvents extends Omit<SharedEvents, 'onOver'> {
  /** The `name` is null if the board never arrived. */
  readonly onOver: (why: 'signed-out' | 'ended', board: { readonly id: string; readonly name: string | null }, lost: readonly Lost[]) => void;
  /** The same, for a board that was not open. */
  readonly onGoneElsewhere: (board: string, lost: readonly Lost[]) => void;
  /** Something done here has just been confirmed: only now it is in the history. */
  readonly onConfirmed: () => void;
}

export interface SharedBoardsOptions {
  /** As in `Place`. */
  readonly server: string;
  readonly user: string;
  readonly remote: (board: string) => Remote;
  readonly delays?: SessionDelays;
}

/** The most that the server gives at a time. */
const PAGE = 50;
const TROUBLES: readonly Status['kind'][] = ['offline', 'server', 'daily-limit'];

/** The shared boards of a person, one at a time: what `BoardSession` is for the local ones. */
export class SharedBoards implements OpenBoard {
  readonly #options: SharedBoardsOptions;
  readonly #events: SharedBoardsEvents;
  readonly #errands: Errands;
  #session: SharedSession | null = null;
  /** The one that is open, or about to be. */
  #current: string | null = null;
  /** Of the board, the last time that it was seen. */
  #name: string | null = null;
  #files = new RecentFiles();
  #queue: Promise<void> = Promise.resolve();
  #arrived = Promise.withResolvers<boolean>();
  #complete = Promise.withResolvers<boolean>();

  constructor(options: SharedBoardsOptions, events: SharedBoardsEvents) {
    this.#options = options;
    this.#events = events;
    const { server, user, remote, delays = SESSION_DELAYS } = options;
    this.#errands = new Errands({ server, user, remote, delays, isOpen: (board) => board === this.#current }, {
      onError: events.onError, onLost: events.onLost,
      onOver: (why, board, lost) => { if (why === 'ended') events.onGoneElsewhere(board, lost); else events.onOver(why, { id: board, name: null }, lost); },
    });
  }

  get me(): string { return this.#options.user; }
  get state(): BoardState | null { return this.#session?.state ?? null; }
  get confirmed(): SharedSession['confirmed'] { return this.#session?.confirmed ?? null; }
  get can(): OpenBoard['can'] { return this.#session?.can ?? { undo: false, redo: false }; }
  /** Also when the two sides do not understand each other any more (F2-268). */
  get readOnly(): boolean { return this.#session?.state != null && (this.#session.rights === 'read' || this.#session.status.kind === 'outdated'); }
  get status(): Status { return this.#session?.status ?? { kind: 'connecting' }; }
  /** Whether the board has arrived: false if another one was opened, or it is no longer accessible. */
  get arrived(): Promise<boolean> { return this.#arrived.promise; }

  /** Whether all that the server has has arrived. False if there is no way, for now. */
  get complete(): Promise<boolean> { return this.#complete.promise; }

  /** What was already here is shown at once. The rest arrives when it can. */
  open(id: string): Promise<void> {
    const run = async (): Promise<void> => {
      await this.#leave();
      this.#current = id;
      await this.#errands.stop(id);
      this.#files = new RecentFiles();
      this.#name = null;
      const { server, user, remote, delays = SESSION_DELAYS } = this.#options;
      const arrived = Promise.withResolvers<boolean>();
      this.#arrived = arrived;
      const complete = Promise.withResolvers<boolean>();
      this.#complete = complete;
      // What a session says after another one has taken its place does not count.
      const now = <T extends readonly unknown[]>(tell: (...args: T) => void) => (...args: T): void => { if (this.#session === session) tell(...args); };
      const { onOver, onStatus, onChange, onConfirmed, onGoneElsewhere: _, ...events } = this.#events;
      let [sending, trouble] = [false, false];
      const session: SharedSession = new SharedSession({ server, user, board: id }, remote(id), {
        onError: events.onError, onLost: now(events.onLost), onStepRefused: now(events.onStepRefused), onRestored: now(events.onRestored),
        onChange: now((state) => {
          this.#name = state.name;
          onChange(state);
          arrived.resolve(true);
        }),
        onStatus: now((status) => {
          onStatus(status);
          if (status.kind !== 'connecting') {
            const isComplete = !TROUBLES.includes(status.kind) && status.kind !== 'outdated';
            complete.resolve(isComplete);
            // It was not when the board was opened.
            if (isComplete) this.#complete = { ...complete, promise: Promise.resolve(true) };
          }
          if (sending && status.kind === 'synced') onConfirmed();
          sending = 'pending' in status && status.pending > 0;
          // The server can be reached again: also for the others.
          if (trouble && (status.kind === 'synced' || status.kind === 'read-only')) void this.visitOthers();
          trouble = TROUBLES.includes(status.kind) || (trouble && sending);
        }),
        onOver: now((why, lost) => {
          const name = this.#name;
          this.#session = null;
          this.#current = null;
          arrived.resolve(false);
          complete.resolve(false);
          onOver(why, { id, name }, lost);
        }),
      }, delays);
      this.#session = session;
      await session.opened;
      // What was done on the one before may still be here.
      void this.visitOthers();
    };
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  /** Looks after the boards that are not open. `listed`: those of the person, if they have just been read. */
  visitOthers(listed?: readonly string[]): Promise<void> { return this.#errands.run(listed); }

  async change(make: (state: BoardState) => readonly Op[], files?: readonly PreparedFile[]): Promise<boolean> {
    return await this.#session?.change(make, files) ?? false;
  }

  next(kind: 'undo' | 'redo'): Mark | null { return this.#session?.next(kind) ?? null; }

  async step(kind: 'undo' | 'redo', only?: Mark, onDone?: () => void): Promise<StepResult | null> {
    return await this.#session?.step(kind, only, onDone) ?? null;
  }

  async refresh(): Promise<void> { await this.#session?.refresh(); }

  async history(count: number, card?: string): Promise<History> {
    const session = this.#session;
    const actions: Action[] = [];
    let before: number | null = null;
    do {
      const page: SharedHistory | undefined = await session?.history(before, Math.min(PAGE, count - actions.length), card);
      if (!page) break;
      actions.push(...page.actions);
      before = page.next;
    } while (before !== null && actions.length < count);
    return { actions, more: before !== null };
  }

  async file(sha: string): Promise<Blob | null> {
    const session = this.#session;
    return session ? this.#files.get(sha, () => session.file(sha)) : null;
  }

  /** What is confirmed no longer counts as unsent. */
  async written(): Promise<void> { await this.#session?.written(); }

  close(): Promise<void> {
    this.#queue = this.#queue.then(async () => {
      await this.#errands.stop();
      await this.#leave();
    });
    return this.#queue;
  }

  async #leave(): Promise<void> {
    const session = this.#session;
    // From now on it is not listened to any more.
    this.#session = null;
    this.#current = null;
    this.#arrived.resolve(false);
    this.#complete.resolve(false);
    await session?.close();
  }
}
