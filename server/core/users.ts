import { newId } from '../../src/model/ids';
import { changedForAll, changedForPerson } from './changed';
import type { Input, Rights, Role } from './input';
import { SERVER_LIMITS } from './limits';
import type { Db } from './ports';
import { Refused } from './refused';
import { endSessions } from './sessions';
import { forgetNotices } from './notices';
import { forgive } from './throttle';

/** Somebody who can sign in. */
export interface User {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly nickname: string;
  readonly role: Role;
}

export interface BoardRights {
  readonly id: string;
  readonly rights: Rights;
}

/** What an admin sees of each person, also of those who are no longer here. */
export interface Member extends Omit<User, 'nickname'> {
  readonly nickname: string | null;
  readonly createdAt: number;
  readonly removedAt: number | null;
  /** Only if the name was erased. */
  readonly erased?: true;
  readonly boards: readonly BoardRights[];
  /** The last link made to choose a new password. */
  readonly reset: { readonly expiresAt: number; readonly usedAt: number | null } | null;
}

const USER = 'id, first_name AS firstName, last_name AS lastName, nickname, role';

export const findUser = (db: Db, id: string): User | null => db.all<User>(`SELECT ${USER} FROM users WHERE id = ? AND removed_at IS NULL`, id)[0] ?? null;

export function mustFindUser(db: Db, id: string): User {
  const user = findUser(db, id);
  if (!user) throw new Refused('not-found');
  return user;
}

export const countUsers = (db: Db): number => db.all<{ n: number }>('SELECT count(*) AS n FROM users WHERE removed_at IS NULL')[0]!.n;
export const adminsOf = (db: Db): readonly User[] => db.all<User>(`SELECT ${USER} FROM users WHERE role = 'admin' AND removed_at IS NULL ORDER BY created_at, id`);

/** Also if it is the one that the owner already has. */
export function isNicknameFree(db: Db, nickname: string, owner: string | null): boolean {
  const taken = db.all<{ id: string }>('SELECT id FROM users WHERE nickname = ?', nickname)[0];
  return !taken || taken.id === owner;
}

function checkNickname(db: Db, nickname: string, owner: string | null): void {
  if (!isNicknameFree(db, nickname, owner)) throw new Refused('nickname-taken');
}

export interface NewUser extends Omit<User, 'id'> {
  /** Already hashed. */
  readonly password: string;
}

/** To be used in a transaction. */
export function createUser(db: Db, { firstName, lastName, nickname, password, role }: NewUser, now: number): User {
  checkNickname(db, nickname, null);
  if (countUsers(db) >= SERVER_LIMITS.users) throw new Refused('limit');
  const id = `u:${newId()}`;
  db.all(
    'INSERT INTO users (id, first_name, last_name, nickname, password, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, firstName, lastName, nickname, password, role, now,
  );
  // On the boards, admins are there from the beginning. The others arrive with the rights they are given.
  if (role === 'admin') changedForAll(db);
  return { id, firstName, lastName, nickname, role };
}

export function changeProfile(db: Db, id: string, change: Input<'profile'>): User {
  const before = mustFindUser(db, id);
  const user = { ...before, ...change };
  if (user.firstName === before.firstName && user.lastName === before.lastName) return before;
  db.transaction(() => {
    db.all('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?', user.firstName, user.lastName, id);
    changedForPerson(db, user);
  });
  return user;
}

export function setNickname(db: Db, id: string, nickname: string): User {
  const user = { ...mustFindUser(db, id), nickname };
  checkNickname(db, nickname, id);
  db.transaction(() => {
    db.all('UPDATE users SET nickname = ? WHERE id = ?', nickname, id);
    changedForPerson(db, user);
  });
  return user;
}

/**
 * Ends the sessions of that person, except the one given, the link to choose another password and the code for the extension. Their browsers are no
 * longer known: one of them could be of who knew the old password. To be used in a transaction.
 */
export function setPassword(db: Db, user: User, hash: string, keep?: string): void {
  db.all('UPDATE users SET password = ? WHERE id = ?', hash, user.id);
  db.all('DELETE FROM resets WHERE user = ? AND used_at IS NULL', user.id);
  db.all('DELETE FROM devices WHERE user = ?', user.id);
  db.all('DELETE FROM connection_codes WHERE user = ?', user.id);
  endSessions(db, user.id, keep);
  forgive(db, user.nickname);
}

function checkOtherAdmins(db: Db, user: User): void {
  if (user.role === 'admin' && adminsOf(db).length === 1) throw new Refused('last-admin');
}

/** What an admin has made for others stops working when they are no longer an admin (F2-226). */
function withdrawLinks(db: Db, admin: string): void {
  db.all('DELETE FROM invitations WHERE created_by = ?', admin);
  db.all('DELETE FROM resets WHERE created_by = ? AND used_at IS NULL', admin);
  db.all('DELETE FROM connection_codes WHERE user = ?', admin);
  // Nobody else can go on with what they were copying here, and it takes the place of a board.
  db.all('INSERT OR IGNORE INTO deleted_boards (id) SELECT id FROM copies WHERE created_by = ?', admin);
  db.all('DELETE FROM copies WHERE created_by = ?', admin);
}

export function changeRole(db: Db, id: string, role: Role): void {
  db.transaction(() => {
    const user = mustFindUser(db, id);
    if (user.role === role) return;
    checkOtherAdmins(db, user);
    withdrawLinks(db, id);
    db.all('DELETE FROM access WHERE user = ?', id);
    db.all('UPDATE users SET role = ? WHERE id = ?', role, id);
    changedForAll(db);
  });
}

function eraseName(db: Db, id: string): void {
  const erased = db.all("UPDATE users SET first_name = '', last_name = '', erased = 1 WHERE id = ? AND removed_at IS NOT NULL RETURNING id", id);
  if (!erased.length) throw new Refused('not-found');
}

/** Their name stays on what they did, unless it has to be erased: also later, for who has already been removed. */
export function removeUser(db: Db, id: string, erase: boolean, now: number): void {
  db.transaction(() => {
    const user = findUser(db, id);
    if (!user && !erase) throw new Refused('not-found');
    if (user) {
      checkOtherAdmins(db, user);
      withdrawLinks(db, id);
      endSessions(db, id);
      forgive(db, user.nickname);
      forgetNotices(db, id);
      db.all('DELETE FROM access WHERE user = ?', id);
      db.all('DELETE FROM resets WHERE user = ?', id);
      db.all('DELETE FROM devices WHERE user = ?', id);
      db.all("UPDATE users SET nickname = NULL, password = NULL, role = 'user', removed_at = ? WHERE id = ?", now, id);
    }
    if (erase) eraseName(db, id);
    changedForAll(db);
  });
}

interface MemberRow extends Omit<Member, 'boards' | 'reset' | 'erased'> {
  readonly erased: number;
  readonly expiresAt: number | null;
  readonly usedAt: number | null;
}

export function listMembers(db: Db): readonly Member[] {
  const rows = db.all<MemberRow>(`SELECT ${USER.replace('id', 'users.id')}, users.created_at AS createdAt, removed_at AS removedAt, erased,
    resets.expires_at AS expiresAt, resets.used_at AS usedAt
    FROM users LEFT JOIN resets ON resets.user = users.id ORDER BY users.created_at, users.id`);
  const access = Map.groupBy(db.all<BoardRights & { user: string }>('SELECT user, board AS id, rights FROM access ORDER BY board'), ({ user }) => user);
  return rows.map(({ erased, expiresAt, usedAt, ...member }) => ({
    ...member,
    ...(erased ? { erased: true as const } : {}),
    boards: (access.get(member.id) ?? []).map(({ id, rights }) => ({ id, rights })),
    reset: expiresAt === null ? null : { expiresAt, usedAt },
  }));
}
