import { newId } from '../../src/model/ids';
import { LASTS, SERVER_LIMITS } from './limits';
import type { Db } from './ports';
import { Refused } from './refused';
import { digest, newSecret } from './secrets';

export interface OpenSession {
  readonly id: string;
  readonly user: string;
  /** Its last use has just been written: the cookie must last longer too. */
  readonly renewed: boolean;
}

export interface SessionInfo {
  readonly id: string;
  readonly browser: string;
  /** It is of an extension, not of a page. */
  readonly extension: boolean;
  readonly createdAt: number;
  readonly usedAt: number;
  readonly current: boolean;
}

/** Returns the secret, that only the browser keeps. With an origin, it is for an extension. To be used in a transaction. */
export function startSession(db: Db, user: string, browser: string, now: number, origin: string | null = null): string {
  const secret = newSecret();
  db.all('DELETE FROM sessions WHERE used_at <= ?', now - LASTS.session);
  db.all('INSERT INTO sessions (secret, id, user, browser, created_at, used_at, origin) VALUES (?, ?, ?, ?, ?, ?, ?)', digest(secret), newId(), user, browser, now, now, origin);
  db.all(
    'DELETE FROM sessions WHERE user = ? AND secret NOT IN (SELECT secret FROM sessions WHERE user = ? ORDER BY used_at DESC, created_at DESC LIMIT ?)',
    user, user, SERVER_LIMITS.sessions,
  );
  return secret;
}

/** `isGoodFor` is given the origin of the extension that it was made for, or null. */
export function useSession(db: Db, secret: string, now: number, isGoodFor: (origin: string | null) => boolean): OpenSession | null {
  const session = db.all<{ id: string; user: string; usedAt: number; origin: string | null }>('SELECT id, user, used_at AS usedAt, origin FROM sessions WHERE secret = ?', digest(secret))[0];
  if (!session || session.usedAt <= now - LASTS.session || !isGoodFor(session.origin)) return null;
  const renewed = session.usedAt <= now - LASTS.sessionTouch;
  if (renewed) db.all('UPDATE sessions SET used_at = ? WHERE secret = ?', now, digest(secret));
  return { id: session.id, user: session.user, renewed };
}

export const isOpen = (db: Db, id: string): boolean => db.all('SELECT 1 FROM sessions WHERE id = ?', id).length > 0;

export const sessionsOf = (db: Db, user: string, current: string, now: number): readonly SessionInfo[] =>
  db.all<Omit<SessionInfo, 'current' | 'extension'> & { extension: number }>(
    'SELECT id, browser, origin IS NOT NULL AS extension, created_at AS createdAt, used_at AS usedAt FROM sessions WHERE user = ? AND used_at > ? ORDER BY used_at DESC', user, now - LASTS.session,
  ).map((session) => ({ ...session, extension: session.extension === 1, current: session.id === current }));

export function endSession(db: Db, user: string, id: string): void {
  if (!db.all('DELETE FROM sessions WHERE user = ? AND id = ? RETURNING id', user, id).length) throw new Refused('not-found');
}

export const endSessions = (db: Db, user: string, except = ''): void => { db.all('DELETE FROM sessions WHERE user = ? AND id <> ?', user, except); };
