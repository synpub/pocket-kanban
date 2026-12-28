import { areUsual, inOrder, NOTICE_LIMITS, type NoticeKind } from '../../src/org/notices';
import type { NewsForOrg, Notice as Told } from './board/ports';
import { boardFor, boardsOf } from './boards';
import { changedFor } from './changed';
import type { Input } from './input';
import { DAY } from './limits';
import type { Db, SqlValue } from './ports';
import { findUser, type User } from './users';

/** Something that a person was told. */
export interface Notice extends Omit<Told, 'author' | 'people'> {
  readonly board: string;
  /** As it is called now. */
  readonly boardName: string;
  /** Null if their name was erased. */
  readonly author: string | null;
  readonly read: boolean;
}

export interface Unread {
  readonly unread: number;
  /** The last ones. */
  readonly latest: readonly Notice[];
}

export interface Heard {
  /** Those who have something new. */
  readonly told: ReadonlySet<string>;
  /** Those who have something less. */
  readonly fewer: ReadonlySet<string>;
}

/** A board says it again if it does not know whether it was heard. To be used in a transaction. */
export function addNotices(db: Db, board: string, news: readonly NewsForOrg[], now: number): Heard {
  const [told, fewer] = [new Set<string>(), new Set<string>()];
  if (!db.all('SELECT 1 FROM boards WHERE id = ?', board).length) return { told, fewer };
  for (const { notices, gone } of news) {
    for (const { seq, at, author, kind, card, title, more, people } of notices) {
      for (const user of people) {
        // They may have been removed since.
        const added = db.all(`INSERT INTO notices (user, at, board, seq, kind, author, card, title, more) SELECT id, ?, ?, ?, ?, ?, ?, ?, ? FROM users
          WHERE id = ? AND removed_at IS NULL ON CONFLICT DO NOTHING RETURNING user`, at, board, seq, kind, author, card, title, more, user);
        if (added.length) told.add(user);
      }
    }
    for (const card of gone) {
      for (const { user, read } of db.all<{ user: string; read: number }>('DELETE FROM notices WHERE board = ? AND card = ? RETURNING user, read', board, card)) if (!read) fewer.add(user);
    }
  }
  if (told.size) tidy(db, now);
  return { told, fewer };
}

/** Those that nobody sees any more. Once a day: it reads them all. */
function tidy(db: Db, now: number): void {
  if (!db.all('UPDATE org SET tidied_at = ? WHERE tidied_at <= ? RETURNING one', now, now - DAY).length) return;
  db.all('DELETE FROM notices WHERE at <= ?', now - NOTICE_LIMITS.lasts);
  db.all(`DELETE FROM notices WHERE (user, at, board, seq, kind, card) IN (SELECT user, at, board, seq, kind, card FROM (
    SELECT *, row_number() OVER (PARTITION BY user ORDER BY at DESC) AS place FROM notices) WHERE place > ?)`, NOTICE_LIMITS.kept);
}

type Row = Omit<Notice, 'boardName' | 'read' | 'author'> & { readonly read: number; readonly firstName: string; readonly lastName: string };

const namesFor = (db: Db, user: User): ReadonlyMap<string, string> => new Map(boardsOf(db, user).map(({ id, name }) => [id, name]));

/** Each with its author, and only on the boards that this person can see now. `chosen` is a query on `notices`. */
function chosenOf(db: Db, names: ReadonlyMap<string, string>, chosen: string, ...params: readonly SqlValue[]): readonly Notice[] {
  return db.all<Row>(`SELECT board, card, title, kind, more, at, seq, read, first_name AS firstName, last_name AS lastName
    FROM (${chosen}) AS last JOIN users ON users.id = last.author ORDER BY at DESC, seq DESC`, ...params).flatMap(({ firstName, lastName, read, ...notice }) => {
    const boardName = names.get(notice.board);
    return boardName === undefined ? [] : [{ ...notice, boardName, read: read === 1, author: `${firstName} ${lastName}`.trim() || null }];
  });
}

export const noticesFor = (db: Db, user: User, now: number): readonly Notice[] => chosenOf(
  db, namesFor(db, user), 'SELECT * FROM notices WHERE user = ? AND at > ? ORDER BY at DESC LIMIT ?', user.id, now - NOTICE_LIMITS.lasts, NOTICE_LIMITS.kept,
);

/**
 * It is asked all day long, by everybody, and almost always there is nothing: it must not read those that have been read.
 * The free plan limits the rows read each day.
 */
export function unreadFor(db: Db, user: User, now: number): Unread {
  const since = now - NOTICE_LIMITS.lasts;
  const mine = 'FROM notices INDEXED BY notices_unread WHERE user = ? AND read = 0 AND at > ?';
  const counts = db.all<{ board: string; count: number }>(`SELECT board, count(*) AS count ${mine} GROUP BY board`, user.id, since);
  if (!counts.length) return { unread: 0, latest: [] };
  const names = namesFor(db, user);
  const seen = counts.filter(({ board }) => names.has(board));
  const latest = chosenOf(db, names, `SELECT * ${mine} AND board IN (SELECT value FROM json_each(?)) ORDER BY at DESC LIMIT ?`,
    user.id, since, JSON.stringify(seen.map(({ board }) => board)), NOTICE_LIMITS.latest);
  return { unread: Math.min(NOTICE_LIMITS.kept, seen.reduce((sum, { count }) => sum + count, 0)), latest };
}

/** Those of a card, or all those until a moment. False if there were none. */
export function markRead(db: Db, user: string, what: Input<'readNotices'>): boolean {
  const mark = 'UPDATE notices SET read = 1 WHERE user = ? AND read = 0';
  const marked = 'until' in what
    ? db.all(`${mark} AND at <= ? RETURNING at`, user, what.until)
    : db.all(`${mark} AND board = ? AND card = ? RETURNING at`, user, what.board, what.card);
  return marked.length > 0;
}

export interface Wishes {
  readonly board: string;
  readonly kinds: readonly NoticeKind[];
}

export const readKinds = (kinds: string): readonly NoticeKind[] => kinds.split(' ').filter(Boolean) as readonly NoticeKind[];

/** Only for the boards where they are not the usual ones. */
export const wishesOf = (db: Db, user: string): readonly Wishes[] =>
  db.all<{ board: string; kinds: string }>('SELECT board, kinds FROM wishes WHERE user = ? ORDER BY board', user).map(({ board, kinds }) => ({ board, kinds: readKinds(kinds) }));

export function setWishes(db: Db, user: User, board: string, kinds: readonly NoticeKind[]): void {
  boardFor(db, user, board);
  const next = inOrder(kinds);
  db.transaction(() => {
    const before = db.all<{ kinds: string }>('SELECT kinds FROM wishes WHERE user = ? AND board = ?', user.id, board)[0];
    if (before ? before.kinds === next.join(' ') : areUsual(next)) return;
    if (areUsual(next)) db.all('DELETE FROM wishes WHERE user = ? AND board = ?', user.id, board);
    else db.all('INSERT OR REPLACE INTO wishes (user, board, kinds) VALUES (?, ?, ?)', user.id, board, next.join(' '));
    // It is the board that decides whom to tell.
    changedFor(db, board);
  });
}

/** Of a person who leaves. To be used in a transaction. */
export function forgetNotices(db: Db, user: string): void {
  db.all('DELETE FROM notices WHERE user = ?', user);
  db.all('DELETE FROM wishes WHERE user = ?', user);
}

/** How many somebody has not read, if they are still here. */
export function countUnread(db: Db, id: string, now: number): number {
  const user = findUser(db, id);
  return user ? unreadFor(db, user, now).unread : 0;
}
