import type { Input } from './input';
import { LASTS } from './limits';
import { orgInfo, changeOrg, type OrgInfo } from './org';
import { acceptPassword } from './passwords';
import type { Db, Services } from './ports';
import { Refused } from './refused';
import { digest, newSecret } from './secrets';
import { adminsOf, createUser, setPassword, type User } from './users';

export interface SetupInfo {
  /** Null if the server is new. */
  readonly org: OrgInfo | null;
  readonly admins: readonly Omit<User, 'role'>[];
}

/** Only one at a time: the new one replaces the old (F2-213). */
export function newSetupToken(db: Db, now: number): { token: string; expiresAt: number } {
  const token = newSecret();
  const expiresAt = now + LASTS.setupToken;
  db.all('INSERT OR REPLACE INTO setup_token (one, secret, expires_at) VALUES (1, ?, ?)', digest(token), expiresAt);
  return { token, expiresAt };
}

function checkToken(db: Db, token: string, now: number): void {
  if (!db.all('SELECT one FROM setup_token WHERE secret = ? AND expires_at > ?', digest(token), now).length) throw new Refused('no-such-link');
}

/** To be used in a transaction, together with what the token is for. */
function useToken(db: Db, token: string, now: number): void {
  checkToken(db, token, now);
  db.all('DELETE FROM setup_token');
}

export const isReady = (db: Db): boolean => orgInfo(db).name !== '';

export function lookAtSetup(db: Db, token: string, now: number): SetupInfo {
  checkToken(db, token, now);
  return { org: isReady(db) ? orgInfo(db) : null, admins: adminsOf(db).map(({ role: _, ...admin }) => admin) };
}

/** The first admin, with the Org, or another one. */
export async function setUp({ db, hasher, now }: Services, { token, org, password, ...person }: Input<'setup'>): Promise<User> {
  const check = (): void => {
    checkToken(db, token, now());
    // On a server that is ready the Org is changed by its admins, not from here.
    if ((org === undefined) !== isReady(db)) throw new Refused('invalid', { field: 'org' });
  };
  check();
  const hash = await hasher.hash(acceptPassword(password, person.nickname));
  return db.transaction(() => {
    check();
    useToken(db, token, now());
    if (org) changeOrg(db, org);
    return createUser(db, { ...person, password: hash, role: 'admin' }, now());
  });
}

/** The way back in for an admin who is locked out. */
export async function setUpPassword({ db, hasher, now }: Services, { token, user: id, password }: Input<'setupPassword'>): Promise<User> {
  const find = (): User => {
    checkToken(db, token, now());
    const admin = adminsOf(db).find((user) => user.id === id);
    if (!admin) throw new Refused('not-found');
    return admin;
  };
  const hash = await hasher.hash(acceptPassword(password, find().nickname));
  return db.transaction(() => {
    const admin = find();
    useToken(db, token, now());
    setPassword(db, admin, hash);
    return admin;
  });
}
