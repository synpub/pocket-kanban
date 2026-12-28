import type { BoardState } from '../../../src/model/types';
import type { Batch } from '../../../src/sync/ledger';
import { LASTS } from '../limits';
import { Contents } from './contents';
import type { BoardServices } from './ports';

/** If the files did not answer. */
const RETRY = 60_000;

/** The files that some batches add. */
const wantedBy = (batches: readonly Batch[]): readonly string[] =>
  [...new Set(batches.flatMap((batch) => (batch.kind === 'do' ? batch.ops.flatMap((op) => (op?.t === 'file.add' ? [op.sha] : [])) : [])))];

/**
 * The contents that a board needs are kept elsewhere, and asking for them takes time. Meanwhile other things happen
 * here: what is being claimed is never released, and what is being released is claimed only after.
 */
export class Attachments {
  readonly #services: Pick<BoardServices, 'db' | 'files' | 'now' | 'wakeAt'>;
  #read: Contents | null = null;
  /** How many changes that have not been applied yet need each content. */
  readonly #claims = new Map<string, number>();
  #releasing: Promise<unknown> = Promise.resolve();
  readonly #claiming = new Set<Promise<unknown>>();
  /** The board is being deleted: nothing more is claimed for it. */
  #closed = false;

  constructor(services: Pick<BoardServices, 'db' | 'files' | 'now' | 'wakeAt'>) { this.#services = services; }

  get #contents(): Contents { return (this.#read ??= new Contents(this.#services.db)); }

  /** What is in memory may no longer be what is written. */
  forget(): void { this.#read = null; }

  has(sha: string, now: number, size: number): boolean { return this.#contents.has(sha, now, size); }

  follow(state: BoardState, log?: ReadonlySet<string>): void { this.#contents.follow(state, this.#services.now(), new Set(this.#claims.keys()), log); }

  #hold(shas: readonly string[]): () => void {
    shas.forEach((sha) => this.#claims.set(sha, (this.#claims.get(sha) ?? 0) + 1));
    return () => shas.forEach((sha) => {
      const left = this.#claims.get(sha)! - 1;
      if (left) this.#claims.set(sha, left);
      else this.#claims.delete(sha);
    });
  }

  /**
   * Before a file can be on a card, its content must be here, sent by the same person (F2-276, F2-278). What it gives
   * back is to be called once the changes have been applied, or refused.
   */
  async claim(batches: readonly Batch[], board: string, user: string): Promise<() => void> {
    const wanted = wantedBy(batches);
    if (!wanted.length) return () => {};
    const letGo = this.#hold(wanted);
    try {
      await this.bring(wanted, board, user);
      return letGo;
    } catch (error) {
      letGo();
      throw error;
    }
  }

  /** From now on the board needs these contents. Gives back those that this person still has to send. */
  async bring(shas: readonly string[], board: string, user: string): Promise<readonly string[]> {
    const work = this.#claim(shas, board, user);
    this.#claiming.add(work);
    try {
      await work;
    } finally {
      this.#claiming.delete(work);
    }
    return shas.filter((sha) => !this.#contents.has(sha, this.#services.now()));
  }

  async #claim(wanted: readonly string[], board: string, user: string): Promise<void> {
    const { files, now, wakeAt } = this.#services;
    await this.#releasing;
    for (const sha of wanted) {
      if (this.#closed) return;
      if (this.#contents.has(sha, now())) continue;
      // If the op is then refused, or never applied, it is released.
      this.#contents.set(sha, 0, now());
      wakeAt(now() + RETRY);
      const found = await files.use(sha, board, user);
      if (found) this.#contents.set(sha, found.size, now() + LASTS.unusedFile);
    }
  }

  async #release(board: string, all: boolean): Promise<void> {
    const { files, now } = this.#services;
    const shas = all ? this.#contents.all() : this.#contents.due(now()).filter((sha) => !this.#claims.has(sha));
    if (!shas.length) return;
    await files.release(shas, board);
    this.#services.db.transaction(() => shas.forEach((sha) => this.#contents.released(sha)));
  }

  /** Those no longer needed, or all of them. It fails if the files do not answer, and can be repeated. */
  release(board: string, all = false): Promise<void> {
    this.#closed ||= all;
    const before = all ? [this.#releasing, ...this.#claiming] : [this.#releasing];
    const work = Promise.allSettled(before).then(() => this.#release(board, all));
    this.#releasing = work.catch(() => { this.forget(); });
    return work;
  }

  /** When something will have to be released. What is late could not be, or was being claimed: a little later. */
  next(): number | null {
    const next = this.#contents.next();
    const now = this.#services.now();
    return next !== null && next <= now ? now + RETRY : next;
  }
}
