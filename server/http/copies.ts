import type { CopyProgress } from '../core/incoming/incoming';
import type { Bytes } from '../core/streams';
import { contentOf, passThrough } from './pass-through';

/** The boards, for what is copied there from the browser of an admin (F2-245). */
export interface Copies {
  addLog(board: string, owner: string, content: Bytes): Promise<CopyProgress>;
  finish(board: string, owner: string, content: Bytes): Promise<void>;
}

const COPY = /^\/api\/copies\/([A-Za-z0-9]{16})(\/log)?$/;

/** The history of a board, and then the board itself. Null if the request is about something else. */
export async function serveCopy(request: Request, org: (request: Request) => Promise<Response>, copies: Copies): Promise<Response | null> {
  const [, board, log] = COPY.exec(new URL(request.url).pathname) ?? [];
  if (!board || request.method !== (log ? 'POST' : 'PUT')) return null;
  return passThrough(request, org, async (user) => {
    if (!log) return copies.finish(board, user, contentOf(request));
    const { last, done } = await copies.addLog(board, user, contentOf(request));
    return { last, done };
  });
}
