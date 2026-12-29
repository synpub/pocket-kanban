import { LIMITS } from '../model/limits';
import { bearerOf, waysOf } from '../org/credentials';
import { readAtMost, readJson } from '../org/read';
import { PERSON_HEADER, readHistoryPage } from './protocol';
import { FileRefused, Unreachable, type Remote, type Trouble, type Wire, type WireEvents } from './remote';

/** In bytes. A page of the history can have an action that touches the whole board. */
const LONGEST = 50_000_000;

interface Problem { readonly code: string }

async function problemOf(response: Response): Promise<Problem | null> {
  try {
    const { error } = await readJson(response, LONGEST) as { error?: Problem };
    return typeof error?.code === 'string' ? error : null;
  } catch {
    return null;
  }
}

const ENDED: Readonly<Record<string, Trouble>> = { 'signed-out': 'signed-out', 'not-found': 'ended', 'not-allowed': 'ended' };

/** Cloudflare answers by itself, with a page, when the limit of the day is reached. */
const troubleOf = (status: number, problem: Problem | null): Trouble =>
  (problem ? ENDED[problem.code] ?? 'server' : status === 429 ? 'daily-limit' : 'server');

const hex = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export interface RemoteOptions {
  /** The address of the server. */
  readonly origin: string;
  readonly board: string;
  /** Who is using it: for the server it must be the one who is signed in. */
  readonly user: string;
  /** The secret of an extension. The web app has a cookie instead. */
  readonly session?: string;
  readonly fetch?: typeof fetch;
}

type Init = Omit<RequestInit, 'headers'> & { readonly headers?: Readonly<Record<string, string>> };

/** The requests under a path of the server, in the name of a person. */
function requests(path: string, { user, session, fetch: request = (...args) => fetch(...args) }: Omit<RemoteOptions, 'origin' | 'board'>) {
  async function call(address: string, init: Init = {}): Promise<Response> {
    try {
      return await request(path + address, { cache: 'no-store', ...waysOf(session), ...init, headers: { ...init.headers, [PERSON_HEADER]: user, ...bearerOf(session) } });
    } catch {
      throw new Unreachable('offline');
    }
  }

  async function data(address: string, init?: Init): Promise<unknown> {
    const response = await call(address, init);
    if (!response.ok) throw new Unreachable(troubleOf(response.status, await problemOf(response)), response.status);
    return await readJson(response, LONGEST).then((answer) => (answer as { data: unknown }).data, () => { throw new Unreachable('server'); });
  }

  /** With a ticket, that is given at the address `asking`. */
  async function connect(asking: string, { onText, onClose }: WireEvents): Promise<Wire> {
    const { ticket } = await data(asking, { method: 'POST' }) as { ticket: string };
    const socket = new WebSocket(`${path.replace(/^http/, 'ws')}/connect?ticket=${encodeURIComponent(ticket)}`);
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onclose = () => reject(new Unreachable('server'));
    });
    socket.onmessage = ({ data: text }) => onText(String(text));
    socket.onclose = ({ code }) => onClose(code);
    return { send: (text) => socket.send(text), close: () => socket.close() };
  }

  return { call, data, connect };
}

/** Where the server says that there is something new for the person (F2-283). */
export function remoteLine({ origin, ...options }: Omit<RemoteOptions, 'board'>): Pick<Remote, 'connect'> {
  const { connect } = requests(`${origin}/api/me`, options);
  return { connect: (events) => connect('/line', events) };
}

export function remoteBoard({ origin, board, ...options }: RemoteOptions): Remote {
  const { call, data, connect } = requests(`${origin}/api/boards/${board}`, options);

  return {
    connect: (events) => connect('/ticket', events),

    async upload(sha, content) {
      const response = await call(`/files/${sha}`, { method: 'PUT', body: content, headers: { 'content-type': 'application/octet-stream' } });
      if (response.ok) return;
      const problem = await problemOf(response);
      if (problem?.code === 'files-full' || problem?.code === 'too-large') throw new FileRefused(problem.code);
      // The rights were reduced meanwhile, or the file here is damaged: the change goes on alone, and the server says why it cannot be done.
      if (problem?.code === 'not-allowed' || problem?.code === 'wrong-content') return;
      throw new Unreachable(troubleOf(response.status, problem), response.status);
    },

    async download(sha) {
      const response = await call(`/files/${sha}`);
      if (!response.ok) {
        const problem = await problemOf(response);
        if (problem?.code === 'not-found') return null;
        throw new Unreachable(troubleOf(response.status, problem), response.status);
      }
      let content: Uint8Array<ArrayBuffer> | null;
      try {
        content = await readAtMost(response, LIMITS.fileSize);
      } catch {
        throw new Unreachable('offline');
      }
      // Whatever arrives is not trusted because of where it comes from (F2-276).
      if (!content || hex(await crypto.subtle.digest('SHA-256', content)) !== sha) throw new Unreachable('server');
      return new Blob([content]);
    },

    async history(before, count, card) {
      const query = new URLSearchParams({ count: String(count), ...(before === null ? {} : { before: String(before) }), ...(card === undefined ? {} : { card }) });
      const page = readHistoryPage(await data(`/history?${query}`));
      // It always goes towards the beginning: otherwise it would never end.
      if (!page || (before !== null && page.next !== null && page.next >= before)) throw new Unreachable('outdated');
      return page;
    },
  };
}
