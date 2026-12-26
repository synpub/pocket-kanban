import { KanbanError } from '../errors';
import { LIMITS } from '../model/limits';
import { filesOf } from '../model/select';
import { contentsOf } from '../sync/copies';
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

/** How long the content of a file is kept after it was removed, so that it can come back. */
export const KEPT_FOR = 30 * 24 * 60 * 60_000;

/** The log knows when a content was last added or removed, by any board. */
async function isRecent(tx: FullTx, sha: string, now: number): Promise<boolean> {
  const entries = await tx.objectStore('ops').index('sha').getAll(sha);
  return entries.some(({ at }) => now - at < KEPT_FOR);
}

export async function sweepBlobs(tx: FullTx, now = Date.now()): Promise<void> {
  const blobs = tx.objectStore('blobs');
  const [saved, shas, outbox, lost] = await Promise.all([tx.objectStore('states').getAll(), blobs.getAllKeys(), tx.objectStore('outbox').getAll(), tx.objectStore('lost').getAll()]);
  // On a shared board a file is only here until its server has it, or the person has saved it elsewhere (F2-278).
  const waiting = [...outbox, ...lost].flatMap(({ batch }) => contentsOf(batch));
  const used = new Set([...saved.flatMap(({ state }) => [...filesOf(state)]), ...waiting]);
  await Promise.all(shas.filter((sha) => !used.has(sha)).map(async (sha) => { if (!await isRecent(tx, sha, now)) await blobs.delete(sha); }));
}

/** Deletes the content of the files that no card has had for a while. */
export const collectBlobs = (now = Date.now()): Promise<void> => write(ALL_STORES, (tx) => sweepBlobs(tx, now));

/** Asks Chrome not to delete the boards when the disk is nearly full. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
