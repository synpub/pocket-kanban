import { Refused } from './refused';

export type Bytes = ReadableStream<Uint8Array>;

/** Each text is encoded only when it is asked for: together they may be long. */
export function streamOf(texts: Iterable<string>): Bytes {
  const [all, encoder] = [texts[Symbol.iterator](), new TextEncoder()];
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const { done, value } = all.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
  });
}

/** A piece at a time, however they were cut on the way. Refused if there is more than `limit` bytes. */
export async function* textsOf(content: Bytes, limit: number): AsyncGenerator<string> {
  const [reader, decoder] = [content.getReader(), new TextDecoder()];
  let size = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    size += read.value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Refused('too-large');
    }
    yield decoder.decode(read.value, { stream: true });
  }
  yield decoder.decode();
}

export async function textOf(content: Bytes, limit: number): Promise<string> {
  const texts: string[] = [];
  for await (const text of textsOf(content, limit)) texts.push(text);
  return texts.join('');
}

export async function* linesOf(content: Bytes, limit: number): AsyncGenerator<string> {
  let left: string[] = [];
  for await (const text of textsOf(content, limit)) {
    const lines = text.split('\n');
    if (lines.length === 1) {
      left.push(text);
      continue;
    }
    yield left.join('') + lines[0]!;
    yield* lines.slice(1, -1);
    left = [lines.at(-1)!];
  }
  const last = left.join('');
  if (last) yield last;
}
