import { filesOf } from '../../../src/model/select';
import type { BoardState } from '../../../src/model/types';
import type { LogRow } from '../../../src/sync/rows';
import { DAY } from '../limits';
import type { Db } from '../ports';

/** How long the content of a file is kept after it was removed, so that it can come back (C-38). */
export const KEPT_FOR = 30 * DAY;

interface Kept { readonly size: number; readonly until: number | null }

/** The contents that a board needs, and until when. Those no longer on a card come from a file that was removed. */
export class Contents {
  readonly #db: Db;
  readonly #kept: Map<string, Kept>;

  constructor(db: Db) {
    this.#db = db;
    this.#kept = new Map(db.all<Kept & { sha: string }>('SELECT sha, size, until FROM files').map(({ sha, size, until }) => [sha, { size, until }]));
  }

  /** With `size`, only if it is that long. */
  has(sha: string, now: number, size?: number): boolean {
    const kept = this.#kept.get(sha);
    return kept !== undefined && (kept.until === null || kept.until > now) && (size === undefined || kept.size === size);
  }

  set(sha: string, size: number, until: number | null): void {
    const kept = this.#kept.get(sha);
    if (kept && kept.until === until && kept.size === size) return;
    this.#db.all('INSERT OR REPLACE INTO files (sha, size, until) VALUES (?, ?, ?)', sha, size, until);
    this.#kept.set(sha, { size, until });
  }

  /**
   * After some files were added or removed. `log` has the contents still named there, if something was deleted forever.
   * Those in `held` are about to be used by a change that has not been applied yet.
   */
  follow(state: BoardState, now: number, held: ReadonlySet<string>, log?: ReadonlySet<string>): void {
    const used = filesOf(state);
    for (const [sha, { size, until }] of this.#kept) {
      if (used.has(sha)) this.set(sha, size, null);
      else if (log && !log.has(sha) && !held.has(sha)) this.set(sha, size, Math.min(until ?? now, now));
      else if (until === null) this.set(sha, size, now + KEPT_FOR);
    }
  }

  /** No longer needed: to be released. */
  due(now: number): readonly string[] {
    return [...this.#kept].filter(([, { until }]) => until !== null && until <= now).map(([sha]) => sha);
  }

  all(): readonly string[] { return [...this.#kept.keys()]; }

  next(): number | null {
    let next: number | null = null;
    for (const { until } of this.#kept.values()) if (until !== null && (next === null || until < next)) next = until;
    return next;
  }

  released(sha: string): void {
    this.#db.all('DELETE FROM files WHERE sha = ?', sha);
    this.#kept.delete(sha);
  }
}

export const contentsIn = (row: LogRow): readonly string[] => row.entries.flatMap(({ sha }) => sha ?? []);
