import type { Db } from '../ports';
import type { Bytes } from '../streams';
import type { Place } from './place';

/** In bytes: a row holds 2 MB. */
const PART = 1_900_000;

/** In the database, in parts: never all in memory. */
export class DatabasePlace implements Place {
  readonly #db: Db;

  constructor(db: Db) { this.#db = db; }

  async put(name: string, _sha: string, _length: number, content: Bytes): Promise<void> {
    const part = new Uint8Array(PART);
    let [filled, n] = [0, 0];
    const flush = (): void => {
      if (filled) this.#db.all('INSERT INTO parts (content, n, data) VALUES (?, ?, ?)', name, n++, part.slice(0, filled));
      filled = 0;
    };
    const reader = content.getReader();
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      for (let from = 0; from < read.value.length;) {
        const step = Math.min(PART - filled, read.value.length - from);
        part.set(read.value.subarray(from, from + step), filled);
        filled += step;
        from += step;
        if (filled === PART) flush();
      }
    }
    flush();
  }

  get(name: string, length: number): Promise<Bytes> {
    const [db, parts] = [this.#db, Math.ceil(length / PART)];
    let n = 0;
    return Promise.resolve(new ReadableStream<Uint8Array>({
      pull(controller) {
        const part = n < parts ? db.all<{ data: ArrayBuffer | Uint8Array }>('SELECT data FROM parts WHERE content = ? AND n = ?', name, n)[0] : undefined;
        n += 1;
        if (part) controller.enqueue(new Uint8Array(part.data));
        // Deleted while it was being sent: half a file must not look like a whole one.
        else if (n <= parts) controller.error(new Error('gone'));
        else controller.close();
      },
    }));
  }

  /** At once, so that it can be a part of a transaction. */
  drop(name: string): void { this.#db.all('DELETE FROM parts WHERE content = ?', name); }
  delete(name: string): Promise<void> { return Promise.resolve(this.drop(name)); }
}
