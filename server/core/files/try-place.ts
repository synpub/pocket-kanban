import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../../../src/model/ids';
import type { Bytes } from '../streams';
import { isWhole } from './check';
import type { Place } from './place';

/** Writes something, reads it and deletes it. False if what is read is not what was written. */
export async function tryPlace(place: Place): Promise<boolean> {
  const content = randomBytes(1_000);
  const [name, sha] = [`try-${newId()}`, createHash('sha256').update(content).digest('hex')];
  try {
    await place.put(name, sha, content.length, new Response(content).body as Bytes);
    const again = await place.get(name, content.length);
    return again !== null && await isWhole(again, sha, content.length);
  } finally {
    await place.delete(name);
  }
}
