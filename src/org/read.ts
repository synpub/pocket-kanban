/**
 * What a server answers, unless it is longer than `most` bytes: then null. It is counted while it arrives, because
 * whoever sends it may never stop (F2-291).
 */
export async function readAtMost(response: Response, most: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > most) {
      await reader.cancel();
      return null;
    }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** Throws if it is not JSON, or if it is too long. */
export async function readJson(response: Response, most: number): Promise<unknown> {
  const bytes = await readAtMost(response, most);
  if (!bytes) throw new RangeError('too long');
  return JSON.parse(new TextDecoder().decode(bytes));
}
