import { filesOf } from '../../../src/model/select';
import { emptyState } from '../../../src/model/state';
import { REST } from '../../../src/sync/pieces';
import { lastSeq, logPage, rowsSince } from '../board/log-store';
import { META, readMeta, writeMeta } from '../board/meta';
import { oldLast, putOldRows } from '../board/old-log';
import { BOARD_SCHEMA } from '../board/schema';
import { readPieces, saveState } from '../board/state-store';
import type { Db } from '../ports';
import { Refused } from '../refused';
import { migrate } from '../schema';
import { newSecret } from '../secrets';
import { linesOf, streamOf, textOf, type Bytes } from '../streams';
import { BoardReader, readRows, writeRows, type BoardBackup, type BoardHead } from './format';

/** The SHA-256 of nothing. */
const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
/** In bytes: a page of the log, and a whole board without its log. A character may take three. */
export const PAGE = 30_000_000;
const BOARD = 60_000_000;

export interface LogPage {
  /** Of the last change, now. */
  readonly seq: number;
  /** One for each line, in order. None at the end. */
  readonly rows: Bytes;
}

function mustBeHere(db: Db): string {
  const board = readMeta(db, META.board);
  if (board === null) throw new Refused('not-found');
  return board;
}

/** The log is long: it is read a page at a time, while people go on working. */
export function backUpLog(db: Db, after: number): LogPage {
  mustBeHere(db);
  return { seq: lastSeq(db), rows: streamOf([writeRows(logPage(db, after))].filter(Boolean)) };
}

function headOf(db: Db, board: string): BoardHead {
  const steps = db.all<{ user: string; undo: string; redo: string }>('SELECT user, undo, redo FROM steps')
    .map(({ user, undo, redo }) => [user, { undo: JSON.parse(undo) as number[], redo: JSON.parse(redo) as number[] }] as const);
  // Those with no size were asked for and never found, except the one that really has nothing in it.
  const files = db.all<BoardHead['files'][number]>('SELECT sha, size, until FROM files WHERE size > 0 OR sha = ?', EMPTY);
  return { board, seq: lastSeq(db), steps: Object.fromEntries(steps), files: [...files] };
}

/**
 * All the rest of the board, in one instant. `since` is where the log was when it began to be read: with what has
 * changed in it after that, the log and the state belong together.
 */
export function backUpBoard(db: Db, since: number): Bytes {
  const board = mustBeHere(db);
  const blocks = new Map<number, string>();
  for (const { block, text } of readPieces(db)) blocks.set(block, (blocks.get(block) ?? '') + text);
  const lines = [
    JSON.stringify(headOf(db, board)),
    // The text of a block is already what is needed.
    ...[...blocks].map(([block, text]) => (block === REST ? `{"rest":${text}}` : `{"cards":${text}}`)),
    ...rowsSince(db, since).map((row) => JSON.stringify({ row })),
  ];
  return streamOf(lines.map((line) => `${line}\n`));
}

export interface RestoreProgress {
  /** Up to where the log is. */
  readonly last: number;
  readonly done: boolean;
}

/** Only on a board that was never here, or that was already arriving from the same place. */
export function begin(db: Db, backup: string): void {
  const restored = readMeta(db, META.restored);
  if (restored === backup) return;
  if (restored !== null || readMeta(db, META.board) !== null) throw new Refused('not-allowed');
  migrate(db, BOARD_SCHEMA);
  writeMeta(db, META.restored, backup);
}

export function restoreProgress(db: Db, backup: string): RestoreProgress {
  if (readMeta(db, META.restored) !== backup) return { last: 0, done: false };
  return { last: oldLast(db), done: readMeta(db, META.board) !== null };
}

/** The next batches of the log, one for each line. */
export async function restoreLog(db: Db, backup: string, content: Bytes): Promise<RestoreProgress> {
  const rows = readRows(await textOf(content, PAGE));
  if (!rows) throw new Refused('invalid');
  begin(db, backup);
  const { last, done } = restoreProgress(db, backup);
  if (done || rows[0]!.first !== last + 1) throw new Refused('invalid');
  db.transaction(() => putOldRows(db, rows));
  return restoreProgress(db, backup);
}

/** Null if something is not as it should be. */
export async function readBoard(content: Bytes): Promise<BoardBackup | null> {
  const reader = new BoardReader();
  for await (const line of linesOf(content, BOARD)) reader.add(line);
  return reader.end();
}

/** From now on the board needs these contents. Gives back the size of those that are here. */
export type Claim = (shas: readonly string[], board: string) => Promise<ReadonlyMap<string, number>>;

/** The board is here from now on. To be used in a transaction. */
export function saveBoard(db: Db, { head, state }: BoardBackup, files: ReadonlyMap<string, number>): void {
  saveState(db, emptyState(head.board), state);
  for (const [user, { undo, redo }] of Object.entries(head.steps)) db.all('INSERT INTO steps (user, undo, redo) VALUES (?, ?, ?)', user, JSON.stringify(undo), JSON.stringify(redo));
  // Those of files already removed may not be in the backup: then they can no longer come back.
  for (const { sha, until } of head.files) if (files.has(sha)) db.all('INSERT OR REPLACE INTO files (sha, size, until) VALUES (?, ?, ?)', sha, files.get(sha)!, until);
  writeMeta(db, META.version, '0');
  writeMeta(db, META.people, '[]');
  // The name that the Org has may be a little older, or newer.
  writeMeta(db, META.uncopied, '1');
  // Whoever has seen something that is not in the backup must notice (F2-208).
  writeMeta(db, META.generation, newSecret());
  writeMeta(db, META.board, head.board);
}

/** The end: all the rest, once the log and the files are here. Until the Org says who can see it, nobody can (F2-209). */
export async function restoreBoard(db: Db, backup: string, id: string, content: Bytes, claim: Claim): Promise<void> {
  const board = await readBoard(content);
  // In a file, the rows that were changed while the log was being read are already in their place.
  if (!board || board.rows.length || board.head.board !== id) throw new Refused('invalid');
  begin(db, backup);
  if (restoreProgress(db, backup).done) return;
  const files = await claim(board.head.files.map(({ sha }) => sha), id);
  const lost = new Set(board.head.lost);
  if ([...filesOf(board.state)].some((sha) => !files.has(sha) && !lost.has(sha))) throw new Refused('wrong-content');
  db.transaction(() => {
    const { last, done } = restoreProgress(db, backup);
    // Two at the same moment.
    if (done) return;
    if (board.head.seq !== last) throw new Refused('invalid');
    saveBoard(db, board, files);
  });
}
