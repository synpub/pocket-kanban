import { KanbanError } from '../errors';
import { LIMITS } from '../model/limits';
import { ALL_STORES, db, write, type FullTx } from './db';

export interface PreparedFile {
  readonly sha: string;
  readonly size: number;
  readonly blob: Blob;
}

export async function prepareFile(blob: Blob): Promise<PreparedFile> {
  if (blob.size > LIMITS.fileSize) throw new KanbanError('file-too-large');
  let content: ArrayBuffer;
  try {
    content = await blob.arrayBuffer();
  } catch (cause) {
    // For example, the file was moved or deleted after being chosen.
    throw new KanbanError('missing-file', { cause });
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', content));
  const sha = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  // A copy: the original on disk may change, and would no longer match its hash.
  return { sha, size: content.byteLength, blob: new Blob([content], { type: blob.type }) };
}

export async function readBlob(sha: string): Promise<Blob | null> {
  return (await (await db()).get('blobs', sha)) ?? null;
}

export async function sweepBlobs(tx: FullTx): Promise<void> {
  const blobs = tx.objectStore('blobs');
  const [saved, shas] = await Promise.all([tx.objectStore('states').getAll(), blobs.getAllKeys()]);
  const used = new Set(saved.flatMap(({ state }) => Object.values(state.cards).flatMap((card) => card.files.map((file) => file.sha))));
  await Promise.all(shas.filter((sha) => !used.has(sha)).map((sha) => blobs.delete(sha)));
}

/** Deletes the content of files that no card has any more. */
export const collectBlobs = (): Promise<void> => write(ALL_STORES, sweepBlobs);

/** Asks Chrome not to delete the boards when the disk is nearly full. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
