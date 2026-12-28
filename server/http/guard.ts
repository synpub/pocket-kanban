import { Refused, type RefusedCode } from '../core/refused';
import { refusal } from './answer';
import { isExtension } from './caller';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
/** These requests come from the CLI, which has a key and no browser: no site can make them on behalf of somebody. */
const OPERATOR = '/api/operator/';

function problem({ method, url, headers }: Request): RefusedCode | null {
  const { protocol, hostname, origin, pathname } = new URL(url);
  if (protocol !== 'https:' && !LOCAL.has(hostname)) return 'not-secure';
  if (!pathname.startsWith('/api/')) return 'not-found';
  const from = headers.get('origin');
  if (from === null) return method === 'GET' || pathname.startsWith(OPERATOR) ? null : 'wrong-origin';
  // What an extension may do depends on its session.
  return from === origin || isExtension(from) ? null : 'wrong-origin';
}

/** What can be refused without looking at the data (F2-290, F2-292): null if the request can go on. */
export function guard(request: Request): Response | null {
  const code = problem(request);
  return code && refusal(new Refused(code));
}
