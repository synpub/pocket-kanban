import type { FileHandle } from 'node:fs/promises';

/** The usual format of `tar`, as POSIX describes it: whoever has a backup can open it without this program. */
const BLOCK = 512;
const NAME = 100;

export interface Entry {
  readonly name: string;
  readonly size: number;
  /** Where its content begins, in the file. */
  readonly at: number;
}

const octal = (value: number, length: number): string => `${value.toString(8).padStart(length - 1, '0')}\0`;
const padding = (size: number): number => (BLOCK - (size % BLOCK)) % BLOCK;
const sumOf = (header: Buffer): number => header.reduce((sum, byte, n) => sum + (n >= 148 && n < 156 ? 32 : byte), 0);

function headerOf(name: string, size: number, time: number): Buffer {
  if (Buffer.byteLength(name) > NAME || size >= 8 ** 11) throw new Error('It does not fit in the archive');
  const header = Buffer.alloc(BLOCK);
  header.write(name, 0, 'utf8');
  header.write(octal(0o600, 8), 100);
  header.write(octal(0, 8), 108);
  header.write(octal(0, 8), 116);
  header.write(octal(size, 12), 124);
  header.write(octal(Math.floor(time / 1_000), 12), 136);
  header.write('0', 156);
  header.write('ustar\x0000', 257, 'latin1');
  header.write(`${sumOf(header).toString(8).padStart(6, '0')}\0 `, 148);
  return header;
}

export class TarWriter {
  #at = 0;
  constructor(private readonly file: FileHandle, private readonly time: number) {}

  async #write(bytes: Uint8Array): Promise<void> {
    for (let from = 0; from < bytes.length;) from += (await this.file.write(bytes, from, bytes.length - from, this.#at + from)).bytesWritten;
    this.#at += bytes.length;
  }

  async add(name: string, content: Uint8Array): Promise<void> {
    await this.#write(headerOf(name, content.length, this.time));
    await this.#write(content);
    await this.#write(Buffer.alloc(padding(content.length)));
  }

  async end(): Promise<number> {
    await this.#write(Buffer.alloc(2 * BLOCK));
    return this.#at;
  }
}

export async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer<ArrayBuffer>> {
  const bytes = Buffer.alloc(length);
  for (let from = 0; from < length;) {
    const { bytesRead } = await file.read(bytes, from, length - from, at + from);
    if (!bytesRead) throw new Error('The archive ends too early');
    from += bytesRead;
  }
  return bytes;
}

/** The entries of an archive made as above. It fails if it is something else, or if a piece is missing. */
export async function* readTar(file: FileHandle): AsyncGenerator<Entry> {
  for (let at = 0; ;) {
    const header = await readAt(file, at, BLOCK);
    if (header.every((byte) => byte === 0)) return;
    const text = (from: number, to: number): string => header.toString('utf8', from, to).split('\0')[0]!.trim();
    const size = Number.parseInt(text(124, 136), 8);
    if (Number.parseInt(text(148, 156), 8) !== sumOf(header) || !(size >= 0) || text(156, 157) !== '0') throw new Error('It is not an archive');
    yield { name: text(0, NAME), size, at: at + BLOCK };
    at += BLOCK + size + padding(size);
  }
}
