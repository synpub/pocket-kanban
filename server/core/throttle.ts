import { LASTS } from './limits';
import type { Db } from './ports';
import { Refused } from './refused';
import { digest } from './secrets';

/** How many failures cost nothing, and the longest wait after the others, in seconds. */
interface Patience { readonly free: number; readonly longest: number }
/** A short wait: otherwise anybody could keep somebody else out by failing on purpose. */
const NICKNAME: Patience = { free: 5, longest: 60 };
/** People in the same office have the same address. */
const ADDRESS: Patience = { free: 20, longest: 300 };

const waitAfter = (failures: number, { free, longest }: Patience): number => (failures <= free ? 0 : Math.min(longest, 2 ** (failures - free)) * 1_000);

/** Whoever has an IPv6 address usually has all those with the same first half. */
function network(address: string): string {
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.toLowerCase().split('::');
  const groups = head.split(':').filter(Boolean);
  const after = tail === undefined ? [] : tail.split(':').filter(Boolean);
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - groups.length - after.length);
  return [...groups, ...Array<string>(zeros).fill('0'), ...after].slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':');
}

/** Where a request comes from. */
export interface Client {
  readonly address: string;
  /** The secret in the cookie of the browsers already used, whether it is good or not. */
  readonly device: string | null;
}

export interface Attempt {
  /** The password was right: its count starts from zero, that of the address only takes this one back. */
  succeed(): void;
  /** Nobody has checked the password. */
  forget(): void;
}

interface Row { readonly failures: number; readonly nextAt: number; readonly firstAt: number }

const keyOf = (kind: 'nickname' | 'device' | 'address', value: string): string => digest(`${kind} ${value}`);
export const forgive = (db: Db, nickname: string): void => { db.all('DELETE FROM attempts WHERE key = ?', keyOf('nickname', nickname)); };

/** The attempts are forgotten a day after the first, not after the last: an office where somebody makes a mistake every day must not pay for all of them. */
function read(db: Db, key: string, now: number): Row | undefined {
  const row = db.all<Row>('SELECT failures, next_at AS nextAt, first_at AS firstAt FROM attempts WHERE key = ?', key)[0];
  return row && row.firstAt > now - LASTS.attempts ? row : undefined;
}

function write(db: Db, key: string, { failures, nextAt, firstAt }: Row): void {
  db.all('INSERT OR REPLACE INTO attempts (key, failures, next_at, first_at) VALUES (?, ?, ?, ?)', key, failures, nextAt, firstAt);
}

/** Its row says when to do it again: looking for the old ones reads them all. */
function clean(db: Db, now: number): void {
  if ((read(db, 'cleaning', now)?.nextAt ?? 0) > now) return;
  db.all('DELETE FROM attempts WHERE first_at <= ?', now - LASTS.attempts);
  write(db, 'cleaning', { failures: 0, nextAt: now + LASTS.attemptsCleaning, firstAt: now });
}

interface Counted { readonly key: string; readonly before: Row | undefined; readonly after: Row }

/** As if it had never been made, unless there have been others since then. */
function takeBack(db: Db, { key, before, after }: Counted, now: number): void {
  const row = read(db, key, now);
  if (!row) return;
  const failures = row.failures - 1;
  if (failures <= 0) db.all('DELETE FROM attempts WHERE key = ?', key);
  else write(db, key, { ...row, failures, nextAt: row.nextAt === after.nextAt ? before?.nextAt ?? 0 : row.nextAt });
}

/**
 * Before checking a password. The attempt counts as failed from the start: otherwise many sent at the same moment
 * would all find the way open. `known`: this browser has already been used by who has that nickname.
 */
export function attempt(db: Db, nickname: string, { address, device }: Client, known: boolean, now: number): Attempt {
  const person = known && device ? keyOf('device', device) : keyOf('nickname', nickname);
  const keys = [[person, NICKNAME], [keyOf('address', network(address)), ADDRESS]] as const;
  // Apart from the rest, which is undone when the attempt is refused.
  db.transaction(() => clean(db, now));
  const counted = db.transaction(() => {
    const rows = keys.map(([key, patience]) => ({ key, patience, before: read(db, key, now) }));
    const wait = Math.max(...rows.map(({ before }) => (before?.nextAt ?? 0) - now));
    if (wait > 0) throw new Refused('too-many-attempts', { retryAfter: Math.ceil(wait / 1_000) });
    return rows.map(({ key, patience, before }): Counted => {
      const failures = (before?.failures ?? 0) + 1;
      const after = { failures, nextAt: now + waitAfter(failures, patience), firstAt: before?.firstAt ?? now };
      write(db, key, after);
      return { key, before, after };
    });
  });
  const forget = (): void => counted.forEach((each) => takeBack(db, each, now));
  return {
    succeed: () => db.transaction(() => {
      forget();
      db.all('DELETE FROM attempts WHERE key = ?', person);
    }),
    forget: () => db.transaction(forget),
  };
}
