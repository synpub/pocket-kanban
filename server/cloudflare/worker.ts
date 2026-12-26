import { failure } from '../http/answer';
import { serveFile } from '../http/files';
import { guard } from '../http/guard';
import { orgOf, type Env } from './env';
import { storeOn } from './files';

export { Board } from './board';
export { Files } from './files';
export { Hash } from './hash';
export { Org } from './org';

const CONNECT = /^\/api\/boards\/([A-Za-z0-9]{16})\/connect$/;
const TICKET = /^[\w-]{43}$/;

async function route(request: Request, env: Env): Promise<Response> {
  // The connections go to the board itself, which has given the ticket: the Org has nothing to do with them.
  const { pathname, searchParams } = new URL(request.url);
  const board = CONNECT.exec(pathname)?.[1];
  if (board && request.method === 'GET' && TICKET.test(searchParams.get('ticket') ?? '')) return env.BOARD.get(env.BOARD.idFromName(board)).fetch(request);
  const org = (each: Request): Promise<Response> => orgOf(env).fetch(each);
  return await serveFile(request, org, storeOn(env.FILES)) ?? org(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return guard(request) ?? await route(request, env);
    } catch (error) {
      console.error('[Pocket Kanban]', request.method, error instanceof Error ? error.name : typeof error);
      return failure();
    }
  },
} satisfies ExportedHandler<Env>;
