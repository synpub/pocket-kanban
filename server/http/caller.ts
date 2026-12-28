import { useSession, type OpenSession } from '../core/sessions';
import type { Db } from '../core/ports';
import { sessionIn } from './cookie';

/** Chrome makes these IDs, and no site can have such an origin. */
const EXTENSION = /^chrome-extension:\/\/[a-p]{32}$/;
export const isExtension = (origin: string | null): origin is string => origin !== null && EXTENSION.test(origin);

/** Where a request comes from, with the secret of its session if it has one. */
export interface Caller {
  readonly secret: string | null;
  readonly isExtension: boolean;
  /** Of the extension. Chrome does not say it when a request only reads: null, then. */
  readonly origin: string | null;
}

const bearer = ({ headers }: Request): string | null => /^Bearer ([\w-]{43})$/.exec(headers.get('authorization') ?? '')?.[1] ?? null;

/** The guard has already refused any other origin. Pages have their session in a cookie, extensions in a header: neither can use the other. */
export function callerOf(request: Request): Caller {
  const origin = request.headers.get('origin');
  if (isExtension(origin)) return { secret: bearer(request), isExtension: true, origin };
  const secret = origin === null && request.method === 'GET' ? bearer(request) : null;
  return secret ? { secret, isExtension: true, origin: null } : { secret: sessionIn(request), isExtension: false, origin: null };
}

/** The session of who makes the request, if it is good from there (F2-241). */
export function openSession(db: Db, { secret, isExtension: fromExtension, origin }: Caller, now: number): OpenSession | null {
  if (!secret) return null;
  return useSession(db, secret, now, (madeFor) => (fromExtension ? madeFor !== null && (origin === null || origin === madeFor) : madeFor === null));
}
