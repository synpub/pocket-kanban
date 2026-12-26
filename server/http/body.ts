import { SERVER_LIMITS } from '../core/limits';
import { Refused } from '../core/refused';

/** Who sends it may lie about how long it is, or not say it: it is counted while it arrives. */
async function readText(request: Request): Promise<string> {
  const reader = request.body?.getReader() as ReadableStreamDefaultReader<Uint8Array> | undefined;
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > SERVER_LIMITS.body) {
      await reader.cancel();
      throw new Refused('too-large');
    }
    parts.push(part.value);
  }
  return Buffer.concat(parts).toString('utf8');
}

export async function readJson(request: Request): Promise<unknown> {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new Refused('not-json');
  const text = await readText(request);
  try {
    return JSON.parse(text);
  } catch {
    throw new Refused('invalid');
  }
}
