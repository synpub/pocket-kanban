import { createHash } from 'node:crypto';
import { newId } from '../../../src/model/ids';
import { HOUR, LASTS, SERVER_LIMITS } from '../limits';
import type { Db } from '../ports';
import { Refused } from '../refused';
import { migrate, type Migrations } from '../schema';
import type { FileStore, StoredFile } from './ports';

/** In bytes: a row holds 2 MB. */
const PART = 1_900_000;
const RETRY = 60_000;

const SCHEMA: Migrations = [[
  // `unused` is since when no board needs it.
  `CREATE TABLE files (sha TEXT PRIMARY KEY, content TEXT NOT NULL, size INTEGER NOT NULL, parts INTEGER NOT NULL, unused INTEGER) STRICT, WITHOUT ROWID`,
  'CREATE TABLE parts (content TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (content, n)) STRICT, WITHOUT ROWID',
  // Contents that are arriving, or that stopped halfway: how long they will be, and when the last part came.
  'CREATE TABLE arriving (content TEXT PRIMARY KEY, size INTEGER NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID',
  // Who has sent each content, and so can put it on a board.
  'CREATE TABLE senders (sha TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (sha, user)) STRICT, WITHOUT ROWID',
  'CREATE TABLE uses (sha TEXT NOT NULL, board TEXT NOT NULL, PRIMARY KEY (sha, board)) STRICT, WITHOUT ROWID',
]];

export interface KeeperServices {
  readonly db: Db;
  readonly now: () => number;
  readonly wakeAt: (time: number) => void;
  /** Tells the Org how many bytes are kept here, or about to. False if, with all the others, it is too much. */
  readonly tellSpace: (bytes: number) => Promise<boolean>;
}

interface FileRow { readonly content: string; readonly size: number; readonly parts: number; readonly unused: number | null }

/** Some of the files of the Org, in the database. The same content is kept once, whatever the boards that need it. */
export class FileKeeper implements FileStore {
  readonly #services: KeeperServices;
  /** How many files each person is sending. */
  readonly #sending = new Map<string, number>();

  constructor(services: KeeperServices) {
    this.#services = services;
    migrate(services.db, SCHEMA);
  }

  #find(sha: string): FileRow | null { return this.#services.db.all<FileRow>('SELECT content, size, parts, unused FROM files WHERE sha = ?', sha)[0] ?? null; }

  #drop(content: string): void {
    this.#services.db.all('DELETE FROM parts WHERE content = ?', content);
    this.#services.db.all('DELETE FROM arriving WHERE content = ?', content);
  }

  /** Writes the content while it arrives, never all in memory, and gives back its hash and size. */
  async #write(content: string, length: number, stream: ReadableStream<Uint8Array>): Promise<{ readonly sha: string; readonly size: number; readonly parts: number }> {
    const { db, now } = this.#services;
    const hash = createHash('sha256');
    const part = new Uint8Array(PART);
    let [filled, parts, size] = [0, 0, 0];
    const flush = (): void => {
      if (!filled) return;
      // It took so long that what had arrived was deleted.
      if (!db.all('UPDATE arriving SET at = ? WHERE content = ? RETURNING at', now(), content).length) throw new Refused('unavailable');
      db.all('INSERT INTO parts (content, n, data) VALUES (?, ?, ?)', content, parts++, part.slice(0, filled));
      filled = 0;
    };
    const reader = stream.getReader();
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      const chunk = read.value;
      size += chunk.length;
      if (size > length) {
        await reader.cancel();
        throw new Refused('too-large');
      }
      hash.update(chunk);
      for (let from = 0; from < chunk.length;) {
        const step = Math.min(PART - filled, chunk.length - from);
        part.set(chunk.subarray(from, from + step), filled);
        filled += step;
        from += step;
        if (filled === PART) flush();
      }
    }
    flush();
    return { sha: hash.digest('hex'), size, parts };
  }

  async put(sha: string, user: string, length: number, stream: ReadableStream<Uint8Array>): Promise<void> {
    const sending = this.#sending.get(user) ?? 0;
    // Each of them takes some of the memory of this object.
    if (sending >= SERVER_LIMITS.uploads) throw new Refused('unavailable');
    this.#sending.set(user, sending + 1);
    try {
      await this.#receive(sha, user, length, stream);
    } finally {
      const left = this.#sending.get(user)! - 1;
      if (left) this.#sending.set(user, left);
      else this.#sending.delete(user);
    }
  }

  async #receive(sha: string, user: string, length: number, stream: ReadableStream<Uint8Array>): Promise<void> {
    const { db, now, wakeAt } = this.#services;
    const content = newId();
    db.all('INSERT INTO arriving (content, size, at) VALUES (?, ?, ?)', content, length, now());
    wakeAt(now() + HOUR);
    try {
      // Its place is taken before it arrives: otherwise many at the same moment would all fit.
      if (!await this.#tellSpace()) throw new Refused('files-full');
      const { size, parts, ...real } = await this.#write(content, length, stream);
      if (real.sha !== sha) throw new Refused('wrong-content');
      db.transaction(() => {
        // All of it must still be here: if not, whoever sends it again later would find it broken.
        if (!db.all('SELECT 1 FROM arriving WHERE content = ?', content).length) throw new Refused('unavailable');
        if (this.#find(sha)) {
          this.#drop(content);
          // Who sends it again has all the time to use it.
          db.all('UPDATE files SET unused = ? WHERE sha = ? AND unused IS NOT NULL', now(), sha);
        } else {
          db.all('INSERT INTO files (sha, content, size, parts, unused) VALUES (?, ?, ?, ?, ?)', sha, content, size, parts, now());
          db.all('DELETE FROM arriving WHERE content = ?', content);
        }
        db.all('INSERT OR REPLACE INTO senders (sha, user, at) VALUES (?, ?, ?)', sha, user, now());
      });
    } catch (error) {
      this.#drop(content);
      await this.#tellSpace();
      throw error;
    }
    wakeAt(now() + LASTS.unusedFile);
    await this.#tellSpace();
  }

  get(sha: string, board: string): Promise<StoredFile | null> {
    const { db } = this.#services;
    const file = db.all('SELECT 1 FROM uses WHERE sha = ? AND board = ?', sha, board).length ? this.#find(sha) : null;
    if (!file) return Promise.resolve(null);
    let n = 0;
    const content = new ReadableStream<Uint8Array>({
      pull(controller) {
        const part = n < file.parts ? db.all<{ data: ArrayBuffer | Uint8Array }>('SELECT data FROM parts WHERE content = ? AND n = ?', file.content, n)[0] : undefined;
        n += 1;
        if (part) controller.enqueue(new Uint8Array(part.data));
        // Deleted while it was being sent: half a file must not look like a whole one.
        else if (n <= file.parts) controller.error(new Error('gone'));
        else controller.close();
      },
    });
    return Promise.resolve({ size: file.size, content });
  }

  /** From now on the board needs it: only if it has it already, or if this person has just sent it. */
  use(sha: string, board: string, user: string): { readonly size: number } | null {
    const { db, now } = this.#services;
    const file = this.#find(sha);
    const allowed = db.all('SELECT 1 FROM uses WHERE sha = ? AND board = ?', sha, board).length
      || db.all('SELECT 1 FROM senders WHERE sha = ? AND user = ? AND at > ?', sha, user, now() - LASTS.unusedFile).length;
    if (!file || !allowed) return null;
    db.transaction(() => {
      db.all('INSERT OR IGNORE INTO uses (sha, board) VALUES (?, ?)', sha, board);
      db.all('UPDATE files SET unused = NULL WHERE sha = ? AND unused IS NOT NULL', sha);
    });
    return { size: file.size };
  }

  release(shas: readonly string[], board: string): void {
    const { db, now, wakeAt } = this.#services;
    db.transaction(() => shas.forEach((sha) => {
      db.all('DELETE FROM uses WHERE sha = ? AND board = ?', sha, board);
      db.all('UPDATE files SET unused = ? WHERE sha = ? AND unused IS NULL AND NOT EXISTS (SELECT 1 FROM uses WHERE sha = ?)', now(), sha, sha);
    }));
    wakeAt(now() + LASTS.unusedFile);
  }

  /** Deletes what no board has needed for a day (F2-279), and what stopped halfway. */
  async wake(): Promise<void> {
    const { db, now, wakeAt } = this.#services;
    db.transaction(() => {
      const old = db.all<{ sha: string; content: string }>('SELECT sha, content FROM files WHERE unused <= ? AND NOT EXISTS (SELECT 1 FROM uses WHERE uses.sha = files.sha)', now() - LASTS.unusedFile);
      for (const { sha, content } of old) {
        this.#drop(content);
        db.all('DELETE FROM files WHERE sha = ?', sha);
      }
      for (const { content } of db.all<{ content: string }>('SELECT content FROM arriving WHERE at <= ?', now() - HOUR)) this.#drop(content);
      db.all('DELETE FROM senders WHERE at <= ?', now() - LASTS.unusedFile);
    });
    const [next] = db.all<{ at: number | null }>('SELECT min(at) AS at FROM (SELECT min(unused) + ? AS at FROM files UNION ALL SELECT min(at) + ? FROM arriving)', LASTS.unusedFile, HOUR);
    if (next?.at) wakeAt(Math.max(next.at, now() + 1));
    await this.#tellSpace();
  }

  /** If the Org does not answer, it will be told later. */
  async #tellSpace(): Promise<boolean> {
    const { db, now, wakeAt, tellSpace } = this.#services;
    const [{ bytes }] = db.all<{ bytes: number | null }>('SELECT sum(size) AS bytes FROM (SELECT size FROM files UNION ALL SELECT size FROM arriving)') as readonly [{ bytes: number | null }];
    try {
      return await tellSpace(bytes ?? 0);
    } catch {
      wakeAt(now() + RETRY);
      return true;
    }
  }
}
