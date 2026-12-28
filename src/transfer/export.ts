import { dayOf } from '../board/dates';
import { safeFileName } from '../board/files';
import { KanbanError } from '../errors';
import { readWholeBoard, type WholeBoard } from '../storage/whole-board';
import { BOARD_FILE, fileFor, writeBoardFile } from './format';
import { makeZip, MAX_CONTENT, MAX_ENTRIES } from './zip';

const fits = (contents: readonly Blob[]): boolean =>
  contents.length < MAX_ENTRIES && contents.reduce((total, { size }) => total + size, 0) <= MAX_CONTENT;

/** A name that every system accepts. */
const nameFor = (board: string, now: number): string => safeFileName(`${board.replace(/[\\/:*?"<>|\p{Cc}]+/gu, '-').replace(/^\.+/, '')} ${dayOf(new Date(now))}.zip`);

export interface Exported {
  readonly name: string;
  readonly file: Blob;
}

/** In a ZIP file. */
export async function zipBoard(board: WholeBoard, now: number): Promise<Exported> {
  const { files, used } = board;
  const text = new Blob([writeBoardFile(board, now)]);
  // If there is no room for all of them, what was removed from the cards is what can be left out.
  const kept = fits([text, ...files.map(([, blob]) => blob)]) ? files : files.filter(([sha]) => used.has(sha));
  if (!fits([text, ...kept.map(([, blob]) => blob)])) throw new KanbanError('too-large-for-a-file');
  const file = await makeZip([{ name: BOARD_FILE, content: text, squeeze: true }, ...kept.map(([sha, content]) => ({ name: fileFor(sha), content }))]);
  return { name: nameFor(board.saved.state.name, now), file };
}

/** The whole local board, with its history and the files that can still come back. */
export const exportBoard = async (id: string, now = Date.now()): Promise<Exported> => zipBoard(await readWholeBoard(id), now);
