import { dayOf } from '../board/dates';
import { safeFileName } from '../board/files';
import { KanbanError } from '../errors';
import type { BoardState } from '../model/types';
import { ALL_STORES, db } from '../storage/db';
import { BOARD_FILE, fileFor, writeBoardFile, type BoardFile } from './format';
import { makeZip, MAX_CONTENT, MAX_ENTRIES } from './zip';

export const filesOf = (state: BoardState): ReadonlySet<string> =>
  new Set(Object.values(state.cards).flatMap((card) => card.files.map((file) => file.sha)));

/** Everything at the same moment, whatever the other tabs are doing. The files on the cards come first. */
async function readAll(id: string): Promise<{ readonly board: BoardFile; readonly files: readonly (readonly [string, Blob])[]; readonly used: ReadonlySet<string> }> {
  const tx = (await db()).transaction(ALL_STORES);
  const [info, saved, log] = await Promise.all([
    tx.objectStore('boards').get(id), tx.objectStore('states').get(id), tx.objectStore('ops').getAll(IDBKeyRange.bound([id, 0], [id, Infinity])),
  ]);
  if (!info || !saved) throw new KanbanError('not-found');
  const used = filesOf(saved.state);
  const shas = [...new Set([...used, ...log.flatMap(({ sha }) => sha ?? [])])];
  const contents = await Promise.all(shas.map(async (sha) => [sha, await tx.objectStore('blobs').get(sha)] as const));
  const files = contents.flatMap(([sha, blob]) => (blob ? [[sha, blob] as const] : []));
  return { board: { createdAt: info.createdAt, saved, log }, files, used };
}

const fits = (contents: readonly Blob[]): boolean =>
  contents.length < MAX_ENTRIES && contents.reduce((total, { size }) => total + size, 0) <= MAX_CONTENT;

/** A name that every system accepts. */
const nameFor = (board: string, now: number): string => safeFileName(`${board.replace(/[\\/:*?"<>|\p{Cc}]+/gu, '-').replace(/^\.+/, '')} ${dayOf(new Date(now))}.zip`);

export interface Exported {
  readonly name: string;
  readonly file: Blob;
}

/** The whole board in a ZIP file, with its history and the files that can still come back. */
export async function exportBoard(id: string, now = Date.now()): Promise<Exported> {
  const { board, files, used } = await readAll(id);
  const text = new Blob([writeBoardFile(board, now)]);
  // If there is no room for all of them, what was removed from the cards is what can be left out.
  const kept = fits([text, ...files.map(([, blob]) => blob)]) ? files : files.filter(([sha]) => used.has(sha));
  if (!fits([text, ...kept.map(([, blob]) => blob)])) throw new KanbanError('too-large-for-a-file');
  const file = await makeZip([{ name: BOARD_FILE, content: text, squeeze: true }, ...kept.map(([sha, content]) => ({ name: fileFor(sha), content }))]);
  return { name: nameFor(board.saved.state.name, now), file };
}
