import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { PROTOCOL } from '../../src/sync/protocol';
import { Browser, PASSWORD } from '../../server/tests/helpers';
import { Container, CONTAINER_IMAGE, KEY, operator, startLocal, type Target } from '../../server/tests/target';
import { Backup } from '../backup/read';
import { restoreBackup } from '../backup/restore';
import { writeBackup } from '../backup/write';
import { ServerClient } from '../client';
import { FakeTerminal } from './fakes';

/** What the image of the server promises (F2-229), besides the tests of the runtime: see server/tests/target.ts. */
const browserOf = ({ origin, fetch }: Target): Browser => new Browser({
  serve: async (request) => fetch(request.url, { method: request.method, headers: [...request.headers], ...(request.method === 'GET' ? {} : { body: Buffer.from(await request.arrayBuffer()) }) }),
}, undefined, origin);
const signIn = async (target: Target): Promise<Browser> => {
  const browser = browserOf(target);
  await browser.ok('POST', '/api/sign-in', { nickname: 'anna', password: PASSWORD });
  return browser;
};
const content = randomBytes(700_000);
const sha = createHash('sha256').update(content).digest('hex');
const fileOf = (target: Target, browser: Browser, board: string, body?: Uint8Array): Promise<Response> => target.fetch(`${target.origin}/api/boards/${board}/files/${sha}`, {
  method: body ? 'PUT' : 'GET', headers: { cookie: browser.cookie!, ...(body ? { origin: target.origin } : {}) }, ...(body ? { body } : {}),
});

async function work(target: Target): Promise<string> {
  const anna = browserOf(target);
  const { token } = (await anna.call('POST', '/api/operator/setup-token', undefined, operator)).data;
  await anna.ok('POST', '/api/setup', { token, firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD, org: { name: 'Acme', description: '' } });
  const { id: board } = await anna.ok('POST', '/api/boards', { name: 'Alpha' });
  expect((await fileOf(target, anna, board, content)).status).toBe(200);
  const { ticket } = await anna.ok('POST', `/api/boards/${board}/ticket`);
  const socket = new WebSocket(`${target.origin.replace('http', 'ws')}/api/boards/${board}/connect?ticket=${ticket}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const saved = new Promise<void>((resolve) => { socket.onmessage = ({ data }) => { if (JSON.parse(String(data)).t === 'news') resolve(); }; });
  const [col, card] = [newId(), newId()];
  socket.send(JSON.stringify({ t: 'hello', v: PROTOCOL, generation: null, after: 0, pending: [] }));
  socket.send(JSON.stringify({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [
    { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, title: 'With a file', pos: 'a0' },
    { t: 'file.add', card, id: newId(), name: 'data.bin', mime: 'application/octet-stream', size: content.length, sha },
  ] }] }));
  await saved;
  socket.close();
  return board;
}

const historyOf = async (browser: Browser, board: string) => (await browser.ok('GET', `/api/boards/${board}/history?count=50`)).rows;
async function check(target: Target, board: string): Promise<unknown> {
  const anna = await signIn(target);
  expect(await anna.ok('GET', '/api/boards')).toMatchObject([{ id: board, name: 'Alpha' }]);
  expect(createHash('sha256').update(Buffer.from(await (await fileOf(target, anna, board)).arrayBuffer())).digest('hex')).toBe(sha);
  return historyOf(anna, board);
}

describe.skipIf(!CONTAINER_IMAGE)('the server in a container', () => {
  let folder: string;
  let container: Container;
  let cloudflare: Target;
  const open: Target[] = [];
  const opened = async <T extends Target>(starting: Promise<T>): Promise<T> => { const target = await starting; open.push(target); return target; };
  const client = ({ origin }: Target): ServerClient => new ServerClient(origin, KEY);

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'pocket-kanban-container-'));
    [container, cloudflare] = await Promise.all([opened(Container.start()), opened(startLocal())]);
  });
  afterAll(async () => {
    await Promise.all(open.map((target) => target.close()));
    await rm(folder, { recursive: true, force: true });
  });

  async function move(from: Target, to: Target, name: string): Promise<void> {
    await writeBackup(client(from), join(folder, name), new FakeTerminal(), Date.now());
    const backup = await Backup.open(join(folder, name));
    try { await restoreBackup(client(to), backup, new FakeTerminal()); } finally { await backup.close(); }
  }

  it('takes a backup from Cloudflare to Docker, keeps it after a restart, and gives it back with nothing missing', async () => {
    const board = await work(cloudflare);
    const before = await check(cloudflare, board);
    expect(before).not.toEqual([]);
    await move(cloudflare, container, 'one.tar');
    expect(await check(container, board)).toEqual(before);
    await container.restart();
    expect(await check(container, board)).toEqual(before);
    const other = await opened(startLocal());
    await move(container, other, 'two.tar');
    expect(await check(other, board)).toEqual(before);
  }, 60_000);

  it('answers for the address of its settings only, and refuses what has travelled without HTTPS', async () => {
    const behind = await opened(Container.start({ address: 'https://kanban.example.com' }));
    const post = (headers: Record<string, string>) => behind.fetch(`${behind.origin}/api/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ nickname: 'anna', password: PASSWORD }) }).then(async (response) => (await response.json() as { error: { code: string } }).error.code);
    expect(await post({ origin: 'https://kanban.example.com', 'x-forwarded-proto': 'http' })).toBe('not-secure');
    expect(await post({ origin: behind.origin })).toBe('wrong-origin');
    expect(await post({ origin: 'https://kanban.example.com', 'x-forwarded-proto': 'https' })).toBe('wrong-sign-in');
  });
});
