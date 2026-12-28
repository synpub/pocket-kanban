import { LASTS, SERVER_LIMITS } from './limits';
import { countUnread } from './notices';
import type { Db, Services } from './ports';

/** Who is sending, for the push services: they ask for a way to reach the authors of the program (RFC 8292). */
const CONTACT = 'https://github.com/synpub/pocket-kanban';
const KEY = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const TOKEN_LASTS = 12 * 60 * 60;

const encode = (bytes: ArrayBuffer | string): string => (typeof bytes === 'string' ? Buffer.from(bytes) : Buffer.from(bytes)).toString('base64url');

/** What a browser needs to accept messages from this server, and from no other. */
export async function pushKey(db: Db): Promise<string> {
  const known = db.all<{ key: string }>('SELECT public_key AS key FROM push_key')[0];
  if (known) return known.key;
  const { publicKey, privateKey } = await crypto.subtle.generateKey(KEY, true, ['sign', 'verify']) as CryptoKeyPair;
  const keys = await Promise.all([crypto.subtle.exportKey('raw', publicKey) as Promise<ArrayBuffer>, crypto.subtle.exportKey('pkcs8', privateKey) as Promise<ArrayBuffer>]);
  // Somebody else may have asked for it at the same moment.
  db.all('INSERT OR IGNORE INTO push_key (one, public_key, private_key) VALUES (1, ?, ?)', ...keys.map(encode));
  return pushKey(db);
}

/** A browser belongs to who is signed in there now. Its address is known to nobody else. */
export function setPush(db: Db, user: string, session: string, endpoint: string): void {
  // The web app says it every time that it is opened.
  if (db.all('SELECT 1 FROM pushes WHERE session = ? AND user = ? AND endpoint = ?', session, user, endpoint).length) return;
  db.transaction(() => {
    db.all('DELETE FROM pushes WHERE endpoint = ? OR session = ?', endpoint, session);
    db.all('INSERT INTO pushes (session, user, endpoint) VALUES (?, ?, ?)', session, user, endpoint);
  });
}
export const dropPush = (db: Db, session: string): void => { db.all('DELETE FROM pushes WHERE session = ?', session); };

/** Soon, and together with what else may come. To be used in the same transaction as the notices. */
export function askToPush(db: Db, users: ReadonlySet<string>): boolean {
  // Those that wait to be tried again do not have to wait any more.
  return [...users].filter((user) => db.all('UPDATE pushes SET due = 1 WHERE user = ? AND (due = 0 OR tries > 0) RETURNING session', user).length).length > 0;
}

/** Signed, so that the push service knows that it is always the same server. */
async function headersFor(db: Db, endpoint: string, now: number): Promise<Readonly<Record<string, string>>> {
  const publicKey = await pushKey(db);
  const { key } = db.all<{ key: string }>('SELECT private_key AS key FROM push_key')[0]!;
  const privateKey = await crypto.subtle.importKey('pkcs8', Buffer.from(key, 'base64url'), KEY, false, ['sign']);
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1_000) + TOKEN_LASTS, sub: CONTACT };
  const token = `${encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${encode(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, Buffer.from(token));
  // There is no content: the browser asks this server what there is (F2-285).
  return { authorization: `vapid t=${token}.${encode(signature)}, k=${publicKey}`, ttl: String(LASTS.pushed), urgency: 'normal' };
}

interface Due { readonly session: string; readonly user: string; readonly endpoint: string; readonly tries: number }
/** The browser is no longer there, or no longer wants them. */
const GONE = [404, 410];

/** False if it has to be tried again. */
async function sendOne({ db, push, now }: Services, { session, user, endpoint }: Due): Promise<boolean> {
  // Meanwhile they may have read everything.
  if (!countUnread(db, user, now())) return true;
  try {
    const status = await push(endpoint, await headersFor(db, endpoint, now()));
    // That one: the browser may have given another one since.
    if (GONE.includes(status)) db.all('DELETE FROM pushes WHERE session = ? AND endpoint = ?', session, endpoint);
    return status < 500 && status !== 429;
  } catch {
    return false;
  }
}

/** It is tried again a few times. Then it waits for the next news, and has only one chance. True if there is something to wait for. */
function remember(db: Db, { session, tries }: Due, sent: boolean): boolean {
  if (sent) {
    if (tries) db.all('UPDATE pushes SET tries = 0 WHERE session = ?', session);
    return false;
  }
  const again = tries + 1 < SERVER_LIMITS.pushTries;
  db.all('UPDATE pushes SET due = max(due, ?), tries = ? WHERE session = ?', Number(again), Math.min(tries + 1, SERVER_LIMITS.pushTries), session);
  return again;
}

/**
 * To the browsers that wait for something: some of them now, and the others a moment later. Those whose service did not
 * answer come last and after a pause, or they would keep out the others and use up the daily limits.
 */
export async function sendPushes(services: Services): Promise<void> {
  const { db, now, wakeAt } = services;
  const due = db.all<Due>('SELECT session, user, endpoint, tries FROM pushes WHERE due = 1 ORDER BY tries LIMIT ?', SERVER_LIMITS.pushes + 1);
  if (!due.length) return;
  const lot = due.slice(0, SERVER_LIMITS.pushes);
  // First of all: what happens from here on asks for it again.
  for (const { session } of lot) db.all('UPDATE pushes SET due = 0 WHERE session = ?', session);
  const sent = await Promise.all(lot.map((one) => sendOne(services, one)));
  const failed = lot.filter((one, n) => remember(db, one, sent[n]!));
  const next = due[SERVER_LIMITS.pushes];
  if (next && !next.tries) wakeAt(now());
  else if (next || failed.length) wakeAt(now() + LASTS.pushRetry);
}
