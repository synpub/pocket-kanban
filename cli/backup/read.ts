import { createHash } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';
import * as v from 'valibot';
import { OrgSchema, type OrgBackup } from '../../server/core/backup/format';
import { Problem } from '../problem';
import { attachmentFile, boardFile, changesFile, FIRST, FirstSchema, FORMAT, headOf, INDEX, IndexSchema, logFile, ORG, rowsOf, type First, type NeededFile, type Row } from './format';
import { readAt, readTar, type Entry } from './tar';

const PIECE = 4 * 1024 ** 2;
const damaged = (): Problem => new Problem('The file is not a backup of Pocket Kanban, or it is damaged.');

export class Backup {
  private constructor(private readonly file: FileHandle, private readonly entries: ReadonlyMap<string, Entry>, readonly first: First, readonly orgText: string, readonly org: OrgBackup) {}

  /** Reads it all, to be sure that everything is there before touching a server. */
  static async open(path: string): Promise<Backup> {
    const file = await open(path, 'r').catch(() => { throw new Problem(`The file ${path} cannot be read.`); });
    try {
      return await Backup.#check(file);
    } catch (error) {
      await file.close();
      throw error instanceof Problem ? error : damaged();
    }
  }

  static async #check(file: FileHandle): Promise<Backup> {
    const entries = new Map<string, Entry>();
    for await (const entry of readTar(file)) entries.set(entry.name, entry);
    const text = async (name: string): Promise<string> => { const { at, size } = entries.get(name)!; return (await readAt(file, at, size)).toString('utf8'); };
    const first = v.parse(FirstSchema, JSON.parse(await text(FIRST)));
    if (first.format > FORMAT) throw new Problem('This backup was made by a newer version.', 'Update the CLI with "pocket-kanban update", and try again.');
    const index = v.parse(IndexSchema, JSON.parse(await text(INDEX)));
    if (index.entries.length !== entries.size - 1) throw damaged();
    for (const { name, size, sha256 } of index.entries) {
      const entry = entries.get(name);
      if (entry?.size !== size || await Backup.#hash(file, entry) !== sha256) throw damaged();
    }
    const orgText = await text(ORG);
    const backup = new Backup(file, entries, first, orgText, v.parse(OrgSchema, JSON.parse(orgText)));
    for (const { id } of backup.org.boards) if (!entries.has(boardFile(id)) || !entries.has(changesFile(id))) throw damaged();
    return backup;
  }

  static async #hash(file: FileHandle, { at, size }: Entry): Promise<string> {
    const hash = createHash('sha256');
    for (let from = 0; from < size; from += PIECE) hash.update(await readAt(file, at + from, Math.min(PIECE, size - from)));
    return hash.digest('hex');
  }

  async #bytes(name: string): Promise<Buffer<ArrayBuffer>> { const { at, size } = this.entries.get(name)!; return readAt(this.file, at, size); }

  async board(id: string): Promise<{ readonly text: string; readonly files: readonly NeededFile[] }> {
    const text = (await this.#bytes(boardFile(id))).toString('utf8');
    // Those that were removed from their card, and could not be saved, are not there.
    return { text, files: headOf(text).files.filter(({ sha }) => this.entries.has(attachmentFile(sha))) };
  }

  attachment(sha: string): Promise<Buffer<ArrayBuffer>> { return this.#bytes(attachmentFile(sha)); }

  /** The log after `last`, a page at a time, with what has changed later in its place. */
  async* log(id: string, last: number): AsyncGenerator<string> {
    const later = new Map(rowsOf((await this.#bytes(changesFile(id))).toString('utf8')).map((row) => [row.last, row]));
    const write = (rows: readonly Row[]): string => rows.filter((row) => row.first > last).map(({ line }) => `${line}\n`).join('');
    for (let n = 1; this.entries.has(logFile(id, n)); n += 1) {
      const rows = rowsOf((await this.#bytes(logFile(id, n))).toString('utf8')).map((row) => {
        const now = later.get(row.last) ?? row;
        later.delete(row.last);
        return now;
      });
      const page = write(rows);
      if (page) yield page;
    }
    const page = write([...later.values()].sort((a, b) => a.first - b.first));
    if (page) yield page;
  }

  /** In bytes, and how many. */
  get attachments(): { readonly count: number; readonly bytes: number } {
    const all = [...this.entries.values()].filter(({ name }) => name.startsWith(attachmentFile('')));
    return { count: all.length, bytes: all.reduce((sum, { size }) => sum + size, 0) };
  }
  get size(): number { return [...this.entries.values()].reduce((sum, { size }) => sum + size, 0); }
  get pages(): number { return this.entries.size - this.attachments.count; }

  close(): Promise<void> { return this.file.close(); }
}
