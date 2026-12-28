import { createApp } from '../http/app';
import { guard } from '../http/guard';
import { hear } from '../core/hearing';
import { sendPushes } from '../core/push';
import { tellBoards } from '../core/telling';
import { Pace } from '../core/pace';
import type { Db, Hasher } from '../core/ports';
import { copyBoard } from '../core/boards';
import { setBoardSpace, setFileSpace } from '../core/space';
import type { Places } from '../core/files/place';
import { DEFAULT_FILES, type FileSettings } from '../core/files/settings';
import { serveCopy } from '../http/copies';
import { serveFile } from '../http/files';
import { serveOperator } from '../http/operator';
import { backUpOrg, mustBeEmpty, restoreOrg } from '../core/backup/org';
import { TestLines } from './lines';
import { memoryDb } from './memory-db';
import { World, type Socket } from './world';
import { newId } from '../../src/model/ids';
import type { Op } from '../../src/model/schema';
import { PROTOCOL, type FromServer, type Hello } from '../../src/sync/protocol';

export const ORIGIN = 'https://kanban.example';
export const OPERATOR = 'the-key-of-the-operator';
export const PASSWORD = 'plum-Tractor-42';

/** As slow as nothing: the real one is tried in runtime.test.ts. */
export class FakeHasher implements Hasher {
  readonly verified: (string | null)[] = [];
  /** What happens elsewhere while a password is being hashed. */
  meanwhile: () => void | Promise<void> = () => {};

  async hash(password: string): Promise<string> {
    await this.meanwhile();
    return `hash of ${password}`;
  }

  async verify(password: string, hash: string | null): Promise<boolean> {
    this.verified.push(hash);
    await this.meanwhile();
    return hash === `hash of ${password}`;
  }
}

export const addressOf = (request: Request): string => request.headers.get('cf-connecting-ip')!;

export interface Answer {
  readonly status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the tests look inside freely
  readonly data: any;
  readonly error: { code: string; field?: string; retryAfter?: number } | undefined;
  readonly headers: Headers;
}

export interface TestServer {
  readonly db: Db;
  readonly hasher: FakeHasher;
  readonly serve: (request: Request) => Promise<Response>;
  /** The boards and the files, each with its own database. */
  readonly world: World;
  /** What was asked to happen later, for the Org. */
  readonly wake: () => Promise<void>;
  /** The first time it asked for, or null. */
  wakeAt: number | null;
  readonly lines: TestLines;
  /** What the push services receive, and what they answer. */
  readonly pushed: { readonly endpoint: string; readonly headers: Readonly<Record<string, string>> }[];
  pushStatus: number | null;
  now: number;
}

export async function newServer({ files = DEFAULT_FILES, places }: { readonly files?: Pick<FileSettings, 'place' | 'limit'>; readonly places?: Places } = {}): Promise<TestServer> {
  const db = memoryDb();
  const hasher = new FakeHasher();
  const world = new World(() => server.now, {
    copy: (board, copy) => copyBoard(db, board, copy),
    space: (object, space) => setFileSpace(db, files, object, space),
    boardSpace: (board, space) => setBoardSpace(db, board, space),
    hear: (board, news) => hear(services, board, news),
  }, places);
  const server: TestServer = {
    db, hasher, world, now: Date.UTC(2027, 0, 1), wakeAt: null, lines: new TestLines(() => server.now), pushed: [], pushStatus: 201,
    serve: async (request) => guard(request) ?? await serveOperator(request, forOperator) ?? await serveFile(request, handle, world.store) ?? await serveCopy(request, handle, world.copies) ?? handle(request),
    wake: async () => {
      server.wakeAt = null;
      await tellBoards(services);
      await sendPushes(services);
    },
  };
  const push = async (endpoint: string, headers: Readonly<Record<string, string>>): Promise<number> => {
    server.pushed.push({ endpoint, headers });
    if (server.pushStatus === null) throw new Error('It does not answer');
    return server.pushStatus;
  };
  const wakeAt = (time: number): void => { server.wakeAt = Math.min(server.wakeAt ?? time, time); };
  const services = { db, hasher, boards: world.boards, wakeAt, lines: server.lines, push, now: () => server.now, pace: new Pace(() => server.now), operatorKey: OPERATOR, version: '2.0.0', files };
  const forOperator = {
    ...world.operator, operatorKey: OPERATOR,
    org: {
      backUp: async () => JSON.stringify(backUpOrg(db)),
      mustBeEmpty: async () => mustBeEmpty(db),
      restore: (backup: string, content: ReadableStream<Uint8Array>) => restoreOrg(db, content, async (board) => (await world.operator.boards.progress(board, backup)).done),
    },
  };
  const handle = await createApp({ ...services, addressOf });
  return server;
}

/** A browser with its own cookies. */
export class Browser {
  /** The one of the session. */
  cookie: string | null = null;
  /** The one that says that somebody has already signed in from here. */
  device: string | null = null;

  constructor(private readonly server: Pick<TestServer, 'serve'>, private readonly address = '203.0.113.1', private readonly origin = ORIGIN) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const response = await this.server.serve(new Request(this.origin + path, {
      method,
      headers: {
        ...(method === 'GET' ? {} : { origin: this.origin }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: [this.device, this.cookie].filter(Boolean).join('; '),
        'cf-connecting-ip': this.address,
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    for (const set of response.headers.getSetCookie()) {
      const value = set.includes('Max-Age=0') ? null : set.split(';')[0]!;
      if (set.startsWith('__Host-pocket-kanban-device=')) this.device = value;
      else this.cookie = value;
    }
    const answer = await response.json() as { data?: unknown; error?: Answer['error'] };
    return { status: response.status, data: answer.data, error: answer.error, headers: response.headers };
  }

  /** The same, for what must work. */
  async ok(method: string, path: string, body?: unknown): Promise<Answer['data']> {
    const answer = await this.call(method, path, body);
    if (answer.error) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.error)}`);
    return answer.data;
  }
}

/** The extension, connected or not. As Chrome does, it says where it is from only when it changes something. */
export class Extension {
  secret: string | null = null;
  readonly origin: string;

  constructor(private readonly server: Pick<TestServer, 'serve'>, id = 'a'.repeat(32)) { this.origin = `chrome-extension://${id}`; }

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const response = await this.server.serve(new Request(ORIGIN + path, {
      method,
      headers: {
        ...(method === 'GET' ? {} : { origin: this.origin }), ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(this.secret ? { authorization: `Bearer ${this.secret}` } : {}), 'cf-connecting-ip': '203.0.113.1', ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    const answer = await response.json() as { data?: unknown; error?: Answer['error'] };
    return { status: response.status, data: answer.data, error: answer.error, headers: response.headers };
  }

  async ok(method: string, path: string, body?: unknown): Promise<Answer['data']> {
    const answer = await this.call(method, path, body);
    if (answer.error) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.error)}`);
    return answer.data;
  }

  /** Returns the person. */
  async connect(code: string): Promise<Answer['data']> {
    const { user, session } = await this.ok('POST', '/api/connect', { secret: secretOf(code) });
    this.secret = session;
    return user;
  }
}

export const operator = { authorization: `Bearer ${OPERATOR}` };
export const secretOf = (link: string): string => link.split('#')[1]!;

export async function setupToken(server: TestServer): Promise<string> {
  return (await new Browser(server).call('POST', '/api/operator/setup-token', undefined, operator)).data.token;
}

const person = (firstName: string) => ({ firstName, lastName: 'Rossi', nickname: firstName.toLowerCase(), password: PASSWORD });

export async function signUpAdmin(server: TestServer): Promise<Browser> {
  const browser = new Browser(server);
  await browser.ok('POST', '/api/setup', { token: await setupToken(server), ...person('Anna'), org: { name: 'Acme', description: 'We make things' } });
  return browser;
}

export async function join(server: TestServer, admin: Browser, firstName: string, access: object = { role: 'user', boards: [] }): Promise<{ browser: Browser; id: string }> {
  const { link } = await admin.ok('POST', '/api/invitations', { firstName, lastName: 'Rossi', ...access });
  const browser = new Browser(server);
  const me = await browser.ok('POST', '/api/invitations/accept', { secret: secretOf(link), ...person(firstName) });
  return { browser, id: me.id };
}

export interface TestOrg {
  readonly server: TestServer;
  readonly admin: Browser;
  readonly adminId: string;
  /** Can edit alpha. */
  readonly writer: Browser;
  readonly writerId: string;
  /** Can only read alpha. */
  readonly reader: Browser;
  readonly readerId: string;
  /** Has no board. */
  readonly other: Browser;
  readonly otherId: string;
  readonly alpha: string;
  readonly beta: string;
}

export async function newOrg(options?: Parameters<typeof newServer>[0]): Promise<TestOrg> {
  const server = await newServer(options);
  const admin = await signUpAdmin(server);
  const adminId = (await admin.ok('GET', '/api/me')).id;
  const alpha = (await admin.ok('POST', '/api/boards', { name: 'Alpha', description: 'First' })).id;
  server.now += 1;
  const beta = (await admin.ok('POST', '/api/boards', { name: 'Beta' })).id;
  const writer = await join(server, admin, 'Walter', { role: 'user', boards: [{ id: alpha, rights: 'edit' }] });
  const reader = await join(server, admin, 'Rita', { role: 'user', boards: [{ id: alpha, rights: 'read' }] });
  const other = await join(server, admin, 'Olga');
  return {
    server, admin, adminId, alpha, beta,
    writer: writer.browser, writerId: writer.id, reader: reader.browser, readerId: reader.id, other: other.browser, otherId: other.id,
  };
}

/** Opens a board, as the web app does, and says hello. */
export async function openBoard({ server }: Pick<TestOrg, 'server'>, browser: Browser, board: string, hello: Partial<Hello> = {}): Promise<Socket> {
  const { ticket } = await browser.ok('POST', `/api/boards/${board}/ticket`);
  const socket = server.world.connect(board, ticket)!;
  await socket.tell({ t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [], ...hello });
  return socket;
}

/** Makes a change, and gives back its ID and what the server says to who made it. */
export async function send(socket: Socket, ...ops: readonly object[]): Promise<{ readonly batch: string; readonly answer: readonly FromServer[] }> {
  const batch = newId();
  socket.take();
  await socket.tell({ t: 'send', batches: [{ id: batch, kind: 'do', ops: ops as readonly Op[] }] });
  return { batch, answer: socket.take() };
}

export async function step(socket: Socket, kind: 'undo' | 'redo', target: string): Promise<{ readonly batch: string; readonly answer: readonly FromServer[] }> {
  const batch = newId();
  socket.take();
  await socket.tell({ t: 'send', batches: [{ id: batch, kind, target }] });
  return { batch, answer: socket.take() };
}
