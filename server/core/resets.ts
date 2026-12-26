import type { Input } from './input';
import { LASTS } from './limits';
import { orgInfo } from './org';
import { acceptPassword } from './passwords';
import type { Db, Services } from './ports';
import { Refused } from './refused';
import { digest, newSecret } from './secrets';
import { findUser, mustFindUser, setPassword, type User } from './users';

export interface ResetInfo {
  readonly org: string;
  readonly firstName: string;
  readonly nickname: string;
}

/** For who has forgotten the password: without email there is no other way (F2-236). A new link replaces the old one. */
export function newReset(db: Db, admin: User, userId: string, now: number): { secret: string; expiresAt: number } {
  mustFindUser(db, userId);
  const secret = newSecret();
  const expiresAt = now + LASTS.reset;
  db.all(
    'INSERT OR REPLACE INTO resets (user, secret, created_by, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)',
    userId, digest(secret), admin.id, now, expiresAt,
  );
  return { secret, expiresAt };
}

export function cancelReset(db: Db, userId: string): void {
  if (!db.all('DELETE FROM resets WHERE user = ? RETURNING user', userId).length) throw new Refused('not-found');
}

function findReset(db: Db, secret: string, now: number): User {
  const row = db.all<{ user: string }>('SELECT user FROM resets WHERE secret = ? AND expires_at > ?', digest(secret), now)[0];
  const user = row && findUser(db, row.user);
  if (!user) throw new Refused('no-such-link');
  return user;
}

export function lookAtReset(db: Db, secret: string, now: number): ResetInfo {
  const { firstName, nickname } = findReset(db, secret, now);
  return { org: orgInfo(db).name, firstName, nickname };
}

export async function useReset({ db, hasher, now }: Services, { secret, password }: Input<'useReset'>): Promise<User> {
  const { nickname } = findReset(db, secret, now());
  const hash = await hasher.hash(acceptPassword(password, nickname));
  return db.transaction(() => {
    const user = findReset(db, secret, now());
    db.all('UPDATE resets SET secret = NULL, used_at = ? WHERE user = ?', now(), user.id);
    setPassword(db, user, hash);
    return user;
  });
}
