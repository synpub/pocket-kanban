import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../http/app';
import { guard } from '../http/guard';
import type { Db, Hasher } from '../core/ports';

export const ORIGIN = 'https://kanban.example';
export const OPERATOR = 'the-key-of-the-operator';
export const PASSWORD = 'plum-Tractor-42';

export function memoryDb(): Db {
  const db = new DatabaseSync(':memory:');
  const all = <T>(sql: string, ...params: readonly (string | number | null)[]): readonly T[] => db.prepare(sql).all(...params) as T[];
  const transaction = <T>(work: () => T): T => {
    db.exec('BEGIN');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  return { all, transaction };
}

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
  now: number;
}

export async function newServer(): Promise<TestServer> {
  const db = memoryDb();
  const hasher = new FakeHasher();
  const server = { db, hasher, now: Date.UTC(2027, 0, 1), serve: async (request: Request): Promise<Response> => guard(request) ?? handle(request) };
  const handle = await createApp({ db, hasher, now: () => server.now, operatorKey: OPERATOR, version: '2.0.0', addressOf });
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

export async function newOrg(): Promise<TestOrg> {
  const server = await newServer();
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
