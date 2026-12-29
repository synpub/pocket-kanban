import { newId } from '../../src/model/ids';
import { boardFor } from './boards';
import { changedFor } from './changed';
import type { Input, Role } from './input';
import { LASTS, SERVER_LIMITS } from './limits';
import { orgInfo, type OrgInfo } from './org';
import { COSTS } from './pace';
import { acceptPassword } from './passwords';
import type { Db, Services } from './ports';
import { Refused } from './refused';
import { digest, newSecret } from './secrets';
import { countUsers, createUser, isNicknameFree, type BoardRights, type User } from './users';

export interface Invitation {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly role: Role;
  readonly boards: readonly BoardRights[];
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly expired: boolean;
}

/** What the person invited sees before accepting. */
export interface InvitationInfo {
  readonly org: OrgInfo;
  readonly firstName: string;
  readonly lastName: string;
  readonly role: Role;
  /** Their names. */
  readonly boards: readonly string[];
  readonly expiresAt: number;
}

type Row = Omit<Invitation, 'boards' | 'expired'>;
const FIELDS = 'id, first_name AS firstName, last_name AS lastName, role, created_at AS createdAt, expires_at AS expiresAt';

/** The secret is known only here: whoever loses the link needs a new one. */
export interface NewLink {
  readonly id: string;
  readonly secret: string;
  readonly expiresAt: number;
}

/** Who is invited counts too, except by the invitation given. */
function checkRoom(db: Db, except: string, now: number): void {
  const waiting = db.all<{ n: number }>('SELECT count(*) AS n FROM invitations WHERE expires_at > ? AND id <> ?', now, except)[0]!.n;
  if (countUsers(db) + waiting >= SERVER_LIMITS.users) throw new Refused('limit');
}

export function invite(db: Db, admin: User, input: Input<'invitation'>, now: number): NewLink {
  return db.transaction(() => {
    db.all('DELETE FROM invitations WHERE expires_at <= ?', now - LASTS.expiredInvitation);
    checkRoom(db, '', now);
    const link = { id: newId(), secret: newSecret(), expiresAt: now + LASTS.invitation };
    db.all(
      'INSERT INTO invitations (id, secret, first_name, last_name, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      link.id, digest(link.secret), input.firstName, input.lastName, input.role, admin.id, now, link.expiresAt,
    );
    for (const { id, rights } of input.role === 'user' ? input.boards : []) {
      boardFor(db, admin, id);
      db.all('INSERT INTO invitation_boards (invitation, board, rights) VALUES (?, ?, ?)', link.id, id, rights);
    }
    return link;
  });
}

/** The old link stops working. From now on it is this admin who invites. */
export function renewInvitation(db: Db, admin: User, id: string, now: number): NewLink {
  checkRoom(db, id, now);
  const link = { id, secret: newSecret(), expiresAt: now + LASTS.invitation };
  const renewed = db.all('UPDATE invitations SET secret = ?, created_by = ?, expires_at = ? WHERE id = ? RETURNING id', digest(link.secret), admin.id, link.expiresAt, id);
  if (!renewed.length) throw new Refused('not-found');
  return link;
}

export function cancelInvitation(db: Db, id: string): void {
  if (!db.all('DELETE FROM invitations WHERE id = ? RETURNING id', id).length) throw new Refused('not-found');
}

const boardsIn = (db: Db, invitation: string): readonly BoardRights[] =>
  db.all<BoardRights>('SELECT board AS id, rights FROM invitation_boards WHERE invitation = ? ORDER BY board', invitation);

export const listInvitations = (db: Db, now: number): readonly Invitation[] =>
  db.all<Row>(`SELECT ${FIELDS} FROM invitations WHERE expires_at > ? ORDER BY created_at DESC, id`, now - LASTS.expiredInvitation)
    .map((row) => ({ ...row, boards: boardsIn(db, row.id), expired: row.expiresAt <= now }));

function findInvitation(db: Db, secret: string, now: number): Row {
  const row = db.all<Row>(`SELECT ${FIELDS} FROM invitations WHERE secret = ? AND expires_at > ?`, digest(secret), now)[0];
  if (!row) throw new Refused('no-such-link');
  return row;
}

/** It does not use up the invitation: programs that make previews open the links too (F2-232). */
export function lookAtInvitation(db: Db, secret: string, now: number): InvitationInfo {
  const { id, firstName, lastName, role, expiresAt } = findInvitation(db, secret, now);
  const boards = role === 'admin'
    ? db.all<{ name: string }>('SELECT name FROM boards ORDER BY created_at, id')
    : db.all<{ name: string }>('SELECT name FROM invitation_boards JOIN boards ON boards.id = board WHERE invitation = ? ORDER BY boards.created_at, boards.id', id);
  return { org: orgInfo(db), firstName, lastName, role, boards: boards.map(({ name }) => name), expiresAt };
}

export async function acceptInvitation({ db, hasher, now, pace }: Services, { secret, password, ...person }: Input<'accept'>): Promise<User> {
  const invitation = findInvitation(db, secret, now());
  pace.take(`invitation ${invitation.id}`, COSTS.password);
  // Before the password, that takes long.
  if (!isNicknameFree(db, person.nickname, null)) throw new Refused('nickname-taken');
  const hash = await hasher.hash(acceptPassword(password, person.nickname));
  return db.transaction(() => {
    const { id, role } = findInvitation(db, secret, now());
    const user = createUser(db, { ...person, password: hash, role }, now());
    for (const { id: board, rights } of boardsIn(db, id)) {
      db.all('INSERT INTO access (user, board, rights) VALUES (?, ?, ?)', user.id, board, rights);
      changedFor(db, board);
    }
    db.all('DELETE FROM invitations WHERE id = ?', id);
    return user;
  });
}
