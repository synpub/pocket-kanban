import type { Db } from './ports';
import { LASTS } from './limits';
import { Refused } from './refused';
import { digest, newSecret } from './secrets';
import { startSession } from './sessions';
import { mustFindUser, type User } from './users';

export interface NewCode {
  readonly secret: string;
  readonly expiresAt: number;
}

/** To connect an extension without giving it the password (F2-241). Each person has one at a time. */
export function newConnectionCode(db: Db, user: string, now: number): NewCode {
  const code = { secret: newSecret(), expiresAt: now + LASTS.connectionCode };
  db.all('DELETE FROM connection_codes WHERE expires_at <= ?', now);
  db.all('INSERT OR REPLACE INTO connection_codes (user, secret, expires_at) VALUES (?, ?, ?)', user, digest(code.secret), code.expiresAt);
  return code;
}

/** Who ends a session does not want that others can still be opened. */
export const dropConnectionCode = (db: Db, user: string): void => { db.all('DELETE FROM connection_codes WHERE user = ?', user); };

export interface Connected {
  readonly user: User;
  /** The secret of the session, that only the extension keeps. */
  readonly session: string;
}

/** The code is used up. The session is good only from the extension that has asked for it. */
export function useConnectionCode(db: Db, secret: string, from: { readonly browser: string; readonly origin: string }, now: number): Connected {
  return db.transaction(() => {
    const code = db.all<{ user: string }>('DELETE FROM connection_codes WHERE secret = ? AND expires_at > ? RETURNING user', digest(secret), now)[0];
    if (!code) throw new Refused('no-such-link');
    return { user: mustFindUser(db, code.user), session: startSession(db, code.user, from.browser, now, from.origin) };
  });
}
