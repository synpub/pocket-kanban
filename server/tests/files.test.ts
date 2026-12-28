import { createHash, randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { Browser, newOrg, openBoard, ORIGIN, PASSWORD, send, type TestOrg } from './helpers';
import type { Socket } from './world';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let org: TestOrg;
let writer: Socket;
let card: string;
const content = new TextEncoder().encode('The content of a file');
const shaOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const sha = shaOf(content);

interface Upload { readonly browser?: Browser; readonly board?: string; readonly as?: string; readonly headers?: Record<string, string> }
const request = (method: string, browser: Browser, board: string, name: string, more: RequestInit = {}, headers: Record<string, string> = {}): Promise<Response> =>
  org.server.serve(new Request(`${ORIGIN}/api/boards/${board}/files/${name}`, { method, ...more, headers: { cookie: browser.cookie!, ...(method === 'GET' ? {} : { origin: ORIGIN }), ...headers } }));
const put = async (bytes: Uint8Array = content, { browser = org.writer, board = org.alpha, as = shaOf(bytes), headers = {} }: Upload = {}): Promise<string> => {
  const response = await request('PUT', browser, board, as, { body: bytes as BodyInit }, { 'content-length': String(bytes.length), ...headers });
  return response.ok ? 'ok' : ((await response.json()) as { error: { code: string } }).error.code;
};
const get = (browser: Browser = org.reader, board = org.alpha, name = sha): Promise<Response> => request('GET', browser, board, name);
const fileOp = (over: object = {}) => ({ t: 'file.add', card, id: newId(), name: 'notes.txt', mime: 'text/plain', size: content.length, sha, ...over });
const kept = (): number => org.server.world.filesDb.all('SELECT sha FROM files').length;
const parts = (): number => org.server.world.filesDb.all('SELECT n FROM parts').length;

async function addCard(socket: Socket): Promise<string> {
  const [col, id] = [newId(), newId()];
  await send(socket, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id, col, title: 'First', pos: 'a0' });
  return id;
}

beforeEach(async () => {
  org = await newOrg();
  writer = await openBoard(org, org.writer, org.alpha);
  card = await addCard(writer);
});

describe('a file', () => {
  it('is sent first, and then can be read by who can see the board', async () => {
    expect((await send(writer, fileOp())).answer).toMatchObject([{ t: 'nothing', refused: [{ why: 'no-content' }] }]);
    expect(await put()).toBe('ok');
    expect((await get()).status).toBe(404);
    expect((await send(writer, fileOp())).answer).toMatchObject([{ t: 'news' }]);
    const response = await get();
    expect(await response.text()).toBe('The content of a file');
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-length': String(content.length),
    });
    expect((await get(org.other)).status).toBe(404);
    expect((await get(new Browser(org.server))).status).toBe(401);
    expect((await get(org.admin, org.beta)).status).toBe(404);
  });

  it('may have many parts, or nothing inside', async () => {
    const big = randomBytes(4_000_000);
    const empty = new Uint8Array();
    for (const bytes of [big, empty]) {
      expect(await put(bytes)).toBe('ok');
      expect((await send(writer, fileOp({ sha: shaOf(bytes), size: bytes.length }))).answer).toMatchObject([{ t: 'news' }]);
      expect(shaOf(new Uint8Array(await (await get(org.reader, org.alpha, shaOf(bytes))).arrayBuffer()))).toBe(shaOf(bytes));
    }
    expect(parts()).toBe(3);
  });

  it('is refused if it is not what it says, too long, or from who can only read, and leaves nothing', async () => {
    expect(await put(content, { as: 'b'.repeat(64) })).toBe('wrong-content');
    expect(await put(content, { headers: { 'content-length': '26000000' } })).toBe('too-large');
    expect(await put(new Uint8Array(25 * 1024 ** 2 + 1), { headers: { 'content-length': '10' } })).toBe('too-large');
    expect(await put(content, { browser: org.reader })).toBe('not-allowed');
    expect(await put(content, { browser: org.other })).toBe('not-found');
    expect([kept(), parts()]).toEqual([0, 0]);
    expect((await send(writer, fileOp({ size: 5 }))).answer).toMatchObject([{ refused: [{ why: 'no-content' }] }]);
  });

  it('must say how long it is', async () => {
    const response = await request('PUT', org.writer, org.alpha, sha, { body: content as BodyInit });
    expect(await response.json()).toMatchObject({ error: { code: 'invalid', field: 'content-length' } });
  });

  it('with the wrong size on the card is refused', async () => {
    await put();
    expect((await send(writer, fileOp({ size: 5 }))).answer).toMatchObject([{ refused: [{ why: 'no-content' }] }]);
  });

  it('cannot be taken by who only knows its hash', async () => {
    await put(content, { browser: org.admin, board: org.beta });
    const beta = await openBoard(org, org.admin, org.beta);
    const other = await addCard(beta);
    expect((await send(beta, { ...fileOp(), card: other })).answer).toMatchObject([{ t: 'news' }]);
    expect((await send(writer, fileOp())).answer).toMatchObject([{ refused: [{ why: 'no-content' }] }]);
    expect((await get(org.writer)).status).toBe(404);
  });

  it('is kept once, also if two boards have it', async () => {
    await put(content, { browser: org.admin, board: org.beta });
    await put();
    expect([kept(), parts()]).toEqual([1, 1]);
    expect(org.server.db.all('SELECT bytes FROM file_space')).toEqual([{ bytes: content.length }]);
  });

  it('no longer fits when the space is over', async () => {
    org.server.db.all("INSERT INTO file_space (object, bytes, here) VALUES ('x', ?, 0)", 3 * 1024 ** 3 - 5);
    expect(await put()).toBe('files-full');
  });

  it('is refused for now, if the files do not answer, and nothing else is lost', async () => {
    await put();
    org.server.world.down.files = true;
    const { consoleError } = { consoleError: console.error };
    console.error = () => {};
    await send(writer, fileOp());
    console.error = consoleError;
    expect(writer.code).toBe(1011);
    org.server.world.down.files = false;
    expect((await send(await openBoard(org, org.writer, org.alpha), fileOp())).answer).toMatchObject([{ t: 'news' }]);
  });
});

/** What the platform does as time goes by. */
async function pass(time: number): Promise<void> {
  const { server } = org;
  const until = server.now + time;
  for (;;) {
    const { world } = server;
    const next = [...[...world.homes].flatMap(([id, { wakeAt }]) => (wakeAt === null ? [] : [{ at: wakeAt, run: () => world.wake(id) }])),
      ...(world.filesWakeAt === null ? [] : [{ at: world.filesWakeAt, run: () => { world.filesWakeAt = null; return world.keeper.wake(); } }])].sort((a, b) => a.at - b.at)[0];
    if (!next || next.at > until) break;
    server.now = Math.max(server.now, next.at);
    await next.run();
  }
  server.now = until;
  // A connection lasts a day, and a session thirty.
  if (writer.isOpen && writer.viewer.until <= server.now) {
    await org.writer.ok('POST', '/api/sign-in', { nickname: 'walter', password: PASSWORD });
    writer = await openBoard(org, org.writer, org.alpha);
  }
  writer.take();
}

describe('the content of a file', () => {
  it('that was never used is deleted after a day', async () => {
    await put();
    await pass(23 * HOUR);
    expect(kept()).toBe(1);
    await pass(2 * HOUR);
    expect([kept(), parts()]).toEqual([0, 0]);
    expect(org.server.db.all('SELECT bytes FROM file_space')).toEqual([{ bytes: 0 }]);
  });

  it('that is on a card stays, and after it is removed it can come back for 30 days', async () => {
    await put();
    const file = fileOp();
    await send(writer, file);
    await pass(100 * DAY);
    expect(kept()).toBe(1);
    const removed = await send(writer, { t: 'file.remove', card, id: file.id });
    await pass(29 * DAY);
    await writer.tell({ t: 'send', batches: [{ id: newId(), kind: 'undo', target: removed.batch }] });
    expect(writer.take().at(-1)).toMatchObject({ t: 'news' });
    await pass(100 * DAY);
    expect(kept()).toBe(1);
  });

  it('that was removed is deleted after 30 days, and then it cannot come back', async () => {
    await put();
    const file = fileOp();
    await send(writer, file);
    const removed = await send(writer, { t: 'file.remove', card, id: file.id });
    await pass(32 * DAY);
    expect(kept()).toBe(0);
    await writer.tell({ t: 'send', batches: [{ id: newId(), kind: 'undo', target: removed.batch }] });
    expect(writer.take().at(-1)).toMatchObject({ t: 'nothing', why: 'file-gone' });
  });

  it('on a card that is deleted forever goes away the next day, unless another one has it', async () => {
    await put();
    await send(writer, fileOp());
    const other = await addCard(writer);
    await send(writer, { ...fileOp(), card: other });
    await send(writer, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await pass(2 * DAY);
    expect(kept()).toBe(1);
    await send(writer, { t: 'card.archive', id: other }, { t: 'card.purge', id: other });
    await pass(2 * DAY);
    expect(kept()).toBe(0);
  });

  it('of a deleted board goes away, if no other board has it', async () => {
    await put();
    await send(writer, fileOp());
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    await pass(2 * DAY);
    expect(kept()).toBe(0);
  });

  it('that was claimed for an op that was then refused is released', async () => {
    await put();
    await send(writer, { ...fileOp(), card: newId() });
    await pass(3 * DAY);
    expect(kept()).toBe(0);
  });

  it('is released later, if the files do not answer', async () => {
    await put();
    const file = fileOp();
    await send(writer, file);
    await send(writer, { t: 'file.remove', card, id: file.id });
    org.server.world.down.files = true;
    await pass(30 * DAY + HOUR);
    expect(kept()).toBe(1);
    org.server.world.down.files = false;
    await pass(2 * DAY);
    expect(kept()).toBe(0);
  });

  it('that stopped halfway is deleted', async () => {
    const { keeper, filesDb } = org.server.world;
    void keeper.put(sha, org.writerId, 3_000_000, new ReadableStream({ start: (controller) => controller.enqueue(new Uint8Array(2_000_000)) }));
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(filesDb.all('SELECT n FROM parts')).toHaveLength(1);
    await pass(2 * HOUR);
    expect(filesDb.all('SELECT n FROM parts')).toEqual([]);
  });
});
