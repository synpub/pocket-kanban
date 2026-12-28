import { newBoardId } from '../../src/model/ids';
import type { BoardCopy } from './board/ports';
import type { Color } from '../../src/model/types';
import { changedFor } from './changed';
import type { Input, Rights } from './input';
import { SERVER_LIMITS } from './limits';
import type { Db } from './ports';
import { Refused } from './refused';
import { mustFindUser, type User } from './users';

export interface BoardInfo {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly color: Color | null;
  /** Of the person who asks. */
  readonly rights: Rights;
}

const FIELDS = 'boards.id, name, description, color';

function visible(db: Db, { role, id }: User, where: string, ...params: readonly string[]): readonly BoardInfo[] {
  const order = 'ORDER BY created_at, boards.id';
  return role === 'admin'
    ? db.all(`SELECT ${FIELDS}, 'edit' AS rights FROM boards WHERE ${where} ${order}`, ...params)
    : db.all(`SELECT ${FIELDS}, rights FROM access JOIN boards ON boards.id = access.board WHERE user = ? AND ${where} ${order}`, id, ...params);
}

export const boardsOf = (db: Db, user: User): readonly BoardInfo[] => visible(db, user, 'TRUE');

/** The only place that decides who can see a board, and with which rights. Who cannot is not told that it exists. */
export function boardFor(db: Db, user: User, board: string): BoardInfo {
  const found = visible(db, user, 'boards.id = ?', board)[0];
  if (!found) throw new Refused('not-found');
  return found;
}

/** Those that are being copied here will need one too. */
export function mustHavePlace(db: Db): void {
  if (db.all<{ n: number }>('SELECT (SELECT count(*) FROM boards) + (SELECT count(*) FROM copies) AS n')[0]!.n >= SERVER_LIMITS.boards) throw new Refused('limit');
}

export function createBoard(db: Db, admin: User, { name, description, color }: Input<'board'>, now: number): BoardInfo {
  mustHavePlace(db);
  const id = newBoardId();
  db.all('INSERT INTO boards (id, name, description, color, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', id, name, description, color, now, admin.id);
  return boardFor(db, admin, id);
}

/** Copies here how a board is called: never something older over something newer. */
export function copyBoard(db: Db, id: string, { name, description, color, seq }: BoardCopy): void {
  db.all('UPDATE boards SET name = ?, description = ?, color = ?, copied = ? WHERE id = ? AND copied < ?', name, description, color, seq, id, seq);
}

export function deleteBoard(db: Db, admin: User, id: string, typedName: string): void {
  if (boardFor(db, admin, id).name !== typedName) throw new Refused('name-does-not-match');
  db.transaction(() => {
    db.all('DELETE FROM boards WHERE id = ?', id);
    db.all('INSERT INTO deleted_boards (id) VALUES (?)', id);
    db.all('DELETE FROM connections WHERE board = ?', id);
    db.all('DELETE FROM ended WHERE board = ?', id);
  });
}

/** Null takes the board away. */
export function giveBoard(db: Db, admin: User, board: string, userId: string, rights: Rights | null): void {
  boardFor(db, admin, board);
  const user = mustFindUser(db, userId);
  if (user.role === 'admin') throw new Refused('admin-has-all');
  db.transaction(() => {
    if (rights) db.all('INSERT OR REPLACE INTO access (user, board, rights) VALUES (?, ?, ?)', userId, board, rights);
    else db.all('DELETE FROM access WHERE user = ? AND board = ?', userId, board);
    changedFor(db, board);
  });
}
