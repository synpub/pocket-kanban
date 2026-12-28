import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createTestHarness } from 'wrangler';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { newId } from '../../src/model/ids';
import { PROTOCOL, readFromServer, type FromClient, type FromServer } from '../../src/sync/protocol';
import { Browser, OPERATOR, operator, PASSWORD, secretOf } from './helpers';

/** Boards, connections and files in Cloudflare's local runtime. */
const harness = createTestHarness({
  root: join(import.meta.dirname, '..'),
  workers: [{ configPath: './wrangler.jsonc', secrets: { OPERATOR_KEY: OPERATOR } }],
});
let origin = '';
const serve = async (request: Request): Promise<Response> => {
  const { url, method, headers } = request;
  const body = method === 'GET' ? {} : { body: Buffer.from(await request.arrayBuffer()) };
  return await harness.fetch(url, { method, headers: [...headers], ...body }) as unknown as Response;
};
const newBrowser = (): Browser => new Browser({ serve }, undefined, origin);

class Client {
  readonly messages: FromServer[] = [];
  code: number | null = null;
  private wake: () => void = () => {};
  private constructor(readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => {
      this.messages.push(readFromServer(String(data))!);
      this.wake();
    });
    socket.addEventListener('close', ({ code }) => {
      this.code = code;
      this.wake();
    });
  }
  static async open(browser: Browser, board: string): Promise<Client> {
    const { ticket } = await browser.ok('POST', `/api/boards/${board}/ticket`);
    const socket = new WebSocket(`${origin.replace('http', 'ws')}/api/boards/${board}/connect?ticket=${ticket}`);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    return new Client(socket);
  }
  send(message: FromClient): void { this.socket.send(JSON.stringify(message)); }
  async until<T>(find: () => T | null | undefined | false): Promise<T> {
    const late = setTimeout(() => this.socket.close(), 5_000);
    for (;;) {
      const found = find();
      if (found) {
        clearTimeout(late);
        return found;
      }
      if (this.code !== null) throw new Error(`Closed with ${this.code}, after ${JSON.stringify(this.messages).slice(0, 500)}`);
      await new Promise<void>((resolve) => { this.wake = resolve; });
    }
  }
  next(type: FromServer['t']): Promise<FromServer> { return this.until(() => this.messages.find(({ t }) => t === type)); }
}

let admin: Browser;
let luca: Browser;
let lucaId: string;
let board: string;
beforeAll(async () => {
  origin = (await harness.listen()).url.origin;
  admin = newBrowser();
  const { token } = (await admin.call('POST', '/api/operator/setup-token', undefined, operator)).data;
  const anna = { firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD };
  await admin.ok('POST', '/api/setup', { token, ...anna, org: { name: 'Acme', description: '' } });
  board = (await admin.ok('POST', '/api/boards', { name: 'Alpha' })).id;
  const { link } = await admin.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'user', boards: [{ id: board, rights: 'edit' }] });
  luca = newBrowser();
  lucaId = (await luca.ok('POST', '/api/invitations/accept', { secret: secretOf(link), ...anna, firstName: 'Luca', nickname: 'luca' })).id;
});
afterAll(async () => { await harness.close(); });

const hello: FromClient = { t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [] };
const file = (path: string, method: string, body?: Uint8Array): Promise<Response> => serve(new Request(origin + path, {
  method, headers: { cookie: luca.cookie!, ...(method === 'GET' ? {} : { origin }) }, ...(body ? { body: body as BodyInit } : {}),
}));

it('takes a change from one browser to the other, and closes the board to who loses it', async () => {
  const [one, two] = [await Client.open(admin, board), await Client.open(luca, board)];
  one.send(hello);
  two.send(hello);
  await one.next('part');
  await two.next('part');
  const col = newId();
  one.send({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [{ t: 'col.add', id: col, name: 'To do', pos: 'a0' }] }] });
  expect(await two.next('news')).toMatchObject({ rows: [{ ops: [{ op: { t: 'col.add', id: col } }] }] });

  await admin.ok('PATCH', `/api/boards/${board}`, { name: 'Renamed' });
  await two.until(() => two.messages.filter(({ t }) => t === 'news').length === 2);
  expect(await luca.ok('GET', '/api/boards')).toMatchObject([{ name: 'Renamed' }]);
  expect((await luca.ok('GET', `/api/boards/${board}/history?count=1`)).rows).toMatchObject([{ entries: [{ op: { t: 'board.set', name: 'Renamed' } }] }]);

  two.socket.send('ping');
  await admin.ok('PUT', `/api/boards/${board}/people/${lucaId}`, { rights: null });
  await two.until(() => two.code);
  expect(two.code).toBe(4003);
  await admin.ok('PUT', `/api/boards/${board}/people/${lucaId}`, { rights: 'edit' });
  one.socket.close();
});

it('keeps a file of many parts, and gives it back only through a board', async () => {
  const content = randomBytes(5_000_000);
  const sha = createHash('sha256').update(content).digest('hex');
  const path = `/api/boards/${board}/files/${sha}`;
  expect((await file(path, 'PUT', content)).status).toBe(200);
  expect((await file(path, 'GET')).status).toBe(404);
  expect(await (await file(path.replace(sha, 'a'.repeat(64)), 'PUT', content)).json()).toMatchObject({ error: { code: 'wrong-content' } });

  const client = await Client.open(luca, board);
  const [col, card] = [newId(), newId()];
  client.send({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [
    { t: 'col.add', id: col, name: 'Files', pos: 'a1' }, { t: 'card.add', id: card, col, title: 'With a file', pos: 'a0' },
    { t: 'file.add', card, id: newId(), name: 'data.bin', mime: 'application/octet-stream', size: content.length, sha },
  ] } as never] });
  const news = await client.next('news');
  expect(news).toMatchObject({ rows: [{ ops: [{}, {}, { op: { t: 'file.add' } }] }] });
  const response = await file(path, 'GET');
  expect(response.headers.get('content-disposition')).toBe('attachment');
  expect(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')).toBe(sha);
  client.socket.close();
});

it('rings to who has something to know, whatever board they have open', async () => {
  const { ticket } = await luca.ok('POST', '/api/me/line');
  const line = new WebSocket(`${origin.replace('http', 'ws')}/api/me/connect?ticket=${ticket}`);
  const heard: string[] = [];
  let closed: number | null = null;
  line.addEventListener('message', ({ data }) => heard.push(String(data)));
  line.addEventListener('close', ({ code }) => { closed = code; });
  await new Promise((resolve, reject) => { line.onopen = resolve; line.onerror = reject; });
  line.send('ping');
  await vi.waitFor(() => expect(heard).toEqual(['pong']));

  const client = await Client.open(admin, board);
  const [col, card] = [newId(), newId()];
  client.send({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [
    { t: 'col.add', id: col, name: 'To tell', pos: 'a2' }, { t: 'card.add', id: card, col, title: 'Call', pos: 'a0' }, { t: 'card.assign', id: card, person: lucaId, on: true },
  ] }] });
  await vi.waitFor(() => expect(heard).toEqual(['pong', 'news']), 5_000);
  expect(await luca.ok('GET', '/api/me/notices/unread')).toMatchObject({ unread: 1, latest: [{ board, card, kind: 'assigned', title: 'Call', author: 'Anna Rossi' }] });
  expect(await luca.ok('POST', '/api/me/notices/read', { board, card })).toEqual({ unread: 0, latest: [] });
  await vi.waitFor(() => expect(heard).toHaveLength(3), 5_000);
  client.socket.close();

  expect((await luca.ok('GET', '/api/push')).key).toMatch(/^[\w-]{87}$/);
  // The session of the line is over: so is the line.
  const again = newBrowser();
  await again.ok('POST', '/api/sign-in', { nickname: 'luca', password: PASSWORD });
  const second = new WebSocket(`${origin.replace('http', 'ws')}/api/me/connect?ticket=${(await again.ok('POST', '/api/me/line')).ticket}`);
  const over = new Promise<number>((resolve) => { second.addEventListener('close', ({ code }) => resolve(code)); });
  await new Promise((resolve) => { second.onopen = resolve; });
  await again.ok('POST', '/api/sign-out');
  expect(await over).toBe(4001);
  expect(closed).toBeNull();
  // There is nothing to say on it.
  line.send('hello');
  await vi.waitFor(() => expect(closed).toBe(1008), 5_000);
});

it('refuses a connection without a good ticket', async () => {
  const response = await serve(new Request(`${origin}/api/boards/${board}/connect?ticket=no`));
  expect(response.status).toBe(404);
  await expect(new Promise((resolve, reject) => {
    const socket = new WebSocket(`${origin.replace('http', 'ws')}/api/boards/${board}/connect?ticket=no`);
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('refused'));
  })).rejects.toThrow('refused');
});

it('deletes a board, and closes it to who is there', async () => {
  const { id } = await admin.ok('POST', '/api/boards', { name: 'Short' });
  const client = await Client.open(admin, id);
  client.send(hello);
  await client.next('part');
  await admin.ok('DELETE', `/api/boards/${id}`, { name: 'Short' });
  await client.until(() => client.code);
  expect(client.code).toBe(4004);
});
