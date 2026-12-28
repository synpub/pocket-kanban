import * as v from 'valibot';
import { LIMITS } from '../../src/model/limits';
import type { LogPage, RestoreProgress } from '../core/backup/board';
import type { KeptIn, Moved } from '../core/files/keeper';
import type { StoredFile } from '../core/files/ports';
import { IDS, parseInput } from '../core/input';
import { Refused } from '../core/refused';
import { streamOf, type Bytes } from '../core/streams';
import { answer, refusal } from './answer';
import { checkKey } from './key';

/**
 * What the CLI can do that people cannot, whatever their role: saving everything, and putting it back. Each part of the
 * server does its own, and the contents only pass through here: on some platforms there is very little time for them.
 */
export interface OperatorServices {
  readonly operatorKey: string | null;
  readonly org: {
    backUp(): Promise<string>;
    /** Refused if somebody is already using the server. */
    mustBeEmpty(): Promise<void>;
    restore(backup: string, content: Bytes): Promise<void>;
  };
  readonly boards: {
    log(board: string, after: number): Promise<LogPage>;
    rest(board: string, since: number): Promise<Bytes>;
    progress(board: string, backup: string): Promise<RestoreProgress>;
    restoreLog(board: string, backup: string, content: Bytes): Promise<RestoreProgress>;
    restore(board: string, backup: string, content: Bytes): Promise<void>;
  };
  readonly files: {
    get(sha: string, board: string): Promise<StoredFile | null>;
    /** All those that are here. */
    list(): Promise<readonly string[]>;
    /** From a backup: nobody has sent it, but the board needs it. */
    restore(sha: string, board: string, length: number, content: Bytes): Promise<void>;
    keptIn(): Promise<Storage>;
    /** Those whose name begins with this digit: each group goes on by itself. */
    move(digit: string, after: string, count: number): Promise<Moved>;
    /** Writes something where new files go, reads it and deletes it. It fails if it cannot. */
    tryPlace(): Promise<void>;
  };
}

/** Where the files are (F2-272). */
export interface Storage {
  /** Where new ones go. */
  readonly current: string;
  readonly places: readonly KeptIn[];
}

/** How many files are moved at each request: the calls that can be made in one are limited. */
const MOVED = 10;
/** Where the log was when a page of it was read. */
export const SEQ_HEADER = 'x-pocket-kanban-seq';

const number = v.optional(v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number)), '0');
const QUERIES = {
  after: v.strictObject({ after: number }),
  since: v.strictObject({ since: number }),
  move: v.strictObject({ digit: v.pipe(v.string(), v.regex(/^[0-9a-f]$/)), after: v.optional(v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{64})?$/)), '') }),
  /** An ID made with the backup: what is left halfway can only go on with the same one. */
  backup: v.strictObject({ backup: v.pipe(v.string(), v.regex(/^[\w-]{20,60}$/)) }),
};

interface Call { readonly request: Request; readonly services: OperatorServices; readonly query: Readonly<Record<string, string>>; readonly board: string; readonly sha: string }

const bodyOf = ({ request }: Call): Bytes => request.body as Bytes | null ?? streamOf([]);
const contentOf = (content: Bytes, more: Readonly<Record<string, string>> = {}): Response =>
  new Response(content as BodyInit, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...more } });

function lengthOf({ request: { headers } }: Call): number {
  const length = headers.get('content-length') ?? '';
  if (!/^\d{1,15}$/.test(length)) throw new Refused('invalid', { field: 'content-length' });
  if (Number(length) > LIMITS.fileSize) throw new Refused('too-large');
  return Number(length);
}

/** Which backup, on a server that nobody uses yet. */
async function restoring({ services: { org }, query }: Call): Promise<string> {
  const { backup } = parseInput(QUERIES.backup, query);
  await org.mustBeEmpty();
  return backup;
}

/** To restore: for each board its files, its log, and the rest; then the Org. Each step can be repeated. */
const ROUTES: Readonly<Record<string, (call: Call) => Promise<unknown>>> = {
  'GET backup/org': async ({ services: { org } }) => contentOf(streamOf([await org.backUp()])),
  'GET backup/boards/:board': async ({ services: { boards }, board, query }) => contentOf(await boards.rest(board, parseInput(QUERIES.since, query).since)),
  'GET backup/boards/:board/log': async ({ services: { boards }, board, query }) => {
    const { seq, rows } = await boards.log(board, parseInput(QUERIES.after, query).after);
    return contentOf(rows, { [SEQ_HEADER]: String(seq) });
  },
  'GET backup/boards/:board/files/:sha': async ({ services: { files }, board, sha }) => {
    const file = await files.get(sha, board);
    if (!file) throw new Refused('not-found');
    return contentOf(file.content, { 'content-length': String(file.size) });
  },

  'GET storage': ({ services: { files } }) => files.keptIn(),
  'POST storage/try': ({ services: { files } }) => files.tryPlace(),
  'POST storage/move': ({ services: { files }, query }) => { const { digit, after } = parseInput(QUERIES.move, query); return files.move(digit, after, MOVED); },

  'GET restore/files': ({ services: { files } }) => files.list(),
  'GET restore/boards/:board': ({ services: { boards }, board, query }) => boards.progress(board, parseInput(QUERIES.backup, query).backup),
  'PUT restore/boards/:board/files/:sha': async (call) => {
    const { services: { files }, board, sha } = call;
    await restoring(call);
    await files.restore(sha, board, lengthOf(call), bodyOf(call));
  },
  'POST restore/boards/:board/log': async (call) => call.services.boards.restoreLog(call.board, await restoring(call), bodyOf(call)),
  'PUT restore/boards/:board': async (call) => call.services.boards.restore(call.board, await restoring(call), bodyOf(call)),
  'PUT restore/org': async (call) => call.services.org.restore(await restoring(call), bodyOf(call)),
};

export const OPERATOR_ROUTES = Object.keys(ROUTES);
const PATTERNS = Object.entries(ROUTES).map(([name, run]) => {
  const [method, path] = name.split(' ') as [string, string];
  return { method, run, pattern: new RegExp(`^/api/operator/${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) };
});

/** Null if the request is about something else. */
export async function serveOperator(request: Request, services: OperatorServices): Promise<Response | null> {
  const { pathname, searchParams } = new URL(request.url);
  const here = PATTERNS.flatMap(({ pattern, ...route }) => {
    const found = pattern.exec(pathname);
    return found ? [{ ...route, params: found.groups ?? {} }] : [];
  });
  if (!here.length) return null;
  try {
    checkKey(request, services.operatorKey);
    const route = here.find(({ method }) => method === request.method);
    if (!route) throw new Refused('wrong-method');
    const { board = '', sha = '' } = route.params;
    if ((board && !v.is(IDS.board, board)) || (sha && !v.is(IDS.sha, sha))) throw new Refused('not-found');
    const result = await route.run({ request, services, query: Object.fromEntries(searchParams), board, sha });
    return result instanceof Response ? result : answer(result);
  } catch (error) {
    if (error instanceof Refused) return refusal(error);
    throw error;
  }
}
