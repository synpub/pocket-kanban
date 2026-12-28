import type { Copied, SharedBoardInfo } from '../org/answers';
import type { OrgApi } from '../org/api';
import { OrgError } from '../org/error';
import type { ConnectedServer, CopyInProgress } from '../org/server-record';
import { loadBoard } from '../storage/boards';
import { changeServer, readServer } from '../storage/servers';
import { readWholeBoard, type WholeBoard } from '../storage/whole-board';
import { outgoing, partsOf } from './outgoing';

export type Access = CopyInProgress['access'];

export interface CopyOptions {
  readonly api: OrgApi;
  readonly server: ConnectedServer;
  /** The local board. */
  readonly board: string;
  /** Who will see it, besides the admins. */
  readonly access: Access;
  /** From 0 to 1. */
  readonly onProgress?: (part: number) => void;
  /** Looked at between a part and the next. */
  readonly isStopped?: () => boolean;
}

/**
 * `stopped`: it can be resumed from there. `elsewhere`: another tab is copying it.
 */
export type CopyOutcome =
  | { readonly kind: 'done'; readonly board: SharedBoardInfo; /** The last change of the local board that is there. */ readonly seq: number }
  | { readonly kind: 'stopped' | 'elsewhere' };

/** How many files the server is asked about at a time. */
const ASKED = 100;

class Stopped extends Error {}

const isGone = (error: unknown): boolean => error instanceof OrgError && error.code === 'not-found';

/** The copy of a board that was left halfway. */
export async function copyInProgress(server: string, board: string): Promise<CopyInProgress | null> {
  return (await readServer(server))?.copies?.[board] ?? null;
}

async function remember(server: string, board: string, copy: CopyInProgress | null): Promise<void> {
  // Another board may be copied in another tab.
  await changeServer(server, ({ copies = {} }) => {
    const { [board]: _, ...others } = copies;
    return { copies: { ...others, ...(copy ? { [board]: copy } : {}) } };
  });
}

/** Where the copy had arrived. Null if the server has nothing of it, or no longer. */
async function progressOf(api: OrgApi, { id }: CopyInProgress): Promise<Copied | null> {
  try {
    return await api.copyProgress(id);
  } catch (error) {
    if (isGone(error)) return null;
    throw error;
  }
}

async function cancel(api: OrgApi, server: string, board: string, { id }: CopyInProgress): Promise<void> {
  try {
    await api.cancelCopy(id);
  } catch (error) {
    if (!isGone(error)) throw error;
  }
  await remember(server, board, null);
}

/** It is a board like the others. From here on nothing is asked to the server: whatever happens, it is not copied again. */
async function finish(server: string, local: string, board: SharedBoardInfo, seq: number): Promise<CopyOutcome> {
  await changeServer(server, ({ copies = {}, boards }) => {
    const { [local]: _, ...others } = copies;
    return { copies: others, boards: [...boards.filter(({ id }) => id !== board.id), board] };
  });
  return { kind: 'done', board, seq };
}

/** One tab at a time: the others must not touch what it is doing. */
const alone = (server: string, board: string, work: () => Promise<CopyOutcome>): Promise<CopyOutcome> =>
  navigator.locks.request(`pocket-kanban copy ${server} ${board}`, { ifAvailable: true }, async (lock) => (lock ? work() : { kind: 'elsewhere' } as const));

/** Nothing of it stays on the server: `stopped`. If it had arrived at the end, and nobody knew, it is a board: `done`. */
export async function giveUpCopy(api: OrgApi, server: string, board: string): Promise<CopyOutcome> {
  return alone(server, board, async () => {
    const copy = await copyInProgress(server, board);
    if (!copy) return { kind: 'stopped' };
    const progress = await progressOf(api, copy);
    if (progress?.board) return finish(server, board, progress.board, copy.seq);
    await cancel(api, server, board, copy);
    return { kind: 'stopped' };
  });
}

/** One copy, from the beginning or from where it was. */
class Copying {
  readonly #options: CopyOptions;
  readonly #whole: WholeBoard;
  readonly #id: string;
  /** What has been sent, and what there is to send: characters and bytes. */
  #sent = 0;
  #total = 1;

  constructor(options: CopyOptions, whole: WholeBoard, id: string) { [this.#options, this.#whole, this.#id] = [options, whole, id]; }

  #advance(size: number): void {
    this.#sent += size;
    this.#options.onProgress?.(Math.min(1, this.#sent / this.#total));
    if (this.#options.isStopped?.()) throw new Stopped();
  }

  async run({ last, done }: Copied): Promise<SharedBoardInfo> {
    const { api, access, server } = this.#options;
    const { rows, rest } = outgoing(this.#whole, this.#id, server.user.id);
    if (!done) {
      const parts = [...partsOf(rows, last)];
      this.#total = [...parts.map(({ text }) => text.length), rest.length, ...this.#whole.files.map(([, { size }]) => size)].reduce((sum, size) => sum + size, 0);
      this.#advance(0);
      for (const { text } of parts) {
        await api.sendCopyLog(this.#id, text);
        this.#advance(text.length);
      }
      const broken = await this.#sendFiles();
      // The cards go on naming them, as when their content was lost here.
      const files = this.#whole.files.filter(([sha]) => !broken.has(sha));
      await api.sendCopy(this.#id, broken.size ? outgoing({ ...this.#whole, files }, this.#id, server.user.id).rest : rest);
      this.#advance(rest.length);
    }
    return api.endCopy(this.#id, access);
  }

  /**
   * The server says which ones are missing: those sent the last time are already there. Gives back those that are no
   * longer what they were.
   */
  async #sendFiles(): Promise<ReadonlySet<string>> {
    const { api } = this.#options;
    const { files } = this.#whole;
    const broken = new Set<string>();
    for (let n = 0; n < files.length; n += ASKED) {
      const some = files.slice(n, n + ASKED);
      const shas = some.map(([sha]) => sha);
      const missing = new Set(await api.neededByCopy(this.#id, shas));
      for (const [sha, content] of some) {
        if (missing.has(sha) && !await this.#sendFile(sha, content)) broken.add(sha);
        this.#advance(content.size);
      }
      if (missing.size) await api.neededByCopy(this.#id, [...missing]);
    }
    return broken;
  }

  async #sendFile(sha: string, content: Blob): Promise<boolean> {
    try {
      await this.#options.api.sendCopyFile(this.#id, sha, content);
      return true;
    } catch (error) {
      if (error instanceof OrgError && error.code === 'wrong-content') return false;
      throw error;
    }
  }
}

/** Who sees it may have been chosen again after it had become a board. */
async function correctAccess(api: OrgApi, board: string, before: Access, now: Access): Promise<void> {
  const next = new Map(now.map(({ user, rights }) => [user, rights]));
  for (const user of new Set([...before.map((each) => each.user), ...next.keys()])) {
    try {
      await api.giveBoard(board, user, next.get(user) ?? null);
    } catch (error) {
      // As when it ends: who has gone cannot have it, and who has become an admin has it anyway.
      if (!isGone(error) && !(error instanceof OrgError && error.code === 'admin-has-all')) throw error;
    }
  }
}

async function begin({ api, server, board, access }: CopyOptions, seq: number): Promise<string> {
  const { id } = await api.beginCopy();
  await remember(server.id, board, { id, seq, access });
  return id;
}

async function copyNow(options: CopyOptions): Promise<CopyOutcome> {
  const { api, server, board, access } = options;
  const whole = await readWholeBoard(board);
  const { seq } = whole.saved;
  const known = await copyInProgress(server.id, board);
  const progress = known && await progressOf(api, known);
  if (progress?.board) {
    // The answer had not arrived. If the local board has changed since, there it is as it was.
    await correctAccess(api, progress.board.id, known!.access, access);
    return finish(server.id, board, progress.board, known!.seq);
  }
  const goesOn = progress !== null && known!.seq === seq;
  if (known && !goesOn) await cancel(api, server.id, board, known);
  if (goesOn) await remember(server.id, board, { ...known!, access });
  const id = goesOn ? known!.id : await begin(options, seq);
  try {
    const copied = await new Copying(options, whole, id).run(progress && goesOn ? progress : { last: 0, done: false, board: null });
    return await finish(server.id, board, copied, seq);
  } catch (error) {
    if (error instanceof Stopped) return { kind: 'stopped' };
    throw error;
  }
}

/**
 * Copies a local board to a server where this person is an admin (F2-245): its history, its files, and then the board.
 * If something fails, or it is stopped, the next time it goes on from there.
 */
export const copyBoard = (options: CopyOptions): Promise<CopyOutcome> => alone(options.server.id, options.board, () => copyNow(options));

/** Whether something was done on the local board after it was copied. */
export const hasChanged = async (board: string, seq: number): Promise<boolean> => (await loadBoard(board)).seq !== seq;
