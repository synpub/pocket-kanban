import { unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { KanbanError } from '../errors';

/** Of extracted content: a small file may claim to hold much more. */
export const MAX_CONTENT = 500 * 1024 * 1024;
/** A ZIP file counts no further than 65,535. */
export const MAX_ENTRIES = 60_000;
/** Extracted together, so that a large file is never in memory twice. */
const GROUP = 64 * 1024 * 1024;

export interface ZipEntry {
  readonly name: string;
  readonly content: Blob;
  /** Worth making smaller. Images already are. */
  readonly squeeze?: boolean;
}

/**
 * Reads one entry at a time. What is not made smaller is not copied either: the file refers to it
 * where it already is, on the disk, because Chrome keeps only about 500 MB of new content in memory.
 */
export async function makeZip(entries: readonly ZipEntry[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  let current: { readonly bytes: Uint8Array; readonly content: Blob } | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    parts.push(chunk === current?.bytes ? current.content : chunk as Uint8Array<ArrayBuffer>);
  });
  for (const { name, content, squeeze = false } of entries) {
    const bytes = new Uint8Array(await content.arrayBuffer());
    current = { bytes, content };
    const file = squeeze ? new ZipDeflate(name) : new ZipPassThrough(name);
    zip.add(file);
    file.push(bytes, true);
  }
  zip.end();
  return new Blob(parts, { type: 'application/zip' });
}

const isUnsafe = (name: string): boolean => /^\/|^[a-z]:|\\|(?:^|\/)\.\.(?:\/|$)|\0/i.test(name);

/** Runs what the library does with a file that may be anything. */
function read<T>(work: () => T): T {
  try {
    return work();
  } catch (cause) {
    throw cause instanceof KanbanError ? cause : new KanbanError('damaged-file', { cause });
  }
}

/** A ZIP file that may come from anywhere. Nothing is extracted until it is asked for. */
export class ZipReader {
  readonly #data: Uint8Array;
  readonly #sizes: ReadonlyMap<string, number>;

  private constructor(data: Uint8Array, sizes: ReadonlyMap<string, number>) {
    this.#data = data;
    this.#sizes = sizes;
  }

  static async open(file: Blob): Promise<ZipReader> {
    // With what a ZIP file adds to its content.
    if (file.size > MAX_CONTENT * 1.1) throw new KanbanError('too-large-for-a-file');
    let data: Uint8Array;
    try {
      data = new Uint8Array(await file.arrayBuffer());
    } catch (cause) {
      throw new KanbanError('missing-file', { cause });
    }
    if (data[0] !== 0x50 || data[1] !== 0x4b) throw new KanbanError('not-a-board');
    const sizes = new Map<string, number>();
    let total = 0;
    read(() => unzipSync(data, { filter: ({ name, size, originalSize }) => {
      if (isUnsafe(name) || sizes.has(name) || sizes.size >= MAX_ENTRIES) throw new KanbanError('damaged-file');
      // What is not compressed is extracted as it is, whatever it claims.
      const extracted = Math.max(size, originalSize);
      total += extracted;
      if (total > MAX_CONTENT) throw new KanbanError('too-large-for-a-file');
      sizes.set(name, extracted);
      return false;
    } }));
    return new ZipReader(data, sizes);
  }

  has(name: string): boolean {
    return this.#sizes.has(name);
  }

  /** A few at a time, those that are there. */
  *extract(names: readonly string[]): Generator<readonly [string, Uint8Array<ArrayBuffer>]> {
    let group: string[] = [];
    let size = 0;
    for (const name of names) {
      if (!this.#sizes.has(name)) continue;
      if (group.length && size + this.#sizes.get(name)! > GROUP) {
        yield* this.#take(group);
        [group, size] = [[], 0];
      }
      group.push(name);
      size += this.#sizes.get(name)!;
    }
    if (group.length) yield* this.#take(group);
  }

  #take(names: readonly string[]): readonly (readonly [string, Uint8Array<ArrayBuffer>])[] {
    const wanted = new Set(names);
    return Object.entries(read(() => unzipSync(this.#data, { filter: ({ name }) => wanted.has(name) }))) as [string, Uint8Array<ArrayBuffer>][];
  }
}
