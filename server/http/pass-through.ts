import { Refused } from '../core/refused';
import { streamOf, type Bytes } from '../core/streams';
import { answer, refusal } from './answer';

/** Cookies of the answer of the Org go to the browser too: the session may have been renewed. */
function withCookies(response: Response, from: Response): Response {
  from.headers.getSetCookie().forEach((cookie) => response.headers.append('set-cookie', cookie));
  return response;
}

export const contentOf = (request: Request): Bytes => request.body as Bytes | null ?? streamOf([]);

/**
 * For what is too long for the Org, and goes straight to where it is kept, or back. First the Org, that is not given the
 * content, says whether it can, and who is asking.
 */
export async function passThrough(request: Request, org: (request: Request) => Promise<Response>, work: (user: string) => Promise<unknown>): Promise<Response> {
  const allowed = await org(new Request(request.url, { method: request.method, headers: request.headers }));
  if (!allowed.ok) return allowed;
  const { data } = await allowed.json() as { data: { user: string } };
  try {
    const result = await work(data.user);
    return withCookies(result instanceof Response ? result : answer(result ?? null), allowed);
  } catch (error) {
    if (error instanceof Refused) return withCookies(refusal(error), allowed);
    throw error;
  }
}
