import { filesOf } from '../model/select';
import { db } from './db';

/** How much space the attachments of a board take. The same file in more boards is saved once, but counts in each. */
export interface BoardSpace {
  readonly id: string;
  readonly name: string;
  /** Of the files on its cards, in bytes. */
  readonly used: number;
  /** Of those removed, which can still come back. */
  readonly removed: number;
}

/** From the last board opened. */
export async function boardSpaces(): Promise<readonly BoardSpace[]> {
  const tx = (await db()).transaction(['boards', 'states', 'ops', 'blobs']);
  const [boards, states, entries, shas] = await Promise.all([
    tx.objectStore('boards').getAll(), tx.objectStore('states').getAll(), tx.objectStore('ops').index('sha').getAll(), tx.objectStore('blobs').getAllKeys(),
  ]);
  const sizes = new Map(await Promise.all(shas.map(async (sha) => [sha, (await tx.objectStore('blobs').get(sha))?.size ?? 0] as const)));
  const total = (files: Iterable<string>): number => [...files].reduce((sum, sha) => sum + (sizes.get(sha) ?? 0), 0);
  return boards.toSorted((a, b) => b.openedAt - a.openedAt).map(({ id, name }) => {
    const saved = states.find((other) => other.id === id);
    const used = saved ? filesOf(saved.state) : new Set<string>();
    const removed = new Set(entries.flatMap(({ board, sha }) => (board === id && sha && !used.has(sha) ? [sha] : [])));
    return { id, name, used: total(used), removed: total(removed) };
  });
}
