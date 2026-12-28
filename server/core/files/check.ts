import { createHash } from 'node:crypto';
import { Refused } from '../refused';
import type { Bytes } from '../streams';

export interface Checked {
  readonly content: Bytes;
  /** Why it is not what it should be, once that is known: whoever was reading it may say something else. */
  readonly problem: () => Refused | null;
}

/** The same content, which fails at the end if it is not the one that its name says, and never goes beyond its length. */
export function checked(source: Bytes, sha: string, length: number, onArrival: (bytes: number) => void = () => {}): Checked {
  const [reader, hash] = [source.getReader(), createHash('sha256')];
  let size = 0;
  let problem: Refused | null = null;
  const content = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const fail = async (code: 'too-large' | 'wrong-content'): Promise<void> => {
        problem = new Refused(code);
        controller.error(problem);
        await reader.cancel().catch(() => undefined);
      };
      const { done, value } = await reader.read();
      if (done) {
        if (size !== length || hash.digest('hex') !== sha) return fail('wrong-content');
        return controller.close();
      }
      size += value.length;
      if (size > length) return fail('too-large');
      hash.update(value);
      onArrival(value.length);
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  }, { highWaterMark: 0 });
  return { content, problem: () => problem };
}

export async function isWhole(content: Bytes, sha: string, length: number): Promise<boolean> {
  const reader = checked(content, sha, length).content.getReader();
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read());
    return true;
  } catch {
    return false;
  }
}
