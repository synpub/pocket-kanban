import { LASTS, SERVER_LIMITS } from './limits';
import type { Db } from './ports';
import { digest, newSecret } from './secrets';

/**
 * A browser from which this person has already signed in has its own count of failed attempts: otherwise anybody could
 * keep them out, by failing on purpose with their nickname (F2-237). It gives no other right.
 */
export function isDeviceOf(db: Db, user: string, secret: string | null, now: number): boolean {
  if (!secret) return false;
  return db.all('SELECT user FROM devices WHERE secret = ? AND user = ? AND used_at > ?', digest(secret), user, now - LASTS.device).length > 0;
}

/** After signing in. Returns the secret for the cookie: the same as before, if it is already theirs. To be used in a transaction. */
export function rememberDevice(db: Db, user: string, secret: string | null, now: number): string {
  const kept = secret && isDeviceOf(db, user, secret, now) ? secret : newSecret();
  db.all('INSERT OR REPLACE INTO devices (secret, user, used_at) VALUES (?, ?, ?)', digest(kept), user, now);
  db.all(
    'DELETE FROM devices WHERE user = ? AND secret NOT IN (SELECT secret FROM devices WHERE user = ? ORDER BY used_at DESC, secret LIMIT ?)',
    user, user, SERVER_LIMITS.devices,
  );
  return kept;
}
