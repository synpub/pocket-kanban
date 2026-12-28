import { KanbanError } from '../errors';
import type { LoggedOp } from '../history/entry';
import { filesOf } from '../model/select';
import { ALL_STORES, db, type SavedState } from './db';

export interface WholeBoard {
  readonly createdAt: number;
  readonly saved: SavedState;
  readonly log: readonly LoggedOp[];
  /** Those on the cards come first. Then those that can still come back. */
  readonly files: readonly (readonly [sha: string, content: Blob])[];
  /** The files on the cards, whether their content is here or not. */
  readonly used: ReadonlySet<string>;
}

/** Everything at the same moment, whatever the other tabs are doing. */
export async function readWholeBoard(id: string): Promise<WholeBoard> {
  const tx = (await db()).transaction(ALL_STORES);
  const [info, saved, log] = await Promise.all([
    tx.objectStore('boards').get(id), tx.objectStore('states').get(id), tx.objectStore('ops').getAll(IDBKeyRange.bound([id, 0], [id, Infinity])),
  ]);
  if (!info || !saved) throw new KanbanError('not-found');
  const used = filesOf(saved.state);
  const shas = [...new Set([...used, ...log.flatMap(({ sha }) => sha ?? [])])];
  const contents = await Promise.all(shas.map(async (sha) => [sha, await tx.objectStore('blobs').get(sha)] as const));
  return { createdAt: info.createdAt, saved, log, files: contents.flatMap(([sha, blob]) => (blob ? [[sha, blob] as const] : [])), used };
}
