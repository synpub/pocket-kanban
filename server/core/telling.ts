import type { BoardNews, BoardPerson, Boards } from './board/ports';
import { cut } from '../../src/board/text';
import { LIMITS } from '../../src/model/limits';
import type { Color } from '../../src/model/types';
import { dropOldCopies } from './copies';
import { readKinds } from './notices';
import type { Db, Services } from './ports';
import { adminsOf } from './users';

/** If a board did not answer. */
const RETRY = 60_000;

interface BoardRow { readonly id: string; readonly version: number; readonly told: number; readonly name: string; readonly description: string; readonly color: Color | null; readonly by: string }
const BOARD = 'SELECT id, version, told, name, description, color, created_by AS by FROM boards';

/** First and last name, as everybody on a board sees them. */
export const fullName = ({ firstName, lastName }: { readonly firstName: string; readonly lastName: string }): string => cut(`${firstName} ${lastName}`, LIMITS.name);

/** Everybody who can see it. Admins come first. */
export function peopleOn(db: Db, board: string): readonly BoardPerson[] {
  const people = db.all<{ id: string; firstName: string; lastName: string; nickname: string; rights: 'edit' | 'read' }>(
    'SELECT id, first_name AS firstName, last_name AS lastName, nickname, rights FROM access JOIN users ON users.id = access.user WHERE board = ? ORDER BY created_at, id', board,
  );
  const wishes = new Map(db.all<{ user: string; kinds: string }>('SELECT user, kinds FROM wishes WHERE board = ?', board).map(({ user, kinds }) => [user, readKinds(kinds)]));
  return [...adminsOf(db).map((admin) => ({ ...admin, rights: 'admin' as const })), ...people].map((person): BoardPerson => {
    const wanted = wishes.get(person.id);
    return { id: person.id, name: fullName(person), nickname: person.nickname, rights: person.rights, ...(wanted ? { wishes: wanted } : {}) };
  });
}

function newsFor(db: Db, { id, version, name, description, color, by }: BoardRow): BoardNews {
  return {
    version, start: { by, name, description, color },
    people: peopleOn(db, id),
    erased: db.all<{ id: string }>('SELECT id FROM users WHERE erased = 1').map((user) => user.id),
    ended: db.all<{ session: string }>('SELECT session FROM ended WHERE board = ?', id).map(({ session }) => session),
  };
}

async function tell(db: Db, boards: Boards, row: BoardRow): Promise<void> {
  const news = newsFor(db, row);
  await boards.tell(row.id, news);
  db.transaction(() => {
    db.all('UPDATE boards SET told = max(told, ?) WHERE id = ?', row.version, row.id);
    for (const session of news.ended) db.all('DELETE FROM ended WHERE board = ? AND session = ?', row.id, session);
  });
}

async function remove(db: Db, boards: Boards, id: string): Promise<void> {
  await boards.remove(id);
  db.all('DELETE FROM deleted_boards WHERE id = ?', id);
}

/** Before a board is used, it must know what is known here. */
export async function tellBoard({ db, boards }: Services, id: string): Promise<void> {
  const row = db.all<BoardRow>(`${BOARD} WHERE id = ? AND told < version`, id)[0];
  if (row) await tell(db, boards, row);
}

/** Tells the boards all that they do not know yet. Those that do not answer are told later. */
export async function tellBoards({ db, boards, wakeAt, now }: Services): Promise<void> {
  const nextCopy = dropOldCopies(db, now());
  if (nextCopy !== null) wakeAt(nextCopy);
  const changed = db.all<BoardRow>(`${BOARD} WHERE told < version`);
  const deleted = db.all<{ id: string }>('SELECT id FROM deleted_boards');
  if (!changed.length && !deleted.length) return;
  const results = await Promise.allSettled([...changed.map((row) => tell(db, boards, row)), ...deleted.map(({ id }) => remove(db, boards, id))]);
  if (results.some(({ status }) => status === 'rejected')) wakeAt(now() + RETRY);
}
