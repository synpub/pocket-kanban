import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../../src/model/ids';
import { WORK } from '../../src/sync/protocol';
import { SERVER_LIMITS } from '../core/limits';
import { COSTS, Pace, PACE } from '../core/pace';
import { migrate, ORG_SCHEMA } from '../core/schema';
import { newOrg, openBoard, ORIGIN, send, type Browser, type TestOrg } from './helpers';
import { memoryDb } from './memory-db';
import type { Socket } from './world';

/** What a person, or a program, could do to the others on purpose or by accident. */
const DAY = 24 * 3_600_000;
let org: TestOrg;
let writer: Socket;
let col: string;
let card: string;

const shaOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const stream = (...parts: readonly Uint8Array[]): ReadableStream<Uint8Array> => new ReadableStream({ start(controller) { parts.forEach((part) => controller.enqueue(part)); controller.close(); } });
const put = (bytes: Uint8Array): Promise<void> => org.server.world.keeper.put(shaOf(bytes), org.writerId, bytes.length, stream(bytes));
const fileOp = (bytes: Uint8Array, over: object = {}) => ({ t: 'file.add', card, id: newId(), name: 'notes.txt', mime: 'text/plain', size: bytes.length, sha: shaOf(bytes), ...over });
const uses = (): number => org.server.world.filesDb.all('SELECT sha FROM uses').length;
const give = (user: string, rights: string | null) => org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${user}`, { rights });
const ticketFor = async (browser: Browser): Promise<string> => (await browser.ok('POST', `/api/boards/${org.alpha}/ticket`)).ticket;

beforeEach(async () => {
  org = await newOrg();
  writer = await openBoard(org, org.writer, org.alpha);
  [col, card] = [newId(), newId()];
  await send(writer, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, title: 'First', pos: 'a0' });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a message', () => {
  it('cannot ask for more work than what a full board needs', async () => {
    const reader = await openBoard(org, org.reader, org.alpha);
    reader.take();
    await writer.tell(`{"t":"send","batches":[{"id":"${newId()}","kind":"do","ops":[${'0,'.repeat(WORK)}0]}]}`);
    expect(writer.code).toBe(4010);
    const other = await openBoard(org, org.writer, org.alpha);
    await send(other, ...Array.from({ length: WORK / 100 + 1 }, () => fileOp(randomBytes(4))));
    expect(other.code).toBe(4010);
    expect(reader.take()).toEqual([]);
  });

  it('has a price: who asks for too much has to wait', async () => {
    const reader = await openBoard(org, org.reader, org.alpha);
    let hellos = 0;
    for (; reader.isOpen; hellos += 1) await reader.tell({ t: 'hello', v: 1, generation: null, after: 0, pending: [] });
    expect(reader.code).toBe(1013);
    expect(hellos).toBeLessThanOrEqual(PACE.burst / COSTS.hello);
    expect(writer.isOpen).toBe(true);
    const page = () => org.reader.call('GET', `/api/boards/${org.alpha}/history?count=1`);
    let answer = await page();
    for (let n = 0; n < PACE.burst / COSTS.history; n += 1) answer = await page();
    expect(answer.error).toMatchObject({ code: 'too-many-attempts', retryAfter: 1 });
    org.server.now += 1_000;
    expect((await page()).status).toBe(200);
  });

  it('counts the changes, however small: each of them writes on the disk', async () => {
    const change = () => ({ id: newId(), kind: 'do', ops: [{ t: 'board.set', name: 'x' }] }) as const;
    let batches = 0;
    for (; writer.isOpen; batches += 100) await writer.tell({ t: 'send', batches: Array.from({ length: 100 }, change) });
    expect(writer.code).toBe(1013);
    expect(batches).toBeLessThanOrEqual(PACE.burst / COSTS.batch + 100);
  });

  it('is forgotten as time goes by', () => {
    let now = 0;
    const pace = new Pace(() => now);
    expect(pace.allows('a', PACE.burst)).toBe(true);
    expect(pace.allows('a', 1)).toBe(false);
    expect(pace.allows('b', 1)).toBe(true);
    now += 10;
    expect(pace.allows('a', 1)).toBe(true);
    for (let n = 0; n < 2_000; n += 1) pace.allows(`${n}`, 1);
    now += 1_000_000;
    expect(pace.allows('a', PACE.burst)).toBe(true);
  });
});

describe('a board that is too big for the memory', () => {
  it('waits for something to be deleted forever', async () => {
    const old = newId();
    await send(writer, { t: 'card.add', id: old, col, title: 'Old', pos: 'a1', desc: 'x'.repeat(5_000) }, { t: 'card.archive', id: old });
    org.server.world.space = { ...org.server.world.space, characters: 4_000 };
    org.server.world.restart(org.alpha);
    expect((await send(writer, { t: 'card.set', id: card, title: 'More' })).answer).toMatchObject([{ why: 'full' }]);
    expect((await send(writer, { t: 'card.purge', id: old })).answer).toMatchObject([{ t: 'news' }]);
    expect((await send(writer, { t: 'card.set', id: card, title: 'More' })).answer).toMatchObject([{ t: 'news' }]);
  });

  it('keeps count of what is added, without reading it again', async () => {
    org.server.world.space = { ...org.server.world.space, characters: 6_000 };
    org.server.world.restart(org.alpha);
    expect((await send(writer, { t: 'card.set', id: card, desc: 'x'.repeat(6_000) })).answer).toMatchObject([{ t: 'news' }]);
    expect((await send(writer, { t: 'card.set', id: card, title: 'More' })).answer).toMatchObject([{ why: 'full' }]);
  });

  it('does not refuse for good what depends on something that has to wait', async () => {
    org.server.world.space = { ...org.server.world.space, bytes: 1 };
    org.server.world.restart(org.alpha);
    writer.take();
    const [added, add, archive, purge] = [newId(), newId(), newId(), newId()];
    await writer.tell({ t: 'send', batches: [
      { id: add, kind: 'do', ops: [{ t: 'card.add', id: added, col, title: 'New', pos: 'a5' }] },
      { id: archive, kind: 'do', ops: [{ t: 'card.archive', id: added }] }, { id: purge, kind: 'do', ops: [{ t: 'card.purge', id: added }] },
    ] });
    expect(writer.take()).toEqual([add, archive, purge].map((batch) => ({ t: 'nothing', batch, why: 'full' })));
  });

  it('can be freed also if nothing is archived yet', async () => {
    org.server.world.space = { ...org.server.world.space, bytes: 1 };
    org.server.world.restart(org.alpha);
    expect((await send(writer, { t: 'card.archive', id: card })).answer).toMatchObject([{ t: 'news' }]);
    expect((await send(writer, { t: 'card.restore', id: card })).answer).toMatchObject([{ why: 'full' }]);
    expect((await send(writer, { t: 'card.purge', id: card })).answer).toMatchObject([{ t: 'news' }]);
    expect((await send(writer, { t: 'col.archive', id: col })).answer).toMatchObject([{ t: 'news' }]);
  });

  it('can be deleted also if it cannot be read', async () => {
    const { world } = org.server;
    const { db } = world.home(org.alpha);
    await put(new Uint8Array(3));
    await send(writer, fileOp(new Uint8Array(3)));
    db.all("UPDATE blocks SET text = '{'");
    world.restart(org.alpha);
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
    expect(uses()).toBe(0);
  });
});

describe('access', () => {
  it('lasts a day for a connection, and then the session must still be open', async () => {
    const reader = await openBoard(org, org.reader, org.alpha);
    reader.take();
    org.server.now += DAY;
    await send(writer, { t: 'card.set', id: card, title: 'Late' });
    expect(writer.code).toBe(1012);
    const fresh = await openBoard(org, org.writer, org.alpha);
    await send(fresh, { t: 'card.set', id: card, title: 'In time' });
    expect(reader.take()).toEqual([]);
    expect(reader.code).toBe(1012);
    org.server.now += 31 * DAY;
    expect((await org.reader.call('POST', `/api/boards/${org.alpha}/ticket`)).error?.code).toBe('signed-out');
  });

  it('ends at once, also if the board cannot write it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { world } = org.server;
    const { db } = world.home(org.alpha);
    const admin = await openBoard(org, org.admin, org.alpha);
    const reader = await openBoard(org, org.reader, org.alpha);
    const ticket = await ticketFor(org.writer);
    db.all("CREATE TRIGGER broken BEFORE INSERT ON meta BEGIN SELECT RAISE(ABORT, 'disk'); END");
    await give(org.writerId, null);
    expect([writer.code, reader.code, admin.code]).toEqual([4003, 1011, 1011]);
    expect(world.connect(org.alpha, ticket)).toBeNull();
    // Until it can, nobody gets in: it does not know who may.
    expect((await org.reader.call('POST', `/api/boards/${org.alpha}/ticket`)).error).toBeDefined();
    db.all('DROP TRIGGER broken');
    await org.server.wake();
    expect(await ticketFor(org.reader)).toBeDefined();
    expect((await org.writer.call('POST', `/api/boards/${org.alpha}/ticket`)).error?.code).toBe('not-found');
  });

  it('is not given to a session that has just ended', async () => {
    const { board } = org.server.world.home(org.alpha);
    const { viewer: { user, session } } = writer;
    await org.writer.ok('POST', '/api/sign-out');
    expect(() => board.ticket({ user, session })).toThrow('signed-out');
  });

  it('is for a reasonable number of connections and tickets for each person', async () => {
    const { world } = org.server;
    const first = await ticketFor(org.writer);
    for (let n = 1; n < SERVER_LIMITS.connections; n += 1) expect(world.connect(org.alpha, await ticketFor(org.writer))).not.toBeNull();
    expect(world.connect(org.alpha, await ticketFor(org.writer))).toBeNull();
    expect(world.connect(org.alpha, await ticketFor(org.reader))).not.toBeNull();
    for (let n = 0; n < SERVER_LIMITS.connections; n += 1) await ticketFor(org.writer);
    writer.close(1000);
    expect(world.connect(org.alpha, first)).toBeNull();
    expect(world.connect(org.alpha, await ticketFor(org.writer))).not.toBeNull();
  });

  it('to a deleted board does not come back with news that were on their way', async () => {
    const { db, board } = org.server.world.home(org.alpha);
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    board.tell(org.alpha, { version: 99, start: { by: org.adminId, name: 'Alpha', description: '', color: null }, people: [{ id: org.adminId, name: 'Anna Rossi', nickname: 'anna', rights: 'admin' }], erased: [], ended: [] });
    expect(db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
  });
});

describe('a new name', () => {
  it('is told only to the boards where that person is, and only if it is new', async () => {
    const told = vi.spyOn(org.server.world.boards, 'tell');
    await org.writer.ok('PATCH', '/api/me', {});
    await org.writer.ok('PATCH', '/api/me', { firstName: 'Walter' });
    expect(told).not.toHaveBeenCalled();
    await org.writer.ok('PATCH', '/api/me', { firstName: 'Wally' });
    expect(told.mock.calls.map(([board]) => board)).toEqual([org.alpha]);
    await org.admin.ok('PATCH', '/api/me', { firstName: 'Anne' });
    expect(told).toHaveBeenCalledTimes(3);
  });

  it('cannot be chosen again and again', async () => {
    const change = (n: number) => org.writer.call('PATCH', '/api/me', { firstName: `Walter ${n}` });
    for (let n = 0; n < PACE.burst / COSTS.profile; n += 1) expect((await change(n)).status).toBe(200);
    expect((await change(100)).error?.code).toBe('too-many-attempts');
  });
});

it('the boards from before the nicknames have to be told them', () => {
  const db = memoryDb();
  migrate(db, ORG_SCHEMA.slice(0, 6));
  db.all("INSERT INTO users (id, first_name, last_name, nickname, password, role, created_at) VALUES ('u', 'Anna', 'Rossi', 'anna', 'x', 'admin', 1)");
  db.all("INSERT INTO boards (id, name, description, created_at, created_by, version, told) VALUES ('b', 'Home', '', 1, 'u', 3, 3)");
  migrate(db, ORG_SCHEMA);
  migrate(db, ORG_SCHEMA);
  expect(db.all('SELECT version, told FROM boards')).toEqual([{ version: 4, told: 3 }]);
});

describe('a batch', () => {
  it('is known also after a restart and many others', async () => {
    const batch = { id: newId(), kind: 'do' as const, ops: [{ t: 'card.set' as const, id: card, title: 'Old' }] };
    await writer.tell({ t: 'send', batches: [batch] });
    org.server.world.restart(org.alpha);
    for (let n = 0; n < 350; n += 1) await send(writer, { t: 'card.set', id: card, title: `Title ${n}` });
    await writer.tell({ t: 'send', batches: [batch] });
    expect(writer.take()).toEqual([{ t: 'nothing', batch: batch.id }]);
  });

  it('about many cards stays in the history of those that are left', async () => {
    const cards = Array.from({ length: 60 }, () => newId());
    await send(writer, ...cards.map((id, n) => ({ t: 'card.add', id, col, title: `Card ${n}`, pos: `b${String(n).padStart(2, '0')}V` })));
    await send(writer, ...cards.slice(0, 15).flatMap((id) => [{ t: 'card.archive', id }, { t: 'card.purge', id }]));
    expect((await org.reader.ok('GET', `/api/boards/${org.alpha}/history?card=${cards[30]}`)).rows).toHaveLength(1);
  });
});

it('the history is given in pages that are not too heavy', async () => {
  const text = 'x'.repeat(4_000);
  for (let n = 0; n < 4; n += 1) await send(writer, ...Array.from({ length: 120 }, (): object => ({ t: 'comment.add', card, id: newId(), text })));
  let next: number | null = null;
  const sizes: number[] = [];
  do {
    const page: { rows: unknown[]; next: number | null } = await org.reader.ok('GET', `/api/boards/${org.alpha}/history?count=50${next === null ? '' : `&before=${next}`}`);
    sizes.push(page.rows.length);
    next = page.next;
  } while (next !== null);
  expect(sizes.length).toBeGreaterThan(1);
  // None is missing, and none is there twice.
  expect(sizes.reduce((sum, size) => sum + size)).toBe(org.server.world.home(org.alpha).db.all('SELECT DISTINCT seq FROM log').length);
});

describe('a file', () => {
  const [one, two] = [new Uint8Array([1]), new Uint8Array([2])];

  /** Two files that are to be released, since their card was deleted forever. */
  async function twoToRelease(): Promise<void> {
    await put(one);
    await put(two);
    await send(writer, fileOp(one), fileOp(two));
    await send(writer, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    card = newId();
    await send(writer, { t: 'card.add', id: card, col, title: 'Second', pos: 'a0' });
  }

  it('that comes back while it was being released stays', async () => {
    const { world } = org.server;
    await twoToRelease();
    let change: Promise<unknown> | null = null;
    world.pause = async () => {
      world.pause = null;
      await put(two);
      change = send(writer, fileOp(two));
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    };
    await world.wake(org.alpha);
    expect(await change).toMatchObject({ answer: [{ t: 'news' }] });
    expect(world.filesDb.all('SELECT sha FROM uses')).toEqual([{ sha: shaOf(two) }]);
    expect(await world.keeper.get(shaOf(two), org.alpha)).not.toBeNull();
  });

  it('that is about to be added is neither released nor forgotten', async () => {
    const { world } = org.server;
    const admin = await openBoard(org, org.admin, org.alpha);
    const old = newId();
    await send(admin, { t: 'card.add', id: old, col, title: 'Old', pos: 'a5' }, { t: 'card.archive', id: old });
    await put(one);
    await put(two);
    let asked = 0;
    world.pause = async () => {
      asked += 1;
      await world.wake(org.alpha);
      if (asked === 2) await send(admin, { t: 'card.purge', id: old });
    };
    const { answer } = await send(writer, fileOp(one), fileOp(two));
    world.pause = null;
    expect(answer.at(-1)).toMatchObject({ t: 'news', rows: [{ ops: [{}, {}] }] });
    expect(uses()).toBe(2);
  });

  it('is not left behind by a board that is deleted while it is being added', async () => {
    const { world } = org.server;
    await put(one);
    await put(two);
    let removed: Promise<unknown> | null = null;
    // The files are slow to answer: the second one could be claimed while the first is being released.
    world.pause = async () => {
      const isFirst = !removed;
      removed ??= org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
      await new Promise((resolve) => { setTimeout(resolve, isFirst ? 5 : 20); });
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await send(writer, fileOp(one), fileOp(two));
    await removed;
    expect(writer.isOpen).toBe(false);
    expect(uses()).toBe(0);
    expect(world.home(org.alpha).db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
  });

  it('must be as long as it says, also when the board has it already', async () => {
    await put(one);
    await send(writer, fileOp(one));
    expect((await send(writer, fileOp(one, { size: 5 }))).answer).toMatchObject([{ refused: [{ why: 'no-content' }] }]);
    expect((await send(writer, fileOp(one))).answer).toMatchObject([{ t: 'news' }]);
  });

  it('that takes too long to arrive is not kept in half', async () => {
    const { world } = org.server;
    const bytes = randomBytes(4_000_000);
    let go: () => void = () => {};
    const slow = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(bytes.subarray(0, 2_000_000));
        await new Promise<void>((resolve) => { go = resolve; });
        controller.enqueue(bytes.subarray(2_000_000));
        controller.close();
      },
    });
    const sent = world.keeper.put(shaOf(bytes), org.writerId, bytes.length, slow).catch((error: Error) => error.message);
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    org.server.now += 2 * 3_600_000;
    await world.keeper.wake();
    go();
    expect(await sent).toBe('unavailable');
    expect(world.filesDb.all('SELECT n FROM parts')).toEqual([]);
    await put(bytes);
    await send(writer, fileOp(bytes));
    const { content } = (await world.keeper.get(shaOf(bytes), org.alpha))!;
    expect(shaOf(new Uint8Array(await new Response(content as BodyInit).arrayBuffer()))).toBe(shaOf(bytes));
  });

  it('takes its place before it arrives, and gives it back if it does not', async () => {
    const { world, db, serve } = org.server;
    const bytes = Array.from({ length: 3 }, () => randomBytes(1_000));
    db.all("INSERT INTO file_space (object, bytes, here) VALUES ('x', ?, 0)", SERVER_LIMITS.filesSpace - 1_500);
    const statuses = await Promise.all(bytes.map(async (each) => (await serve(new Request(`${ORIGIN}/api/boards/${org.alpha}/files/${shaOf(each)}`, {
      method: 'PUT', body: each as BodyInit, headers: { cookie: org.writer.cookie!, origin: ORIGIN, 'content-length': '1000' },
    }))).status));
    expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(1);
    expect(world.filesDb.all('SELECT content FROM arriving')).toEqual([]);
    await put(randomBytes(10));
    expect(db.all<{ bytes: number }>("SELECT bytes FROM file_space WHERE object = 'files'")[0]!.bytes).toBeLessThanOrEqual(1_010);
  });

  it('is one of a few at a time, for each person', async () => {
    const { keeper } = org.server.world;
    const never = () => new ReadableStream<Uint8Array>();
    for (let n = 0; n < SERVER_LIMITS.uploads; n += 1) void keeper.put('a'.repeat(64), org.writerId, 10, never());
    await expect(put(one)).rejects.toThrow('unavailable');
    await keeper.put(shaOf(one), org.readerId, 1, stream(one));
  });

  it('of a board that is deleted is released with all the others, in one go', async () => {
    const files = Array.from({ length: 30 }, () => randomBytes(8));
    for (const file of files) await put(file);
    await send(writer, ...files.map((file) => fileOp(file)));
    const released = vi.spyOn(org.server.world.files, 'release');
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect(released).toHaveBeenCalledTimes(1);
    expect(uses()).toBe(0);
  });
});

