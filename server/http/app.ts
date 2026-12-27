import { PERSON_HEADER } from '../../src/sync/protocol';
import { ensureIdentity } from '../core/identity';
import { parseInput } from '../core/input';
import type { Services } from '../core/ports';
import { Refused } from '../core/refused';
import { migrate, ORG_SCHEMA } from '../core/schema';
import { sameSecret } from '../core/secrets';
import { useSession } from '../core/sessions';
import { tellBoards } from '../core/telling';
import { findUser, type User } from '../core/users';
import { answer, failure, refusal } from './answer';
import { readJson } from './body';
import { browserName } from './browser';
import { deviceIn, isForSession, sessionCookie, sessionIn } from './cookie';
import { match, type Match } from './match';
import { WithCookies, type SignedCall, type Who } from './route';

export interface AppOptions extends Services {
  /** The network address of the client: each platform says it in its own way. */
  readonly addressOf: (request: Request) => string;
}

interface Signed { readonly user: User; readonly session: string; readonly renewed: boolean }

function signedIn({ db, now }: Services, cookie: string | null): Signed {
  const session = cookie && useSession(db, cookie, now());
  const user = session && findUser(db, session.user);
  if (!session || !user) throw new Refused('signed-out');
  return { user, session: session.id, renewed: session.renewed };
}

function checkOperator({ operatorKey }: Services, request: Request): void {
  const key = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!operatorKey || !key || !sameSecret(key, operatorKey)) throw new Refused('signed-out');
}

/** The page may be of somebody who was here before (F2-239). */
function checkPerson(request: Request, user: string): void {
  const expected = request.headers.get(PERSON_HEADER);
  if (expected !== null && expected !== user) throw new Refused('signed-out');
}

function identify(services: Services, who: Who, request: Request, cookie: string | null): Signed | null {
  if (who === 'anyone') {
    const session = cookie && request.headers.has(PERSON_HEADER) && useSession(services.db, cookie, services.now());
    if (session) checkPerson(request, session.user);
    return null;
  }
  if (who === 'operator') {
    checkOperator(services, request);
    return null;
  }
  const signed = signedIn(services, cookie);
  checkPerson(request, signed.user.id);
  if (who === 'admin' && signed.user.role !== 'admin') throw new Refused('not-allowed');
  return signed;
}

function lengthOf({ headers }: Request): number | null {
  const length = headers.get('content-length');
  return length && /^\d{1,15}$/.test(length) ? Number(length) : null;
}

async function run(options: AppOptions, { route, params }: Match, request: Request, cookie: string | null): Promise<Response> {
  // The body may take a long time to arrive: the rights that count are those of when it is all here.
  const input = route.body && await readJson(request);
  const signed = identify(options, route.who, request, cookie);
  const url = new URL(request.url);
  const call = {
    services: options, params, cookie, user: signed?.user, session: signed?.session, origin: url.origin, query: Object.fromEntries(url.searchParams),
    length: lengthOf(request),
    client: { address: options.addressOf(request), device: deviceIn(request) }, browser: browserName(request.headers.get('user-agent') ?? ''),
    body: route.body ? parseInput(route.body, input) : undefined,
  } as SignedCall;
  const result = await route.run(call);
  return result instanceof WithCookies ? answer(result.data, result.cookies) : answer(result);
}

async function respond(options: AppOptions, found: Match, request: Request): Promise<Response> {
  const cookie = sessionIn(request);
  // Who has no right to make the request is told so before anything about its content.
  const renewed = identify(options, found.route.who, request, cookie)?.renewed ? [sessionCookie(cookie!)] : [];
  const response = await run(options, found, request, cookie).catch((error: unknown) => {
    if (error instanceof Refused) return refusal(error);
    throw error;
  });
  // Also after a refusal, which may have ended a session. If a board does not answer, it will be told later.
  if (request.method !== 'GET') await tellBoards(options);
  if (!response.headers.getSetCookie().some(isForSession)) renewed.forEach((each) => response.headers.append('set-cookie', each));
  return response;
}

/** The whole server, for the requests that have passed the guard. */
export async function createApp(options: AppOptions): Promise<(request: Request) => Promise<Response>> {
  migrate(options.db, ORG_SCHEMA);
  await ensureIdentity(options.db);
  return async (request) => {
    let path = '';
    try {
      const found = match(request.method, new URL(request.url).pathname);
      path = found.route.path;
      return await respond(options, found, request);
    } catch (error) {
      if (error instanceof Refused) return refusal(error);
      // Its message could contain names or texts, which must not end up in the logs (F2-297).
      console.error('[Pocket Kanban]', request.method, path, error instanceof Error ? error.name : typeof error);
      return failure();
    }
  };
}
