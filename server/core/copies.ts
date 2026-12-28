import { newBoardId } from '../../src/model/ids';
import { boardFor, mustHavePlace, type BoardInfo } from './boards';
import type { CopyProgress } from './incoming/incoming';
import type { Input } from './input';
import { HOUR, LASTS } from './limits';
import type { Db, Services } from './ports';
import { Refused } from './refused';
import { findUser, type User } from './users';

/**
 * The local boards that the admins are copying here (F2-245). Until the end the others know nothing about them, and
 * they are not in the list of the boards. Those that nobody goes on with are deleted.
 */
type CopyServices = Pick<Services, 'db' | 'boards' | 'now'>;

export interface Copied extends Pick<CopyProgress, 'last' | 'done'> {
  /** It is a board like the others: null until then. */
  readonly board: BoardInfo | null;
}

export function beginCopy({ db, now }: Pick<Services, 'db' | 'now'>, admin: User): { readonly id: string } {
  mustHavePlace(db);
  const id = newBoardId();
  db.all('INSERT INTO copies (id, created_by, used_at) VALUES (?, ?, ?)', id, admin.id, now());
  return { id };
}

/** Only who began it can go on with it: what they did on the local board is there under their name. */
export function mustBeCopying(db: Db, { id: user }: User, id: string, now: number): void {
  const found = db.all<{ usedAt: number }>('SELECT used_at AS usedAt FROM copies WHERE id = ? AND created_by = ?', id, user)[0];
  if (!found) throw new Refused('not-found');
  if (found.usedAt <= now - HOUR) db.all('UPDATE copies SET used_at = ? WHERE id = ?', now, id);
}

/** It takes its place before it arrives. How much there really is, is known with `copyProgress`. */
export const noteArriving = (db: Db, id: string, bytes: number): void => { db.all('UPDATE copies SET bytes = bytes + ? WHERE id = ?', bytes, id); };

const isBoard = (db: Db, id: string): boolean => db.all('SELECT 1 FROM boards WHERE id = ?', id).length > 0;

export async function copyProgress({ db, boards, now }: CopyServices, admin: User, id: string): Promise<Copied> {
  // The answer to the last request may not have arrived.
  if (isBoard(db, id)) return { last: 0, done: true, board: boardFor(db, admin, id) };
  mustBeCopying(db, admin, id, now());
  const { bytes, last, done } = await boards.progress(id, admin.id);
  db.all('UPDATE copies SET bytes = ? WHERE id = ?', bytes, id);
  return { last, done, board: null };
}

/** From now on it is a board, for the admins and for those that it is given to. */
export async function endCopy({ db, boards, now }: CopyServices, admin: User, id: string, { access }: Input<'access'>): Promise<BoardInfo> {
  if (isBoard(db, id)) return boardFor(db, admin, id);
  mustBeCopying(db, admin, id, now());
  const { name, description, color, seq } = await boards.copied(id, admin.id);
  return db.transaction(() => {
    // Meanwhile it may have been given up, or this person may no longer be an admin.
    const user = findUser(db, admin.id);
    if (user?.role !== 'admin') throw new Refused('not-allowed');
    if (isBoard(db, id)) return boardFor(db, user, id);
    const [copy] = db.all<{ bytes: number }>('DELETE FROM copies WHERE id = ? RETURNING bytes', id);
    if (!copy) throw new Refused('not-found');
    db.all('INSERT INTO boards (id, name, description, color, created_at, created_by, copied, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, name, description, color, now(), user.id, seq, copy.bytes);
    // Who has become an admin sees it anyway, and who was removed no longer can.
    for (const { user: other, rights } of access) {
      if (findUser(db, other)?.role === 'user') db.all('INSERT OR REPLACE INTO access (user, board, rights) VALUES (?, ?, ?)', other, id, rights);
    }
    return boardFor(db, user, id);
  });
}

const giveUp = (db: Db, id: string): void => {
  db.all('DELETE FROM copies WHERE id = ?', id);
  db.all('INSERT OR IGNORE INTO deleted_boards (id) VALUES (?)', id);
};

/** Nothing of it stays. */
export function cancelCopy({ db, now }: Pick<Services, 'db' | 'now'>, admin: User, id: string): void {
  mustBeCopying(db, admin, id, now());
  db.transaction(() => giveUp(db, id));
}

/** Gives back when the next one will be too old. */
export function dropOldCopies(db: Db, now: number): number | null {
  const old = db.all<{ id: string }>('SELECT id FROM copies WHERE used_at <= ?', now - LASTS.copy);
  if (old.length) db.transaction(() => old.forEach(({ id }) => giveUp(db, id)));
  const next = db.all<{ at: number | null }>('SELECT min(used_at) AS at FROM copies')[0]!.at;
  return next === null ? null : next + LASTS.copy;
}
