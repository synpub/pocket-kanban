import { KanbanError } from '../errors';
import { newBoardId } from '../model/ids';
import { filesOf } from '../model/select';
import type { BoardState } from '../model/types';
import { collectBlobs, prepareFile, type PreparedFile } from '../storage/blobs';
import { announce } from '../storage/channel';
import { ALL_STORES, write } from '../storage/db';
import { BOARD_FILE, fileFor, readBoardFile, type BoardFile } from './format';
import { ZipReader } from './zip';

const ATTEMPTS = 3;
const SAVED_TOGETHER = 32 * 1024 * 1024;

export interface Imported {
  readonly id: string;
  readonly name: string;
  /** How many files of the cards have no content: they had already lost it when the board was exported. */
  readonly missing: number;
}

function readText(zip: ZipReader): string {
  if (!zip.has(BOARD_FILE)) throw new KanbanError('not-a-board');
  const [[, bytes]] = [...zip.extract([BOARD_FILE])] as [readonly [string, Uint8Array]];
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (cause) {
    throw new KanbanError('damaged-file', { cause });
  }
}

const saveFiles = (files: readonly PreparedFile[]): Promise<unknown> =>
  write(['blobs'], (tx) => Promise.all(files.map(async ({ sha, blob }) => tx.objectStore('blobs').put(blob, sha))));

/**
 * Each content must be the one that its name says. They are saved a few at a time, before the board:
 * Chrome cannot hold them all in memory. Until a board has them, they are only something to sweep away.
 */
async function takeFiles(zip: ZipReader, shas: readonly string[]): Promise<ReadonlyMap<string, number>> {
  const sizes = new Map<string, number>();
  let group: PreparedFile[] = [];
  let bytes = 0;
  for (const [name, content] of zip.extract(shas.map(fileFor))) {
    const file = await prepareFile(new Blob([content])).catch((cause: unknown) => { throw new KanbanError('damaged-file', { cause }); });
    if (name !== fileFor(file.sha)) throw new KanbanError('damaged-file');
    sizes.set(file.sha, file.size);
    group.push(file);
    bytes += file.size;
    if (bytes < SAVED_TOGETHER && group.length < 500) continue;
    await saveFiles(group);
    [group, bytes] = [[], 0];
  }
  if (group.length) await saveFiles(group);
  return sizes;
}

function countMissing(state: BoardState, sizes: ReadonlyMap<string, number>): number {
  const refs = Object.values(state.cards).flatMap((card) => card.files);
  if (refs.some(({ sha, size }) => sizes.has(sha) && sizes.get(sha) !== size)) throw new KanbanError('damaged-file');
  return refs.filter(({ sha }) => !sizes.has(sha)).length;
}

/** False if some of its files are no longer there: another tab may have swept them away in the meantime. */
async function saveBoard({ createdAt, saved, log }: BoardFile, shas: Iterable<string>, now: number): Promise<boolean> {
  const { id, state: { name } } = saved;
  return write(ALL_STORES, async (tx) => {
    const [ops, blobs] = [tx.objectStore('ops'), tx.objectStore('blobs')];
    const found = await Promise.all([...shas].map((sha) => blobs.getKey(sha)));
    if (found.includes(undefined)) return false;
    await Promise.all([
      tx.objectStore('boards').put({ id, name, createdAt, openedAt: now }),
      tx.objectStore('states').put(saved),
      // A clock in the future would keep the files that were removed forever.
      ...log.map(async (entry) => ops.put({ ...entry, at: Math.min(entry.at, now) })),
    ]);
    return true;
  });
}

/** Always a new board. The file may come from anywhere: the board is saved only when everything in it has been checked. */
export async function importBoard(file: Blob, now = Date.now()): Promise<Imported> {
  const zip = await ZipReader.open(file);
  const id = newBoardId();
  const board = readBoardFile(readText(zip), id);
  const { state, seq } = board.saved;
  try {
    const shas = [...new Set([...filesOf(state), ...board.log.flatMap(({ sha }) => sha ?? [])])];
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const sizes = await takeFiles(zip, shas);
      const missing = countMissing(state, sizes);
      if (!await saveBoard(board, sizes.keys(), now)) continue;
      announce({ type: 'changed', board: id, seq });
      return { id, name: state.name, missing };
    }
    throw new KanbanError('storage');
  } catch (error) {
    // If this fails too, it is done the next time a board is opened.
    await collectBlobs().catch((cause: unknown) => console.warn('[Pocket Kanban]', cause));
    throw error;
  }
}
