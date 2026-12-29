import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { FileKeeper, type FileSpace } from '../core/files/keeper';
import { HERE, type Place } from '../core/files/place';
import { S3Place } from '../core/files/s3';
import { fileSettings, OUTSIDE_LIMIT } from '../core/files/settings';
import { HOUR, SERVER_LIMITS } from '../core/limits';
import type { Db } from '../core/ports';
import type { Bytes } from '../core/streams';
import { FakeS3 } from './fake-s3';
import { newOrg, OPERATOR, openBoard, ORIGIN, send } from './helpers';
import { memoryDb } from './memory-db';

const DAY = 24 * HOUR;
const BOARD = 'b'.repeat(16);
const USER = 'u:abcdefghijkl';
const shaOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const stream = (bytes: Uint8Array): Bytes => new ReadableStream({
  start(controller) {
    for (let from = 0; from < bytes.length; from += 60_000) controller.enqueue(new Uint8Array(bytes.subarray(from, from + 60_000)));
    controller.close();
  },
});
const read = async (content: Bytes): Promise<Buffer> => Buffer.from(await new Response(content as BodyInit).arrayBuffer());

let s3: FakeS3;
let db: Db;
let now: number;
let told: FileSpace | null;
let hasRoom: boolean;
/** The same database, as the server is after each deployment. */
const keeperWith = (current: string, outside: ReadonlyMap<string, Place> = new Map([[s3.settings.id, new S3Place(s3.settings)]])): FileKeeper =>
  new FileKeeper({ db, now: () => now, wakeAt: () => {}, tellSpace: async (space) => { told = space; return hasRoom; }, places: { current, outside } });
async function add(keeper: FileKeeper, bytes: Buffer): Promise<string> {
  await keeper.put(shaOf(bytes), USER, bytes.length, stream(bytes));
  expect(keeper.use(shaOf(bytes), BOARD, USER)).toEqual({ size: bytes.length });
  return shaOf(bytes);
}
const contentOf = async (keeper: FileKeeper, sha: string): Promise<string> => shaOf(await read((await keeper.get(sha, BOARD))!.content));
const parts = (): number => db.all('SELECT n FROM parts').length;

beforeEach(async () => {
  s3 = await new FakeS3().start();
  [db, now, told, hasRoom] = [memoryDb(), Date.UTC(2027, 0, 1), null, true];
});
afterEach(async () => { await s3.stop(); });

describe('a file kept outside', () => {
  it('is not taken for good because the storage has', async () => {
    // It accepts anything, before all of it has arrived.
    const careless = { put: async (...[, , , content]: Parameters<Place['put']>) => { await read(content).catch(() => null); } } as unknown as Place;
    const keeper = keeperWith('careless', new Map([['careless', careless]]));
    await expect(keeper.put(shaOf(randomBytes(9)), USER, 9, stream(randomBytes(9)))).rejects.toMatchObject({ code: 'wrong-content' });
    expect(keeper.list()).toEqual([]);
  });

  it('is written there, read from there, and deleted for good', async () => {
    const keeper = keeperWith('s3-test');
    const [bytes, empty] = [randomBytes(3_000_000), Buffer.alloc(0)];
    const sha = await add(keeper, bytes);
    expect(await contentOf(keeper, sha)).toBe(sha);
    expect(await contentOf(keeper, await add(keeper, empty))).toBe(shaOf(empty));
    expect([s3.stored.size, parts()]).toEqual([2, 0]);
    expect(told).toEqual({ files: bytes.length, here: 0 });
    keeper.release([sha, shaOf(empty)], BOARD);
    now += DAY + 1;
    await keeper.wake();
    expect(s3.stored.size).toBe(0);
    expect(keeper.list()).toEqual([]);
  });

  it('is refused if it is not what it says, and leaves nothing', async () => {
    const keeper = keeperWith('s3-test');
    const bytes = randomBytes(100_000);
    await expect(keeper.put(shaOf(randomBytes(3)), USER, bytes.length, stream(bytes))).rejects.toThrow('wrong-content');
    await expect(keeper.put(shaOf(bytes), USER, bytes.length + 1, stream(bytes))).rejects.toThrow('wrong-content');
    await expect(keeper.put(shaOf(bytes), USER, 10, stream(bytes))).rejects.toThrow('too-large');
    now += 1;
    await keeper.wake();
    expect(s3.stored.size).toBe(0);
    expect(db.all('SELECT * FROM arriving UNION ALL SELECT * FROM leaving')).toEqual([]);
  });

  it('cannot be spoiled by who sends something else with its name', async () => {
    const keeper = keeperWith('s3-test');
    const sha = await add(keeper, randomBytes(1_000));
    await expect(keeper.put(sha, 'u:somebodyelse', 1_000, stream(randomBytes(1_000)))).rejects.toThrow('wrong-content');
    expect(await contentOf(keeper, sha)).toBe(sha);
  });

  it('is deleted later, if the storage does not answer', async () => {
    const keeper = keeperWith('s3-test');
    const sha = await add(keeper, randomBytes(1_000));
    keeper.release([sha], BOARD);
    s3.problem = () => 503;
    now += DAY + 1;
    await keeper.wake();
    expect(s3.stored.size).toBe(1);
    s3.problem = null;
    now += HOUR + 1;
    await keeper.wake();
    expect(s3.stored.size).toBe(0);
  });

  it('is not said to be gone when the storage cannot be used', async () => {
    const sha = await add(keeperWith('s3-test'), randomBytes(1_000));
    await expect(keeperWith(HERE, new Map()).get(sha, BOARD)).rejects.toThrow('unavailable');
    s3.stored.clear();
    await expect(keeperWith('s3-test').get(sha, BOARD)).rejects.toThrow('unavailable');
  });
});

describe('moving the files', () => {
  const all = async (keeper: FileKeeper, count = 2): Promise<number> => {
    let moved = 0;
    for (let after: string | null = ''; after !== null;) {
      const done = await keeper.move(after, count);
      expect(done.broken).toEqual([]);
      moved += done.moved;
      after = done.next;
    }
    return moved;
  };

  it('takes them outside and back, and none is lost', async () => {
    const files = Array.from({ length: 5 }, (_, n) => randomBytes(500_000 * n));
    const inside = keeperWith(HERE);
    for (const bytes of files) await add(inside, bytes);
    const outside = keeperWith('s3-test');
    expect(await all(outside)).toBe(5);
    expect(outside.keptIn()).toEqual([{ place: 's3-test', files: 5, bytes: 5_000_000 }]);
    for (const bytes of files) expect(await contentOf(outside, shaOf(bytes))).toBe(shaOf(bytes));
    // Still there for a while, for who was reading them.
    expect(parts()).toBeGreaterThan(0);
    expect(told).toEqual({ files: 5_000_000, here: 5_000_000 });
    now += HOUR;
    await outside.wake();
    expect(parts()).toBe(0);
    expect(told).toEqual({ files: 5_000_000, here: 0 });
    const back = keeperWith(HERE);
    expect(await all(back)).toBe(5);
    now += HOUR;
    await back.wake();
    expect(s3.stored.size).toBe(0);
    for (const bytes of files) expect(await contentOf(back, shaOf(bytes))).toBe(shaOf(bytes));
  });

  it('does not stop who is reading one', async () => {
    const bytes = randomBytes(5_000_000);
    const inside = keeperWith(HERE);
    const sha = await add(inside, bytes);
    const reader = (await inside.get(sha, BOARD))!.content.getReader();
    const first = await reader.read();
    await all(keeperWith('s3-test'));
    const chunks = [first.value!];
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    expect(shaOf(Buffer.concat(chunks))).toBe(sha);
  });

  it('forgets the old one only if the new one can be read back as it was', async () => {
    const sha = await add(keeperWith(HERE), randomBytes(100_000));
    const real = new S3Place(s3.settings);
    const lies: Place = { put: (...args) => real.put(...args), get: async (name, length) => { await real.get(name); return stream(randomBytes(length)); }, delete: (name) => real.delete(name) };
    const keeper = keeperWith('s3-test', new Map([['s3-test', lies]]));
    await expect(keeper.move('', 10)).rejects.toThrow('unavailable');
    now += HOUR;
    await keeper.wake();
    expect(await contentOf(keeper, sha)).toBe(sha);
    expect([s3.stored.size, parts()]).toEqual([0, 1]);
  });

  it('can stop halfway, and go on', async () => {
    const inside = keeperWith(HERE);
    const shas = [];
    for (let n = 0; n < 4; n += 1) shas.push(await add(inside, randomBytes(1_000)));
    const outside = keeperWith('s3-test');
    let written = 0;
    s3.problem = (method) => (method === 'PUT' && (written += 1) > 2 ? 500 : null);
    await expect(outside.move('', 10)).rejects.toThrow('refused');
    expect(outside.keptIn().map(({ files }) => files)).toEqual([2, 2]);
    for (const sha of shas) expect(await contentOf(outside, sha)).toBe(sha);
    s3.problem = null;
    expect(await all(outside)).toBe(2);
    expect(outside.keptIn()).toMatchObject([{ place: 's3-test', files: 4 }]);
  });

  it('leaves where they are those that are broken, and says which', async () => {
    const inside = keeperWith(HERE);
    const shas = [await add(inside, randomBytes(1_000)), await add(inside, randomBytes(1_000))];
    db.all('UPDATE parts SET data = ? WHERE content = (SELECT content FROM files WHERE sha = ?)', randomBytes(1_000), shas[0]!);
    const { moved, broken } = await keeperWith('s3-test').move('', 10);
    expect([moved, broken]).toEqual([1, [shas[0]]]);
  });

  it('is not stopped by one that breaks off while it is read, but is by a new place that does not work', async () => {
    const keeper = keeperWith('s3-test');
    const shas = [await add(keeper, randomBytes(200_000)), await add(keeper, randomBytes(200_000))].sort();
    const real = new S3Place(s3.settings);
    const [{ content }] = db.all<{ content: string }>('SELECT content FROM files WHERE sha = ?', shas[0]!) as [{ content: string }];
    const breaksOff = (): Bytes => new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(10)); }, pull(controller) { controller.error(new Error('Gone')); } });
    const old: Place = { put: (...all) => real.put(...all), delete: (name) => real.delete(name), get: async (name) => (name === content ? breaksOff() : real.get(name)) };
    expect(await keeperWith(HERE, new Map([['s3-test', old]])).move('', 10)).toMatchObject({ moved: 1, broken: [shas[0]] });

    const full: Place = { put: async () => { throw new Error('Full'); }, delete: async () => {}, get: async () => null };
    const good = shas[1]!;
    await expect(keeperWith('full', new Map([['full', full]])).move('', 10)).rejects.toThrow('Full');
    expect(await contentOf(keeperWith(HERE), good)).toBe(good);
  });

  it('does not bring back what was deleted in the meantime', async () => {
    const inside = keeperWith(HERE);
    const sha = await add(inside, randomBytes(1_000));
    const real = new S3Place(s3.settings);
    const slow: Place = { put: async (...args) => { await real.put(...args); inside.release([sha], BOARD); now += DAY; db.all('UPDATE arriving SET at = ?', now); await inside.wake(); }, get: (name) => real.get(name), delete: (name) => real.delete(name) };
    await keeperWith('s3-test', new Map([['s3-test', slow]])).move('', 10);
    const keeper = keeperWith('s3-test');
    expect(keeper.list()).toEqual([]);
    now += HOUR;
    await keeper.wake();
    expect(s3.stored.size).toBe(0);
  });
});

describe('the limit outside', () => {
  const put = async (org: Awaited<ReturnType<typeof newOrg>>, bytes: Buffer): Promise<number> => (await org.server.serve(new Request(`${ORIGIN}/api/boards/${org.alpha}/files/${shaOf(bytes)}`, {
    method: 'PUT', headers: { origin: ORIGIN, cookie: org.writer.cookie!, 'content-length': String(bytes.length) }, body: new Uint8Array(bytes),
  }))).status;

  it('is its own, and does not count for the database', async () => {
    const org = await newOrg({ files: { place: 's3-test', limit: 5_000 }, places: { current: 's3-test', outside: new Map([['s3-test', new S3Place(s3.settings)]]) } });
    org.server.db.all("INSERT INTO file_space (object, bytes, here) VALUES ('x', 0, ?)", SERVER_LIMITS.serverSpace);
    expect(await put(org, randomBytes(4_000))).toBe(200);
    expect(await put(org, randomBytes(4_000))).toBe(409);
    expect((await org.admin.ok('GET', '/api/space')).files).toEqual({ used: 4_000, limit: 5_000 });
    await send(await openBoard(org, org.writer, org.alpha), { t: 'col.add', id: newId(), name: 'To do', pos: 'a0' });
  });

  it('is asked for and moved by the operator', async () => {
    const org = await newOrg({ places: { current: 's3-test', outside: new Map([['s3-test', new S3Place(s3.settings)]]) } });
    const ask = async (what: string) => {
      const [method, path] = what.split(' ') as [string, string];
      const response = await org.server.serve(new Request(`${ORIGIN}/api/operator/${path}`, { method, headers: { authorization: `Bearer ${OPERATOR}` } }));
      return await response.json() as { data?: unknown; error?: { code: string } };
    };
    await put(org, randomBytes(1_000));
    expect((await ask('GET storage')).data).toEqual({ current: 's3-test', places: [{ place: 's3-test', files: 1, bytes: 1_000 }] });
    expect((await ask('POST storage/move?digit=0')).data).toEqual({ next: null, moved: 0, broken: [] });
    expect((await ask('POST storage/move?digit=x')).error?.code).toBe('invalid');
    expect((await ask('POST storage/try')).data).toBeNull();
    expect(s3.stored.size).toBe(1);
  });
});

describe('the settings', () => {
  it('begin with the database, and have a limit of their own outside', () => {
    expect(fileSettings({})).toEqual({ place: HERE, limit: SERVER_LIMITS.filesSpace, storages: [] });
    expect(fileSettings({ place: 'r2' }).limit).toBe(OUTSIDE_LIMIT);
    expect(fileSettings({ place: 's3-test', limit: '20000000000', storages: [JSON.stringify(s3.settings)] })).toEqual({ place: 's3-test', limit: 20_000_000_000, storages: [s3.settings] });
  });

  it('that are not valid are not repeated in the error', () => {
    for (const change of [{ endpoint: 'http://example.com' }, { endpoint: 'https://example.com/path' }, { bucket: '../x' }, { secret: '' }]) {
      expect(() => fileSettings({ storages: [JSON.stringify({ ...s3.settings, ...change })] })).toThrow(/^The settings of the storage are not valid$/);
    }
    expect(() => fileSettings({ storages: ['the/secret'] })).toThrow(/^The settings of the storage are not valid$/);
  });
});
