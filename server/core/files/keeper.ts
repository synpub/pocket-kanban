import { newId } from '../../../src/model/ids';
import { HOUR, LASTS, SERVER_LIMITS } from '../limits';
import type { Db } from '../ports';
import { Refused } from '../refused';
import { migrate, type Migrations } from '../schema';
import type { Bytes } from '../streams';
import { checked, isWhole } from './check';
import { DatabasePlace } from './database';
import { HERE, ONLY_HERE, type Place, type Places } from './place';
import { tryPlace } from './try-place';
import type { FileStore, StoredFile } from './ports';

const RETRY = 60_000;
/** In bytes: how much arrives before it is written down that it is still arriving. */
const ALIVE = 1_900_000;
/** How many contents are deleted outside at a time: the calls that can be made are limited. */
const DELETED = 20;

export const FILES_SCHEMA: Migrations = [[
  // `unused` is since when no board needs it.
  `CREATE TABLE files (sha TEXT PRIMARY KEY, content TEXT NOT NULL, place TEXT NOT NULL, size INTEGER NOT NULL, unused INTEGER) STRICT, WITHOUT ROWID`,
  'CREATE TABLE parts (content TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (content, n)) STRICT, WITHOUT ROWID',
  // Contents that are arriving, or that stopped halfway: how long they will be, and when the last part came.
  'CREATE TABLE arriving (content TEXT PRIMARY KEY, place TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID',
  // Those to be deleted from where they were, and not before when.
  'CREATE TABLE leaving (content TEXT PRIMARY KEY, place TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL) STRICT, WITHOUT ROWID',
  // Who has sent each content, and so can put it on a board.
  'CREATE TABLE senders (sha TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (sha, user)) STRICT, WITHOUT ROWID',
  'CREATE TABLE uses (sha TEXT NOT NULL, board TEXT NOT NULL, PRIMARY KEY (sha, board)) STRICT, WITHOUT ROWID',
]];

/** In bytes. */
export interface FileSpace {
  /** All the files, wherever they are. */
  readonly files: number;
  /** What is in the database, for whatever reason. */
  readonly here: number;
}

export interface KeeperServices {
  readonly db: Db;
  readonly now: () => number;
  readonly wakeAt: (time: number) => void;
  /** Tells the Org what is kept, or about to. False if, with all the others, it is too much. */
  readonly tellSpace: (space: FileSpace) => Promise<boolean>;
  readonly places?: Places;
}

interface FileRow { readonly sha: string; readonly content: string; readonly place: string; readonly size: number }

export interface Moved {
  /** From where to go on: null at the end. */
  readonly next: string | null;
  readonly moved: number;
  /** Those that could not be read as they were: they stay where they are. */
  readonly broken: readonly string[];
}
export interface KeptIn { readonly place: string; readonly files: number; readonly bytes: number }

/** Some of the files of the Org. The same content is kept once, whatever the boards that need it. */
export class FileKeeper implements FileStore {
  readonly #services: KeeperServices;
  readonly #here: DatabasePlace;
  readonly #places: Places;
  /** How many files each person is sending. */
  readonly #sending = new Map<string, number>();

  constructor(services: KeeperServices) {
    this.#services = services;
    this.#here = new DatabasePlace(services.db);
    this.#places = services.places ?? ONLY_HERE;
    migrate(services.db, FILES_SCHEMA);
  }

  #find(sha: string): FileRow | null { return this.#services.db.all<FileRow>('SELECT sha, content, place, size FROM files WHERE sha = ?', sha)[0] ?? null; }

  #place(name: string): Place {
    const place = name === HERE ? this.#here : this.#places.outside.get(name);
    if (!place) throw new Refused('unavailable');
    return place;
  }

  /** From the database at once; from outside, as soon as possible. It can be a part of a transaction. */
  #drop({ content, place, size }: Omit<FileRow, 'sha'>, at: number | null = null): void {
    const { db, now, wakeAt } = this.#services;
    db.all('DELETE FROM arriving WHERE content = ?', content);
    if (place === HERE && at === null) return this.#here.drop(content);
    db.all('INSERT OR IGNORE INTO leaving (content, place, size, at) VALUES (?, ?, ?, ?)', content, place, size, at ?? now());
    wakeAt(Math.max(at ?? 0, now() + 1));
  }

  async put(sha: string, user: string, length: number, stream: Bytes): Promise<void> {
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

  /** Writes a content while it arrives, never all in memory. `done` is told where it is, in the transaction that ends it. */
  async #write(sha: string, length: number, stream: Bytes, prepare: () => Promise<void>, done: (file: FileRow) => void): Promise<void> {
    const { db, now, wakeAt } = this.#services;
    const file: FileRow = { sha, content: newId(), place: this.#places.current, size: length };
    let quiet = 0;
    const { content, problem } = checked(stream, sha, length, (bytes) => {
      quiet += bytes;
      if (quiet < ALIVE) return;
      quiet = 0;
      db.all('UPDATE arriving SET at = ? WHERE content = ?', now(), file.content);
    });
    db.all('INSERT INTO arriving (content, place, size, at) VALUES (?, ?, ?, ?)', file.content, file.place, length, now());
    wakeAt(now() + HOUR);
    try {
      await prepare();
      await this.#place(file.place).put(file.content, sha, length, content);
      // Not every storage checks what it receives.
      const wrong = problem();
      if (wrong) throw wrong;
      db.transaction(() => {
        // It took so long that what had arrived may have been deleted: who sends it again later would find it broken.
        if (!db.all('DELETE FROM arriving WHERE content = ? RETURNING content', file.content).length) throw new Refused('unavailable');
        done(file);
      });
    } catch (error) {
      this.#drop(file);
      throw problem() ?? error;
    }
  }

  async #receive(sha: string, user: string, length: number, stream: Bytes): Promise<void> {
    const { db, now, wakeAt } = this.#services;
    // Its place is taken before it arrives: otherwise many at the same moment would all fit.
    const takePlace = async (): Promise<void> => { if (!await this.#tellSpace()) throw new Refused('files-full'); };
    try {
      await this.#write(sha, length, stream, takePlace, (file) => {
        if (this.#find(sha)) {
          this.#drop(file);
          // Who sends it again has all the time to use it.
          db.all('UPDATE files SET unused = ? WHERE sha = ? AND unused IS NOT NULL', now(), sha);
        } else db.all('INSERT INTO files (sha, content, place, size, unused) VALUES (?, ?, ?, ?, ?)', sha, file.content, file.place, length, now());
        db.all('INSERT OR REPLACE INTO senders (sha, user, at) VALUES (?, ?, ?)', sha, user, now());
      });
    } finally {
      await this.#tellSpace();
    }
    wakeAt(now() + LASTS.unusedFile);
  }

  async get(sha: string, board: string): Promise<StoredFile | null> {
    const file = this.#services.db.all('SELECT 1 FROM uses WHERE sha = ? AND board = ?', sha, board).length ? this.#find(sha) : null;
    if (!file) return null;
    const content = await this.#place(file.place).get(file.content, file.size);
    if (!content) throw new Refused('unavailable');
    return { size: file.size, content };
  }

  /** From now on the board needs it: only if it has it already, or if this person has just sent it. */
  use(sha: string, board: string, user: string): { readonly size: number } | null {
    const { db, now } = this.#services;
    const allowed = db.all('SELECT 1 FROM uses WHERE sha = ? AND board = ?', sha, board).length
      || db.all('SELECT 1 FROM senders WHERE sha = ? AND user = ? AND at > ?', sha, user, now() - LASTS.unusedFile).length;
    const [found] = allowed ? this.claim([sha], board) : [];
    return found ? { size: found[1] } : null;
  }

  /** The board needs them, whoever sent them. Gives back the size of those that are here. */
  claim(shas: readonly string[], board: string): readonly (readonly [sha: string, size: number])[] {
    const { db } = this.#services;
    return db.transaction(() => shas.flatMap((sha) => {
      const file = this.#find(sha);
      if (!file) return [];
      db.all('INSERT OR IGNORE INTO uses (sha, board) VALUES (?, ?)', sha, board);
      db.all('UPDATE files SET unused = NULL WHERE sha = ? AND unused IS NOT NULL', sha);
      return [[sha, file.size] as const];
    }));
  }

  /** From a backup (F2-209). */
  async restore(sha: string, board: string, length: number, content: Bytes): Promise<void> {
    await this.put(sha, 'backup', length, content);
    this.claim([sha], board);
  }

  /** All that is kept. */
  list(): readonly string[] { return this.#services.db.all<{ sha: string }>('SELECT sha FROM files').map(({ sha }) => sha); }
  keptIn(): readonly KeptIn[] { return this.#services.db.all<KeptIn>('SELECT place, count(*) AS files, sum(size) AS bytes FROM files GROUP BY place'); }

  release(shas: readonly string[], board: string): void {
    const { db, now, wakeAt } = this.#services;
    db.transaction(() => shas.forEach((sha) => {
      db.all('DELETE FROM uses WHERE sha = ? AND board = ?', sha, board);
      db.all('UPDATE files SET unused = ? WHERE sha = ? AND unused IS NULL AND NOT EXISTS (SELECT 1 FROM uses WHERE sha = ?)', now(), sha, sha);
    }));
    wakeAt(now() + LASTS.unusedFile);
  }

  /**
   * Moves some of the files that are not where new ones go, from `after` on (F2-273). The old content is forgotten only
   * once the new one has been read back, and deleted a little later: somebody may be reading it.
   */
  async move(after: string, count: number): Promise<Moved> {
    const { db, now } = this.#services;
    const files = db.all<FileRow>('SELECT sha, content, place, size FROM files WHERE place <> ? AND sha > ? ORDER BY sha LIMIT ?', this.#places.current, after, count);
    const broken: string[] = [];
    for (const file of files) if (!await this.#moveOne(file, now() + LASTS.leavingFile)) broken.push(file.sha);
    await this.#tellSpace();
    return { next: files.length < count ? null : files.at(-1)!.sha, moved: files.length - broken.length, broken };
  }

  async #moveOne(old: FileRow, until: number): Promise<boolean> {
    const { db } = this.#services;
    try {
      const source = await this.#place(old.place).get(old.content, old.size);
      if (!source) return false;
      let written: FileRow | null = null;
      await this.#write(old.sha, old.size, source, async () => {}, (file) => {
        written = file;
        // Until it has been read back, it is as if it were still arriving.
        db.all('INSERT INTO arriving (content, place, size, at) VALUES (?, ?, ?, ?)', file.content, file.place, file.size, this.#services.now());
      });
      await this.#replace(old, written!, until);
      return true;
    } catch (error) {
      // One that is damaged must not stop the others; but if it is the new place that does not work, all stops.
      if (!await this.#isReadable(old)) return false;
      throw error;
    }
  }

  async #isReadable({ sha, content, place, size }: FileRow): Promise<boolean> {
    try {
      const found = await this.#place(place).get(content, size);
      return found !== null && await isWhole(found, sha, size);
    } catch {
      return false;
    }
  }

  async #replace(old: FileRow, file: FileRow, until: number): Promise<void> {
    const { db } = this.#services;
    const again = await this.#place(file.place).get(file.content, file.size);
    if (!again || !await isWhole(again, file.sha, file.size)) {
      this.#drop(file);
      throw new Refused('unavailable');
    }
    db.transaction(() => {
      const isArriving = db.all('DELETE FROM arriving WHERE content = ? RETURNING content', file.content).length;
      // Meanwhile it may have been deleted, or moved by somebody else.
      const isSame = db.all('SELECT 1 FROM files WHERE sha = ? AND content = ?', old.sha, old.content).length;
      if (!isArriving || !isSame) return this.#drop(file);
      db.all('UPDATE files SET content = ?, place = ? WHERE sha = ?', file.content, file.place, old.sha);
      this.#drop(old, until);
    });
  }

  /** Whether new files can really be kept where they should. */
  async tryPlace(): Promise<void> {
    if (!await tryPlace(this.#place(this.#places.current))) throw new Refused('unavailable');
  }

  /** Deletes what no board has needed for a day (F2-279), what stopped halfway, and what has moved. */
  async wake(): Promise<void> {
    const { db, now, wakeAt } = this.#services;
    db.transaction(() => {
      const old = db.all<FileRow>('SELECT sha, content, place, size FROM files WHERE unused <= ? AND NOT EXISTS (SELECT 1 FROM uses WHERE uses.sha = files.sha)', now() - LASTS.unusedFile);
      for (const file of old) {
        this.#drop(file);
        db.all('DELETE FROM files WHERE sha = ?', file.sha);
      }
      for (const file of db.all<FileRow>('SELECT content, place, size FROM arriving WHERE at <= ?', now() - HOUR)) this.#drop(file);
      db.all('DELETE FROM senders WHERE at <= ?', now() - LASTS.unusedFile);
    });
    await this.#deleteLeaving();
    const [next] = db.all<{ at: number | null }>(`SELECT min(at) AS at FROM (
      SELECT min(unused) + ? AS at FROM files UNION ALL SELECT min(at) + ? FROM arriving UNION ALL SELECT min(at) FROM leaving)`, LASTS.unusedFile, HOUR);
    if (next?.at) wakeAt(Math.max(next.at, now() + 1));
    await this.#tellSpace();
  }

  async #deleteLeaving(): Promise<void> {
    const { db, now } = this.#services;
    for (const { content, place } of db.all<FileRow>('SELECT content, place FROM leaving WHERE at <= ? ORDER BY at LIMIT ?', now(), DELETED)) {
      try {
        await this.#place(place).delete(content);
        db.all('DELETE FROM leaving WHERE content = ?', content);
      } catch {
        db.all('UPDATE leaving SET at = ? WHERE content = ?', now() + HOUR, content);
      }
    }
  }

  /** If the Org does not answer, it will be told later. */
  async #tellSpace(): Promise<boolean> {
    const { db, now, wakeAt, tellSpace } = this.#services;
    const sum = (tables: readonly string[], where = 'TRUE'): number =>
      db.all<{ bytes: number | null }>(`SELECT sum(size) AS bytes FROM (${tables.map((table) => `SELECT size, place FROM ${table}`).join(' UNION ALL ')}) WHERE ${where}`)[0]!.bytes ?? 0;
    try {
      return await tellSpace({ files: sum(['files', 'arriving']), here: sum(['files', 'arriving', 'leaving'], `place = '${HERE}'`) });
    } catch {
      wakeAt(now() + RETRY);
      return true;
    }
  }
}
