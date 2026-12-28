import 'fake-indexeddb/auto';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { newOrg, openBoard, ORIGIN, type TestOrg } from '../server/tests/helpers';
import { SERVER_LIMITS } from '../server/core/limits';
import { copyBoard, copyInProgress, giveUpCopy, hasChanged, type CopyOptions } from '../src/copying/copy';
import { outgoing, partsOf } from '../src/copying/outgoing';
import { newId } from '../src/model/ids';
import { LIMITS } from '../src/model/limits';
import { columnsOf } from '../src/model/select';
import { parseOp, type Op } from '../src/model/schema';
import type { BoardState } from '../src/model/types';
import { orgApi, type OrgApi } from '../src/org/api';
import type { ConnectedServer } from '../src/org/server-record';
import { prepareFile } from '../src/storage/blobs';
import { commit, createBoard, loadBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';
import { readServer, saveServer } from '../src/storage/servers';
import { stepBoard } from '../src/storage/steps';
import { readWholeBoard } from '../src/storage/whole-board';
import { assemble } from '../src/sync/pieces';
import type { LogRow } from '../src/sync/rows';
import { history } from './arbitraries';
import { id } from './helpers';

const STORES = ['boards', 'states', 'ops', 'blobs', 'servers', 'shared', 'outbox', 'lost'] as const;
const CARD = id('card');
let org: TestOrg;
let server: ConnectedServer;
let api: OrgApi;
let requests: string[];
/** The network: false loses the answer, after the server has done it. */
let arrives: (what: string) => boolean;

/** As the browser does: the length of what is sent is always there. */
const network: typeof fetch = async (address, init) => {
  const { method = 'GET', body } = init!;
  const path = String(address).replace(`${ORIGIN}/api`, '');
  requests.push(`${method} ${path}`);
  const bytes = body === undefined || body === null ? null : new Uint8Array(await new Blob([body as BlobPart]).arrayBuffer());
  const headers = new Headers(init!.headers);
  headers.set('cookie', org.admin.cookie!);
  headers.set('cf-connecting-ip', '203.0.113.1');
  if (method !== 'GET') headers.set('origin', ORIGIN);
  headers.set('content-length', String(bytes?.length ?? 0));
  const response = await org.server.serve(new Request(address as string, { method, headers, ...(bytes ? { body: bytes } : {}) }));
  if (!arrives(`${method} ${path}`)) throw new TypeError('Failed to fetch');
  return response;
};

beforeEach(async () => {
  const database = await db();
  await Promise.all(STORES.map((store) => database.clear(store)));
  org = await newOrg();
  // Its clock is a little ahead: what is ahead of it is tried below.
  org.server.now = Date.now() + 60_000;
  [requests, arrives] = [[], () => true];
  const user = await org.admin.ok('GET', '/api/me');
  api = orgApi({ origin: ORIGIN, user: user.id, fetch: network });
  server = { id: 'server0000000000', publicKey: 'k', origin: ORIGIN, org: 'Acme', user, session: 's', boards: [], last: null } as ConnectedServer;
  await saveServer(server);
});

const copy = (board: string, more: Partial<CopyOptions> = {}) => copyBoard({ api, server, board, access: [{ user: org.writerId, rights: 'edit' }], ...more });
async function copied(board: string, more: Partial<CopyOptions> = {}): Promise<string> {
  const outcome = await copy(board, more);
  if (outcome.kind !== 'done') throw new Error(outcome.kind);
  return outcome.board.id;
}

/** A card with a file, one that was removed, a deleted comment, people typed in, and something to redo. */
async function sampleBoard(): Promise<string> {
  const { state } = await createBoard('Work', 1);
  const [kept, removed] = [await prepareFile(new Blob(['picture'])), await prepareFile(new Blob(['old']))];
  const file = (name: string, { sha, size }: typeof kept): Op => ({ t: 'file.add', card: CARD, id: id(name), name, mime: 'image/png', size, sha });
  await commit(state.id, [{ t: 'person.add', id: id('luca'), name: 'Luca' }]);
  await commit(state.id, [{ t: 'card.add', id: CARD, col: columnsOf(state)[0]!.id, pos: 'a0', title: 'First' }, { t: 'card.assign', id: CARD, person: id('luca'), on: true }]);
  await commit(state.id, [file('kept', kept), file('removed', removed)], { files: [kept, removed] });
  await commit(state.id, [{ t: 'file.remove', card: CARD, id: id('removed') }]);
  await commit(state.id, [{ t: 'comment.add', card: CARD, id: id('note'), text: 'One', mentions: [id('luca')] }]);
  await commit(state.id, [{ t: 'comment.add', card: CARD, id: id('gone'), text: 'Two' }]);
  await commit(state.id, [{ t: 'comment.remove', card: CARD, id: id('gone') }]);
  await commit(state.id, [{ t: 'card.set', id: CARD, title: 'Then' }]);
  await stepBoard(state.id, 'undo');
  return state.id;
}

const stateOf = async (board: string, browser = org.admin): Promise<BoardState> => {
  const messages = (await openBoard(org, browser, board)).take();
  return assemble(board, messages.flatMap((message) => (message.t === 'part' ? [message] : [])));
};
const historyOf = async (board: string): Promise<LogRow[]> => {
  const rows: LogRow[] = [];
  for (let before: number | null = 2 ** 48; before !== null;) {
    const page: { rows: LogRow[]; next: number | null } = await org.admin.ok('GET', `/api/boards/${board}/history?before=${before}`);
    rows.push(...page.rows);
    before = page.next;
  }
  return rows;
};
/** Without who is on it, which is up to the server. */
const plain = ({ id: _, people, ...state }: BoardState, author: string | null): unknown => {
  const typed = Object.fromEntries(Object.entries(people).filter(([one]) => !one.startsWith('u:')));
  return JSON.parse(JSON.stringify({ ...state, people: typed }).replaceAll(JSON.stringify(author), 'null'));
};

describe('copying a local board to a server', () => {
  it('takes there the board, its history and its files, signed by the admin', async () => {
    const board = await sampleBoard();
    const parts: number[] = [];
    const there = await copied(board, { onProgress: (part) => parts.push(part) });
    const [state, local] = [await stateOf(there), await loadBoard(board)];
    expect(plain(state, org.adminId)).toEqual(plain(local.state, null));
    expect(state.cards[CARD]).toMatchObject({ createdBy: org.adminId, comments: [{ author: org.adminId }], deletedComments: [{ author: org.adminId, text: 'Two' }] });
    const rows = await historyOf(there);
    const { log } = await readWholeBoard(board);
    expect(rows.filter(({ author }) => author === org.adminId).flatMap(({ entries }) => entries.map(({ op }) => op)).length).toBeGreaterThan(8);
    expect(rows.find(({ batch }) => batch === log.at(-1)!.batch)).toMatchObject({ at: log.at(-1)!.at, kind: 'undo', author: org.adminId });
    const [{ sha }] = state.cards[CARD]!.files as unknown as [{ sha: string }];
    expect(await new Response((await org.server.world.store.get(sha, there))!.content as BodyInit).text()).toBe('picture');
    expect(parts).toEqual(parts.toSorted((a, b) => a - b));
    expect(parts.at(-1)).toBe(1);
    // The local one is as it was.
    expect((await loadBoard(board)).seq).toBe(local.seq);
  });

  it('gives it only to the people chosen, all at once', async () => {
    const there = await copied(await sampleBoard());
    expect((await org.writer.ok('GET', '/api/boards')).map((each: { id: string }) => each.id)).toContain(there);
    expect((await org.writer.ok('GET', `/api/boards/${there}`)).rights).toBe('edit');
    expect((await org.reader.call('GET', `/api/boards/${there}`)).error).toEqual({ code: 'not-found' });
    expect((await readServer(server.id))!.boards.map((each) => each.id)).toContain(there);
    expect(await copyInProgress(server.id, there)).toBeNull();
  });

  it('lets the admin, and nobody else, undo and redo what they had done', async () => {
    const board = await sampleBoard();
    const there = await copied(board);
    const socket = await openBoard(org, org.admin, there);
    const whole = socket.take().find((message) => message.t === 'whole')!;
    if (whole.t !== 'whole') throw new Error('no');
    expect(whole.redo).toHaveLength(1);
    expect(whole.undo.length).toBeGreaterThan(5);
    await socket.tell({ t: 'send', batches: [{ id: newId(), kind: 'redo', target: whole.redo.at(-1)!.batch }] });
    expect((await stateOf(there)).cards[CARD]!.title).toBe('Then');
    await socket.tell({ t: 'send', batches: [{ id: newId(), kind: 'undo', target: whole.undo.at(-1)!.batch }] });
    const other = (await openBoard(org, org.writer, there)).take().find((message) => message.t === 'whole')!;
    expect(other).toMatchObject({ undo: [], redo: [] });
  });

  it('brings back a file that was removed, also there', async () => {
    const { state: { id: board, cols } } = await createBoard('Files', 1);
    const file = await prepareFile(new Blob(['old']));
    await commit(board, [{ t: 'card.add', id: CARD, col: Object.keys(cols)[0]!, pos: 'a0', title: 'First' }]);
    await commit(board, [{ t: 'file.add', card: CARD, id: id('old'), name: 'old', mime: 'text/plain', size: file.size, sha: file.sha }], { files: [file] });
    await commit(board, [{ t: 'file.remove', card: CARD, id: id('old') }]);
    const there = await copied(board);
    const socket = await openBoard(org, org.admin, there);
    const whole = socket.take().find((message) => message.t === 'whole')!;
    if (whole.t === 'whole') await socket.tell({ t: 'send', batches: [{ id: newId(), kind: 'undo', target: whole.undo.at(-1)!.batch }] });
    expect((await stateOf(there)).cards[CARD]!.files).toHaveLength(1);
  });

  it('does not believe a clock that is ahead', async () => {
    org.server.now = Date.now() - 60 * 60_000;
    const there = await copied(await sampleBoard());
    const [card] = Object.values((await stateOf(there)).cards);
    expect([card!.createdAt, card!.comments[0]!.at, card!.deletedComments[0]!.at]).toEqual([org.server.now, org.server.now, org.server.now]);
    expect((await historyOf(there)).every(({ at }) => at <= org.server.now)).toBe(true);
  });

  it('copies a board that has no history', async () => {
    const { state } = await createBoard('Alone', 1);
    const database = await db();
    await database.clear('ops');
    await database.put('states', { ...(await database.get('states', state.id))!, seq: 0, undo: null, redo: null });
    expect((await stateOf(await copied(state.id))).name).toBe('Alone');
  });

  it('copies a file whose content is lost, or no longer the same, as it is here', async () => {
    const board = await sampleBoard();
    const [{ sha }] = (await loadBoard(board)).state.cards[CARD]!.files as unknown as [{ sha: string }];
    await (await db()).put('blobs', new Blob(['changed']), sha);
    const there = await copied(board);
    expect((await stateOf(there)).cards[CARD]!.files[0]!.sha).toBe(sha);
    expect(await org.server.world.store.get(sha, there)).toBeNull();
    await (await db()).delete('blobs', sha);
    await copied(board);
  });

  it('closes the holes of a history that comes from a file', async () => {
    const board = await sampleBoard();
    const whole = await readWholeBoard(board);
    const holed = { ...whole, log: whole.log.map((entry) => ({ ...entry, seq: entry.seq * 3, prev: entry.prev && entry.prev * 3 })), saved: { ...whole.saved, undo: whole.saved.undo! * 3, redo: whole.saved.redo! * 3 } };
    expect(outgoing(holed, 'b'.repeat(16), org.adminId)).toEqual(outgoing(whole, 'b'.repeat(16), org.adminId));
  });

  it('sends a long history in many parts, and goes on from the last one that arrived', async () => {
    const board = await sampleBoard();
    for (let n = 0; n < 300; n += 1) await commit(board, [{ t: 'comment.add', card: CARD, id: id(`n${n}x`), text: 'x'.repeat(LIMITS.comment) }]);
    await copy(board, { isStopped: () => requests.some((what) => what.endsWith('/log')) });
    const logs = (): number => requests.filter((what) => what.endsWith('/log')).length;
    expect(logs()).toBe(1);
    const whole = [...partsOf(outgoing(await readWholeBoard(board), 'b'.repeat(16), org.adminId).rows, 0)].length;
    expect(whole).toBeGreaterThan(1);
    const there = await copied(board);
    expect(logs()).toBe(whole);
    expect((await stateOf(there)).cards[CARD]!.comments).toHaveLength(301);
  });

  it('works for whatever can be done on a local board', async () => {
    await fc.assert(fc.asyncProperty(history, async (steps) => {
      const { state } = await createBoard('Any', 1);
      for (const [input] of steps) {
        const op = parseOp(input);
        if (op) await commit(state.id, [op]).catch(() => undefined);
      }
      await stepBoard(state.id, 'undo');
      expect((await loadBoard(state.id)).seq).toBeGreaterThan(5);
      const there = await copied(state.id);
      expect(plain(await stateOf(there), org.adminId)).toEqual(plain((await loadBoard(state.id)).state, null));
      await org.admin.ok('DELETE', `/api/boards/${there}`, { name: (await loadBoard(state.id)).state.name });
    }), { numRuns: 15 });
  });
});

describe('when something goes wrong', () => {
  const STEPS = ['POST /copies', '/log', 'POST /copies/x/files', 'PUT /copies/x/files', 'PUT /copies/x', '/end'];
  const isStep = (what: string, step: string): boolean => what.replace(/copies\/\w{16}/, 'copies/x').replace(/files\/\w+$/, 'files').endsWith(step);

  it.each(STEPS)('goes on from there if the answer to %s is lost', async (step) => {
    const board = await sampleBoard();
    let lost = false;
    arrives = (what) => lost || !(lost = isStep(what, step));
    await expect(copy(board)).rejects.toMatchObject({ code: 'offline' });
    expect(await org.writer.ok('GET', '/api/boards')).toHaveLength(step === '/end' ? 2 : 1);
    requests = [];
    const there = await copied(board);
    // What had arrived is not sent again.
    expect(requests.filter((what) => what.endsWith('/log'))).toHaveLength(['POST /copies'].includes(step) ? 1 : 0);
    expect(plain(await stateOf(there), org.adminId)).toEqual(plain((await loadBoard(board)).state, null));
    expect((await org.admin.ok('GET', '/api/boards'))).toHaveLength(3);
  });

  it('does not copy it twice if the last answer is lost and the local board has changed since', async () => {
    const board = await sampleBoard();
    arrives = (what) => !what.endsWith('/end');
    await expect(copy(board)).rejects.toMatchObject({ code: 'offline' });
    arrives = () => true;
    await commit(board, [{ t: 'card.set', id: CARD, title: 'Later' }]);
    const outcome = await copy(board, { access: [{ user: org.readerId, rights: 'read' }] });
    if (outcome.kind !== 'done') throw new Error(outcome.kind);
    expect(await org.admin.ok('GET', '/api/boards')).toHaveLength(3);
    // What was done after is not there, and must not be deleted.
    expect(await hasChanged(board, outcome.seq)).toBe(true);
    // The people chosen the second time.
    expect(await org.reader.ok('GET', `/api/boards/${outcome.board.id}`)).toMatchObject({ rights: 'read' });
    expect((await org.writer.call('GET', `/api/boards/${outcome.board.id}`)).error).toEqual({ code: 'not-found' });
  });

  it('is over as soon as the server says so, whatever happens next', async () => {
    const board = await sampleBoard();
    let ended = false;
    arrives = (what) => {
      if (ended) return false;
      ended = what.endsWith('/end');
      return true;
    };
    const there = await copied(board);
    expect((await readServer(server.id))!.boards.map((each) => each.id)).toContain(there);
    expect(await copyInProgress(server.id, board)).toBeNull();
  });

  it('cannot be given up once it is a board, and says so', async () => {
    const board = await sampleBoard();
    arrives = (what) => !what.endsWith('/end');
    await expect(copy(board)).rejects.toMatchObject({ code: 'offline' });
    arrives = () => true;
    expect(await giveUpCopy(api, server.id, board)).toMatchObject({ kind: 'done', board: { name: 'Work' } });
    expect(await org.admin.ok('GET', '/api/boards')).toHaveLength(3);
    expect(await giveUpCopy(api, server.id, board)).toEqual({ kind: 'stopped' });
  });

  it('cannot be given up from another tab while it goes on', async () => {
    const board = await sampleBoard();
    const [outcome, other] = await Promise.all([copy(board), giveUpCopy(api, server.id, board)]);
    expect([outcome.kind, other.kind]).toEqual(['done', 'elsewhere']);
  });

  it('stops when asked, and leaves nothing if it is given up', async () => {
    const board = await sampleBoard();
    expect(await copy(board, { isStopped: () => requests.some((what) => what.endsWith('/end') || what.includes('/files/')) })).toEqual({ kind: 'stopped' });
    const { id: there } = (await copyInProgress(server.id, board))!;
    expect(org.server.world.filesDb.all('SELECT * FROM uses').length + org.server.world.filesDb.all('SELECT * FROM files').length).toBeGreaterThan(0);
    await giveUpCopy(api, server.id, board);
    expect(await copyInProgress(server.id, board)).toBeNull();
    expect(org.server.world.home(there).db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
    expect(org.server.world.filesDb.all('SELECT * FROM uses')).toEqual([]);
    expect(org.server.db.all('SELECT * FROM copies')).toEqual([]);
    expect(org.server.db.all('SELECT * FROM deleted_boards')).toEqual([]);
  });

  it('begins again if the board has changed since, or the server has forgotten it', async () => {
    const board = await sampleBoard();
    const stopAt = (word: string) => ({ isStopped: () => requests.some((what) => what.endsWith(word)) });
    await copy(board, stopAt('/log'));
    const first = (await copyInProgress(server.id, board))!.id;
    await commit(board, [{ t: 'card.set', id: CARD, title: 'Later' }]);
    requests = [];
    await copy(board, stopAt('/log'));
    const second = (await copyInProgress(server.id, board))!.id;
    expect(second).not.toBe(first);
    expect(org.server.db.all('SELECT id FROM copies')).toEqual([{ id: second }]);
    org.server.now += 25 * 60 * 60_000;
    await org.server.wake();
    expect(org.server.db.all('SELECT id FROM copies')).toEqual([]);
    const there = await copied(board);
    expect(there).not.toBe(second);
    expect((await stateOf(there)).cards[CARD]!.title).toBe('Later');
  });

  it('is not done twice at the same moment', async () => {
    const board = await sampleBoard();
    const both = await Promise.all([copy(board), copy(board)]);
    expect(both.map(({ kind }) => kind).sort()).toEqual(['done', 'elsewhere']);
  });

  it('knows whether the local board was changed after', async () => {
    const board = await sampleBoard();
    const outcome = await copy(board);
    if (outcome.kind !== 'done') throw new Error('no');
    expect(await hasChanged(board, outcome.seq)).toBe(false);
    await commit(board, [{ t: 'card.set', id: CARD, title: 'Later' }]);
    expect(await hasChanged(board, outcome.seq)).toBe(true);
  });

  it('is refused if there can be no other board', async () => {
    for (let n = 2; n < SERVER_LIMITS.boards; n += 1) await org.admin.ok('POST', '/api/boards', { name: `Board ${n}` });
    await expect(copy(await sampleBoard())).rejects.toMatchObject({ code: 'limit' });
  });
});
