import { Refused } from '../core/refused';
import type { FileStore } from '../core/files/ports';
import { answer, refusal } from './answer';

const FILE = /^\/api\/boards\/([A-Za-z0-9]{16})\/files\/([0-9a-f]{64})$/;

/** Whatever it is, it must never be shown as a page of this site (F2-277). */
const HEADERS = {
  'content-type': 'application/octet-stream',
  'content-disposition': 'attachment',
  'content-security-policy': "sandbox; default-src 'none'",
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

/** Cookies of the answer of the Org go to the browser too: the session may have been renewed. */
function withCookies(response: Response, from: Response): Response {
  from.headers.getSetCookie().forEach((cookie) => response.headers.append('set-cookie', cookie));
  return response;
}

async function handle(request: Request, board: string, sha: string, user: string, store: FileStore): Promise<Response> {
  if (request.method === 'PUT') {
    // The Org has checked that it is there.
    await store.put(sha, user, Number(request.headers.get('content-length')), request.body as ReadableStream<Uint8Array> | null ?? new ReadableStream({ start: (controller) => controller.close() }));
    return answer(null);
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
  const allowed = await org(new Request(request.url, { method: request.method, headers: request.headers }));
  if (!allowed.ok) return allowed;
  const { data } = await allowed.json() as { data: { user: string } };
  try {
    return withCookies(await handle(request, board, sha, data.user, store), allowed);
  } catch (error) {
    if (error instanceof Refused) return withCookies(refusal(error), allowed);
    throw error;
  }
}
