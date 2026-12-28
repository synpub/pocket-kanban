import { Refused } from '../core/refused';
import type { FileStore } from '../core/files/ports';
import { contentOf, passThrough } from './pass-through';

/** On a board, or on one that is being copied here (F2-245). */
const FILE = /^\/api\/(?:boards|copies)\/([A-Za-z0-9]{16})\/files\/([0-9a-f]{64})$/;

/** Whatever it is, it must never be shown as a page of this site (F2-277). */
const HEADERS = {
  'content-type': 'application/octet-stream',
  'content-disposition': 'attachment',
  'content-security-policy': "sandbox; default-src 'none'",
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

async function handle(request: Request, board: string, sha: string, user: string, store: FileStore): Promise<Response | null> {
  if (request.method === 'PUT') {
    // The Org has checked that it is there.
    await store.put(sha, user, Number(request.headers.get('content-length')), contentOf(request));
    return null;
  }
  const file = await store.get(sha, board);
  if (!file) throw new Refused('not-found');
  return new Response(file.content as BodyInit, { headers: { ...HEADERS, 'content-length': String(file.size) } });
}

/**
 * The content of a file goes straight from the browser to where it is kept, or back. First the Org, that is not given
 * the content, says whether it can. Null if the request is about something else.
 */
export async function serveFile(request: Request, org: (request: Request) => Promise<Response>, store: FileStore): Promise<Response | null> {
  const [, board, sha] = FILE.exec(new URL(request.url).pathname) ?? [];
  if (!board || !sha || !['GET', 'PUT'].includes(request.method)) return null;
  return passThrough(request, org, (user) => handle(request, board, sha, user, store));
}
