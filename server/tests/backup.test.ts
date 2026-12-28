import { createHash, randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { assemble } from '../../src/sync/pieces';
import type { FromServer } from '../../src/sync/protocol';
import { lastOf, type LogRow } from '../../src/sync/rows';
import { OPERATOR_ROUTES, SEQ_HEADER } from '../http/operator';
import { Browser, newOrg, newServer, openBoard, OPERATOR, ORIGIN, PASSWORD, send, step, type TestOrg, type TestServer } from './helpers';
import type { Socket } from './world';

/** What the CLI does, without the file in the middle. */
interface Saved { readonly org: string; readonly boards: ReadonlyMap<string, { readonly pages: readonly string[]; readonly rest: string }>; readonly files: ReadonlyMap<string, Buffer> }
const BACKUP = 'backup-0123456789abcdef';
const shaOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const ask = (server: TestServer, what: string, body?: string | Uint8Array, headers: Record<string, string> = { authorization: `Bearer ${OPERATOR}` }): Promise<Response> => {
  const [method, path] = what.split(' ') as [string, string];
  const length: Record<string, string> = body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) };
  return server.serve(new Request(`${ORIGIN}/api/operator/${path}`, { method, headers: { ...length, ...headers }, ...(body === undefined ? {} : { body: body as BodyInit }) }));
};
const codeOf = async (response: Response): Promise<string | undefined> => (await response.json() as { error?: { code: string } }).error?.code;
async function good(server: TestServer, what: string, body?: string | Uint8Array): Promise<Response> {
  const response = await ask(server, what, body);
  if (!response.ok) throw new Error(`${what}: ${await response.text()}`);
  return response;
}
const linesOf = (text: string): readonly string[] => text.split('\n').filter(Boolean);
const rowsOf = (text: string): readonly LogRow[] => linesOf(text).map((line) => JSON.parse(line) as LogRow);

/** `meanwhile` happens after the log has been read, and before the rest. */
async function saveBoard(server: TestServer, board: string, meanwhile: () => Promise<unknown> = async () => {}): Promise<{ pages: string[]; rest: string }> {
  const pages: string[] = [];
  let since: number | null = null;
  for (let after = 0; ;) {
    const response = await good(server, `GET backup/boards/${board}/log?after=${after}`);
    since ??= Number(response.headers.get(SEQ_HEADER));
    const text = await response.text();
    if (!text) break;
    pages.push(text);
    after = lastOf(rowsOf(text).at(-1)!);
  }
  await meanwhile();
  const lines = linesOf(await (await good(server, `GET backup/boards/${board}?since=${since}`)).text());
  const later = new Map(lines.flatMap((line) => { const { row } = JSON.parse(line) as { row?: LogRow }; return row ? [[lastOf(row), row] as const] : []; }));
  const merged = pages.map((page) => rowsOf(page).map((row) => { const seq = lastOf(row); const now = later.get(seq) ?? row; later.delete(seq); return now; }));
  if (later.size) merged.push([...later.values()]);
  return { pages: merged.map((rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join('')), rest: lines.filter((line) => !line.startsWith('{"row"')).join('\n') };
}

async function save(server: TestServer): Promise<Saved> {
  const org = await (await good(server, 'GET backup/org')).text();
  const boards = new Map<string, { pages: string[]; rest: string }>();
  const files = new Map<string, Buffer>();
  for (const { id } of (JSON.parse(org) as { boards: { id: string }[] }).boards) {
    const board = await saveBoard(server, id);
    boards.set(id, board);
    const { files: needed } = JSON.parse(linesOf(board.rest)[0]!) as { files: { sha: string }[] };
    for (const { sha } of needed) files.set(sha, Buffer.from(await (await good(server, `GET backup/boards/${id}/files/${sha}`)).arrayBuffer()));
  }
  return { org, boards, files };
}

async function restoreBoards(server: TestServer, { boards, files }: Saved): Promise<void> {
  for (const [id, { pages, rest }] of boards) {
    for (const { sha } of (JSON.parse(linesOf(rest)[0]!) as { files: { sha: string }[] }).files) await good(server, `PUT restore/boards/${id}/files/${sha}?backup=${BACKUP}`, files.get(sha)!);
    for (const page of pages) await good(server, `POST restore/boards/${id}/log?backup=${BACKUP}`, page);
    await good(server, `PUT restore/boards/${id}?backup=${BACKUP}`, rest);
  }
}
async function restore(server: TestServer, saved: Saved): Promise<void> {
  await restoreBoards(server, saved);
  await good(server, `PUT restore/org?backup=${BACKUP}`, saved.org);
}

const stateIn = (board: string, messages: readonly FromServer[]) => assemble(board, messages.flatMap((message) => (message.t === 'part' ? [message] : [])));
const signIn = async (server: TestServer, nickname: string): Promise<Browser> => {
  const browser = new Browser(server);
  await browser.ok('POST', '/api/sign-in', { nickname, password: PASSWORD });
  return browser;
};
const stateOf = async (server: TestServer, browser: Browser, board: string) => stateIn(board, (await openBoard({ server }, browser, board)).take());
const historyOf = async (browser: Browser, board: string, card?: string): Promise<LogRow[]> => {
  const rows: LogRow[] = [];
  for (let before: number | null = 2 ** 48; before !== null;) {
    const page: { rows: LogRow[]; next: number | null } = await browser.ok('GET', `/api/boards/${board}/history?before=${before}&count=7${card ? `&card=${card}` : ''}`);
    rows.push(...page.rows);
    before = page.next;
  }
  return rows;
};

let org: TestOrg;
let writer: Socket;
let col: string;
let card: string;
const content = randomBytes(2_500_000);

async function addFile(browser: Browser, socket: Socket, bytes: Buffer): Promise<string> {
  const sha = shaOf(bytes);
  const response = await org.server.serve(new Request(`${ORIGIN}/api/boards/${org.alpha}/files/${sha}`, {
    method: 'PUT', headers: { origin: ORIGIN, cookie: browser.cookie!, 'content-length': String(bytes.length), 'cf-connecting-ip': '203.0.113.1' }, body: new Uint8Array(bytes),
  }));
  expect(response.status).toBe(200);
  const id = newId();
  await send(socket, { t: 'file.add', card, id, name: 'notes.txt', mime: 'text/plain', size: bytes.length, sha });
  return id;
}

beforeEach(async () => {
  org = await newOrg();
  writer = await openBoard(org, org.writer, org.alpha);
  [col, card] = [newId(), newId()];
  await send(writer, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, title: 'First', pos: 'a0' });
  await addFile(org.writer, writer, content);
  for (let n = 0; n < 20; n += 1) await send(writer, { t: 'comment.add', card, id: newId(), text: `Comment ${n}` });
});

describe('a backup on an empty server', () => {
  it('gives back the same Org: people, passwords, rights, boards, history and files', async () => {
    await org.writer.ok('PUT', `/api/boards/${org.alpha}/wishes`, { kinds: ['created'] });
    const other = await newServer();
    await restore(other, await save(org.server));
    const [admin, walter] = [await signIn(other, 'anna'), await signIn(other, 'walter')];
    expect(await admin.ok('GET', '/api/org')).toEqual(await org.admin.ok('GET', '/api/org'));
    expect(await admin.ok('GET', '/api/users')).toEqual(await org.admin.ok('GET', '/api/users'));
    expect(await walter.ok('GET', '/api/boards')).toEqual(await org.writer.ok('GET', '/api/boards'));
    expect(await walter.ok('GET', '/api/me/wishes')).toEqual([{ board: org.alpha, kinds: ['created'] }]);
    for (const board of [org.alpha, org.beta]) {
      expect(await stateOf(other, admin, board)).toEqual(await stateOf(org.server, org.admin, board));
      expect(await historyOf(admin, board)).toEqual(await historyOf(org.admin, board));
    }
    expect(await historyOf(walter, org.alpha, card)).toEqual(await historyOf(org.writer, org.alpha, card));
    const file = await other.world.keeper.get(shaOf(content), org.alpha);
    expect(shaOf(Buffer.from(await new Response(file!.content as BodyInit).arrayBuffer()))).toBe(shaOf(content));
  });

  it('is the same server for who knew it, with another generation of the boards', async () => {
    const other = await newServer();
    const known = await org.admin.ok('GET', '/api/server');
    await restore(other, await save(org.server));
    expect(await new Browser(other).ok('GET', '/api/server')).toEqual(known);
    const [before, after] = await Promise.all([openBoard(org, org.admin, org.alpha), openBoard({ server: other }, await signIn(other, 'anna'), org.alpha)]);
    const generations = [before, after].map((socket) => socket.take().find((message) => message.t === 'whole')!.generation);
    expect(new Set(generations).size).toBe(2);
  });

  it('goes on from there: what was done before can be undone, and the numbers follow', async () => {
    const { batch } = await send(writer, { t: 'card.set', id: card, title: 'Last' });
    const other = await newServer();
    await restore(other, await save(org.server));
    const socket = await openBoard({ server: other }, await signIn(other, 'walter'), org.alpha);
    const { answer } = await step(socket, 'undo', batch);
    expect(answer[0]).toMatchObject({ t: 'news', rows: [{ kind: 'undo', target: batch }] });
    const admin = await signIn(other, 'anna');
    expect((await stateOf(other, admin, org.alpha)).cards[card]!.title).toBe('First');
    const rows = await historyOf(admin, org.alpha);
    rows.slice(1).forEach((row, n) => expect(rows[n]!.first).toBeGreaterThan(lastOf(row)));
    expect((await historyOf(admin, org.alpha, card)).length).toBe((await historyOf(org.admin, org.alpha, card)).length + 1);
  });

  it('can be saved again, and is the same', async () => {
    const other = await newServer();
    const saved = await save(org.server);
    await restore(other, saved);
    const again = await save(other);
    expect(JSON.parse(again.org)).toEqual(JSON.parse(saved.org));
    for (const [id, { pages }] of saved.boards) expect(again.boards.get(id)!.pages.flatMap(rowsOf)).toEqual(pages.flatMap(rowsOf));
  });

  it('forgets forever also what comes from the backup', async () => {
    await send(writer, { t: 'card.set', id: card, title: 'A secret title' }, { t: 'card.archive', id: card });
    const other = await newServer();
    await restore(other, await save(org.server));
    const admin = await signIn(other, 'anna');
    const socket = await openBoard({ server: other }, admin, org.alpha);
    const { answer } = await send(socket, { t: 'card.purge', id: card });
    expect(answer[0]).toMatchObject({ t: 'news' });
    await admin.ok('DELETE', `/api/users/${org.writerId}`, { erase: true });
    const { db } = other.world.home(org.alpha);
    const all = JSON.stringify(['old_log', 'log', 'blocks'].flatMap((table) => db.all(`SELECT * FROM ${table}`)));
    expect(all).not.toContain('A secret title');
    expect(all).not.toContain('Comment 3');
    expect(all).not.toContain('Walter');
    // Only that it was deleted.
    expect((await historyOf(admin, org.alpha, card)).map(({ entries }) => entries.map(({ op }) => op?.t))).toEqual([['card.purge']]);
  });

  it('has neither sessions, nor invitations, nor links', async () => {
    await org.admin.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'admin' });
    const { org: text } = await save(org.server);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(['access', 'boards', 'description', 'id', 'name', 'privateKey', 'publicKey', 'users', 'wishes']);
    expect(text).not.toContain('Luca');
  });
});

describe('while people work', () => {
  it('the log and the board belong together, whatever has changed in the meantime', async () => {
    const other = await newServer();
    const saved = await save(org.server);
    const alpha = await saveBoard(org.server, org.alpha, async () => {
      await send(writer, { t: 'card.set', id: card, title: 'Meanwhile' });
      // The second change of the same text hides the first.
      await send(writer, { t: 'card.set', id: card, title: 'Meanwhile, again' });
      await org.admin.ok('DELETE', `/api/users/${org.readerId}`, { erase: true });
    });
    const [head] = linesOf(alpha.rest).map((line) => JSON.parse(line) as { seq: number });
    expect(lastOf(alpha.pages.flatMap(rowsOf).at(-1)!)).toBe(head!.seq);
    expect(JSON.stringify(alpha)).not.toContain('Rita');
    await restoreBoards(other, { ...saved, boards: new Map([...saved.boards, [org.alpha, alpha]]) });
    expect(alpha.pages.flatMap(rowsOf)).toEqual((await saveBoard(org.server, org.alpha)).pages.flatMap(rowsOf));
  });
});

describe('a restore', () => {
  it('goes on from where it was, and repeating a step does no harm', async () => {
    const other = await newServer();
    const saved = await save(org.server);
    const { pages, rest } = saved.boards.get(org.alpha)!;
    const progress = async () => (await (await good(other, `GET restore/boards/${org.alpha}?backup=${BACKUP}`)).json() as { data: unknown }).data;
    expect(await progress()).toEqual({ last: 0, done: false });
    const rows = rowsOf(pages[0]!);
    const half = rows.slice(0, 5).map((row) => `${JSON.stringify(row)}\n`).join('');
    await good(other, `POST restore/boards/${org.alpha}/log?backup=${BACKUP}`, half);
    expect(await progress()).toEqual({ last: lastOf(rows[4]!), done: false });
    expect(await codeOf(await ask(other, `POST restore/boards/${org.alpha}/log?backup=${BACKUP}`, half))).toBe('invalid');
    await good(other, `POST restore/boards/${org.alpha}/log?backup=${BACKUP}`, rows.slice(5).map((row) => `${JSON.stringify(row)}\n`).join(''));
    // Its files are not here yet.
    expect(await codeOf(await ask(other, `PUT restore/boards/${org.alpha}?backup=${BACKUP}`, rest))).toBe('wrong-content');
    await good(other, `PUT restore/boards/${org.alpha}/files/${shaOf(content)}?backup=${BACKUP}`, content);
    expect((await (await good(other, 'GET restore/files')).json() as { data: string[] }).data).toEqual([shaOf(content)]);
    await good(other, `PUT restore/boards/${org.alpha}?backup=${BACKUP}`, rest);
    await good(other, `PUT restore/boards/${org.alpha}?backup=${BACKUP}`, rest);
    expect(await progress()).toEqual({ last: lastOf(rows.at(-1)!), done: true });
    // One board is missing.
    expect(await codeOf(await ask(other, `PUT restore/org?backup=${BACKUP}`, saved.org))).toBe('wrong-content');
    expect((await new Browser(other).ok('GET', '/api/server')).ready).toBe(false);
  });

  it('keeps the files however long it takes', async () => {
    const other = await newServer();
    await good(other, `PUT restore/boards/${org.alpha}/files/${shaOf(content)}?backup=${BACKUP}`, content);
    other.now += 5 * 24 * 3_600_000;
    await other.world.keeper.wake();
    expect(other.world.keeper.list()).toEqual([shaOf(content)]);
  });

  it('does nothing to a server that is in use, nor to a board of another backup', async () => {
    const saved = await save(org.server);
    const { pages, rest } = saved.boards.get(org.alpha)!;
    for (const [what, body] of [[`PUT restore/org`, saved.org], [`PUT restore/boards/${org.alpha}`, rest], [`POST restore/boards/${org.alpha}/log`, pages[0]!], [`PUT restore/boards/${org.alpha}/files/${shaOf(content)}`, content]] as const) {
      expect(await codeOf(await ask(org.server, `${what}?backup=${BACKUP}`, body)), what).toBe('not-allowed');
    }
    const other = await newServer();
    await good(other, `POST restore/boards/${org.alpha}/log?backup=${BACKUP}`, pages[0]!);
    expect(await codeOf(await ask(other, `POST restore/boards/${org.alpha}/log?backup=another-0123456789abc`, pages[0]!))).toBe('not-allowed');
  });

  it('refuses what is not a backup, or was changed', async () => {
    const other = await newServer();
    const saved = await save(org.server);
    const { pages, rest } = saved.boards.get(org.alpha)!;
    const put = async (what: string, body: string) => codeOf(await ask(other, `${what}?backup=${BACKUP}`, body));
    for (const body of ['', '{}', 'x', pages[0]!.replace('"seq"', '"x"').slice(20), linesOf(pages[0]!).toReversed().join('\n')]) expect(await put(`POST restore/boards/${org.alpha}/log`, body)).toBe('invalid');
    for (const body of ['', '{}', linesOf(rest).slice(1).join('\n'), rest.replace(col, newId())]) expect(await put(`PUT restore/boards/${org.alpha}`, body)).toBe('invalid');
    // Of another board.
    expect(await put(`PUT restore/boards/${org.beta}`, rest)).toBe('invalid');
    const parsed = JSON.parse(saved.org) as { publicKey: string; users: { role: string }[]; access: object[] };
    const bad = [
      '', '{}', JSON.stringify({ ...parsed, more: 1 }), JSON.stringify({ ...parsed, publicKey: (JSON.parse((await save((await newOrg()).server)).org) as { publicKey: string }).publicKey }),
      JSON.stringify({ ...parsed, users: parsed.users.map((user) => ({ ...user, role: 'user' })) }), JSON.stringify({ ...parsed, access: [...parsed.access, ...parsed.access] }),
    ];
    for (const body of bad) expect(await put('PUT restore/org', body)).toBe('invalid');
    expect(await codeOf(await ask(other, `PUT restore/boards/${org.alpha}/files/${'0'.repeat(64)}?backup=${BACKUP}`, content))).toBe('wrong-content');
    expect(await codeOf(await ask(other, `PUT restore/org`, saved.org))).toBe('invalid');
  });
});

describe('only the operator', () => {
  it('can make these requests, whatever they are', async () => {
    const { cookie } = org.admin;
    for (const route of OPERATOR_ROUTES) {
      const what = `${route.replace(':board', org.alpha).replace(':sha', shaOf(content))}?backup=${BACKUP}`;
      for (const headers of [{}, { cookie: cookie! }, { authorization: 'Bearer another' }, { authorization: OPERATOR }]) {
        expect(await codeOf(await ask(org.server, what, route.startsWith('GET') ? undefined : 'x', headers as Record<string, string>)), what).toBe('signed-out');
      }
    }
  });

  it('is told what does not exist', async () => {
    const other = await newServer();
    for (const what of ['GET backup/org', `GET backup/boards/${org.alpha}`, `GET backup/boards/${org.alpha}/log`, `GET backup/boards/nothing/log`, `GET backup/boards/${org.alpha}/files/${'0'.repeat(64)}`]) expect(await codeOf(await ask(other, what)), what).toBe('not-found');
    expect(other.world.home(org.alpha).db.all('SELECT name FROM sqlite_master')).toEqual([]);
    expect(await codeOf(await ask(other, 'DELETE backup/org'))).toBe('wrong-method');
    expect(await codeOf(await ask(org.server, `GET backup/boards/${org.alpha}/log?after=x`))).toBe('invalid');
  });

  it('knows how the server is', async () => {
    const status = (await (await good(org.server, 'GET status')).json() as { data: Record<string, unknown> }).data;
    expect(status).toMatchObject({ version: '2.0.0', org: 'Acme', users: 4, boards: 2, space: { files: { used: content.length } } });
    expect((await (await good(await newServer(), 'GET status')).json() as { data: object }).data).toMatchObject({ org: null, users: 0, boards: 0 });
  });
});
