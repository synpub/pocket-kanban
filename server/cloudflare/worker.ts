import { failure, overLimit } from '../http/answer';
import { serveCopy } from '../http/copies';
import { serveFile } from '../http/files';
import { guard } from '../http/guard';
import { serveOperator, type OperatorServices } from '../http/operator';
import { backupBoardsOn, copiesOn } from './board';
import { orgOf, type Env } from './env';
import { operatorFilesOn, storeOn } from './files';
import { dataOf, isOverLimit, type Reply } from './rpc';

export { Board } from './board';
export { Files } from './files';
export { Hash } from './hash';
export { Org } from './org';

const CONNECT = /^\/api\/boards\/([A-Za-z0-9]{16})\/connect$/;
const TICKET = /^[\w-]{43}$/;

const forOperator = (env: Env): OperatorServices => ({
  operatorKey: env.OPERATOR_KEY || null,
  org: {
    backUp: async () => dataOf(await orgOf(env).backUp()),
    mustBeEmpty: async () => dataOf(await orgOf(env).mustBeEmpty() as Reply<void>),
    restore: async (backup, content) => dataOf(await orgOf(env).restore(backup, content) as Reply<void>),
  },
  boards: backupBoardsOn(env),
  files: operatorFilesOn(env),
});

async function route(request: Request, env: Env): Promise<Response> {
  // The connections go to the board itself, which has given the ticket: the Org has nothing to do with them.
  const { pathname, searchParams } = new URL(request.url);
  const board = CONNECT.exec(pathname)?.[1];
  if (board && request.method === 'GET' && TICKET.test(searchParams.get('ticket') ?? '')) return env.BOARD.get(env.BOARD.idFromName(board)).fetch(request);
  const org = (each: Request): Promise<Response> => orgOf(env).fetch(each);
  return await serveOperator(request, forOperator(env)) ?? await serveFile(request, org, storeOn(env.FILES))
    ?? await serveCopy(request, org, copiesOn(env)) ?? org(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return guard(request) ?? await route(request, env);
    } catch (error) {
      if (isOverLimit(error)) return overLimit();
      console.error('[Pocket Kanban]', request.method, error instanceof Error ? error.name : typeof error);
      return failure();
    }
  },
} satisfies ExportedHandler<Env>;
