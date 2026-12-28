import { filesOf } from '../../../src/model/select';
import type { BoardState } from '../../../src/model/types';
import { DEPTH } from '../../../src/sync/stacks';
import { begin, PAGE, readBoard, restoreProgress, saveBoard } from '../backup/board';
import { readRows, type BoardBackup, type BoardHead } from '../backup/format';
import type { Attachments } from '../board/attachments';
import { KEPT_FOR } from '../board/contents';
import { putOldRows } from '../board/old-log';
import type { BoardServices } from '../board/ports';
import { Refused } from '../refused';
import { textOf, type Bytes } from '../streams';
import { acceptRows, acceptState } from './check';

export interface CopyProgress {
  /** Up to where the history is here. */
  readonly last: number;
  /** All of it is here. */
  readonly done: boolean;
  /** How much room it takes. */
  readonly bytes: number;
}

const markOf = (owner: string): string => `copy:${owner}`;

/** The owner is the only one who can undo something. */
const areSteps = ({ seq, steps }: BoardHead, owner: string): boolean => Object.entries(steps).every(([user, { undo, redo }]) =>
  user === owner && [undo, redo].every((all) => all.length <= DEPTH && all.every((one) => one > 0 && one <= seq)));

/** Whatever the list says, those on a card are needed, and those that were removed are kept no longer than here (C-38). */
function acceptFiles(files: BoardHead['files'], state: BoardState, now: number): BoardHead['files'] {
  const used = filesOf(state);
  const removed = files.flatMap(({ sha, size, until }) => (used.has(sha) || until === null ? [] : [{ sha, size, until: Math.min(until, now + KEPT_FOR) }]));
  return [...[...used].map((sha) => ({ sha, size: 0, until: null })), ...removed];
}

/**
 * A local board that is being copied here (F2-245). Until the end it is not a board: nobody can see it, not even who
 * copies it. It arrives from outside: everything in it is checked.
 */
export class Incoming {
  readonly #services: Pick<BoardServices, 'db' | 'now' | 'space'>;
  readonly #attachments: Attachments;
  readonly #isGone: () => boolean;

  constructor(services: Pick<BoardServices, 'db' | 'now' | 'space'>, attachments: Attachments, isGone: () => boolean) {
    [this.#services, this.#attachments, this.#isGone] = [services, attachments, isGone];
  }

  /** What arrives after it was given up must not leave anything behind. */
  #begin(owner: string): void {
    if (this.#isGone()) throw new Refused('not-found');
    begin(this.#services.db, markOf(owner));
  }

  progress(owner: string): CopyProgress {
    const { db } = this.#services;
    return { ...restoreProgress(db, markOf(owner)), bytes: db.size() };
  }

  /** The next batches of the history, one for each line. */
  async addLog(owner: string, content: Bytes): Promise<CopyProgress> {
    const { db, now, space } = this.#services;
    const rows = readRows(await textOf(content, PAGE));
    const accepted = rows && acceptRows(rows, owner, now());
    if (!accepted) throw new Refused('invalid');
    this.#begin(owner);
    const { last, done } = this.progress(owner);
    if (done || accepted[0]!.first !== last + 1) throw new Refused('invalid');
    db.transaction(() => {
      putOldRows(db, accepted);
      if (db.size() > space.bytes) throw new Refused('too-large');
    });
    return this.progress(owner);
  }

  /** Those that have not been sent yet. */
  async needs(board: string, owner: string, shas: readonly string[]): Promise<readonly string[]> {
    this.#begin(owner);
    if (this.progress(owner).done) throw new Refused('invalid');
    return this.#attachments.bring([...new Set(shas)], board, owner);
  }

  /** The end: the board as it is now, once its history and its files are here. */
  async finish(id: string, owner: string, content: Bytes): Promise<void> {
    const { db, now, space } = this.#services;
    const board = this.#accept(await readBoard(content), id, owner);
    if (JSON.stringify(board.state).length > space.characters) throw new Refused('too-large');
    this.#begin(owner);
    db.transaction(() => {
      const { last, done } = this.progress(owner);
      // The answer of the first time did not arrive.
      if (done) return;
      if (board.head.seq !== last) throw new Refused('invalid');
      const files = this.#check(board);
      // Those sent and no longer needed are released.
      db.all('UPDATE files SET until = ?', now());
      saveBoard(db, board, files);
    });
    this.#attachments.forget();
  }

  #accept(board: BoardBackup | null, id: string, owner: string): BoardBackup {
    const now = this.#services.now();
    const state = board && acceptState(board.state, owner, now);
    if (!state || board.rows.length || board.head.board !== id || !areSteps(board.head, owner)) throw new Refused('invalid');
    return { state, head: { ...board.head, files: acceptFiles(board.head.files, state, now) }, rows: [] };
  }

  /** The files that it needs must be here, and be as long as it says. Gives back how long they are. */
  #check({ head, state }: BoardBackup): ReadonlyMap<string, number> {
    const now = this.#services.now();
    const here = new Map(this.#services.db.all<{ sha: string; size: number }>('SELECT sha, size FROM files WHERE until > ?', now).map(({ sha, size }) => [sha, size]));
    const lost = new Set(head.lost);
    if ([...filesOf(state)].some((sha) => !here.has(sha) && !lost.has(sha))) throw new Refused('wrong-content');
    const isLong = Object.values(state.cards).every(({ files }) => files.every(({ sha, size }) => (here.get(sha) ?? size) === size));
    if (!isLong) throw new Refused('invalid');
    return here;
  }

  /** For the Org, once it is all here. */
  mustBeDone(owner: string): void { if (this.#isGone() || !this.progress(owner).done) throw new Refused('not-found'); }
}
