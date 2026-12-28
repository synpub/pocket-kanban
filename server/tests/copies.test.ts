import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { outgoing, type Outgoing } from '../../src/copying/outgoing';
import { logOps, type LoggedOp } from '../../src/history/entry';
import { newId } from '../../src/model/ids';
import type { Op } from '../../src/model/schema';
import { emptyState } from '../../src/model/state';
import type { BoardState } from '../../src/model/types';
import type { LogRow } from '../../src/sync/rows';
import { Browser as Another, newOrg, ORIGIN, PASSWORD, secretOf, type Answer, type Browser, type TestOrg } from './helpers';

const [COL, CARD, LUCA] = ['col000000000', 'card00000000', 'luca00000000'];
const LOCAL = 'l'.repeat(16);
const content = Buffer.from('a picture');
const sha = createHash('sha256').update(content).digest('hex');
const OPS: readonly (readonly Op[])[] = [
  [{ t: 'board.set', name: 'Work' }, { t: 'col.add', id: COL, name: 'To do', pos: 'a0' }],
  [{ t: 'person.add', id: LUCA, name: 'Luca' }, { t: 'card.add', id: CARD, col: COL, title: 'First', pos: 'a0' }],
  [{ t: 'comment.add', card: CARD, id: newId(), text: 'Hello' }],
  [{ t: 'file.add', card: CARD, id: newId(), name: 'a.png', mime: 'image/png', size: content.length, sha }],
];

let org: TestOrg;
let id: string;
let local: Outgoing;

/** A local board, as the browser reads it. */
function localBoard(): { readonly state: BoardState; readonly log: readonly LoggedOp[] } {
  let state = emptyState(LOCAL);
  const log: LoggedOp[] = [];
  for (const ops of OPS) {
    const logged = logOps(state, ops, { board: LOCAL, seq: log.length, batch: newId(), kind: 'do', prev: log.at(-1)?.seq ?? null }, { author: null, at: org.server.now - 1_000 });
    log.push(...logged.entries);
    state = logged.state;
  }
  return { state, log };
}

async function raw(browser: Browser, method: string, path: string, body: string | Buffer, length: number | null = Buffer.byteLength(body)): Promise<Answer> {
  const response = await org.server.serve(new Request(`${ORIGIN}/api/copies/${path}`, {
    method, body: body as BodyInit,
    headers: { origin: ORIGIN, cookie: browser.cookie!, 'cf-connecting-ip': '203.0.113.1', ...(length === null ? {} : { 'content-length': String(length) }) },
  }));
  const { data, error } = await response.json() as Pick<Answer, 'data' | 'error'>;
  return { status: response.status, data, error, headers: response.headers };
}
const text = (rows: readonly unknown[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
const log = (rows: readonly unknown[] = local.rows): Promise<Answer> => raw(org.admin, 'POST', `${id}/log`, text(rows));
const file = (): Promise<Answer> => raw(org.admin, 'PUT', `${id}/files/${sha}`, content);
const needs = (): Promise<Answer> => org.admin.call('POST', `/api/copies/${id}/files`, { files: [sha] });
const rest = (body = local.rest): Promise<Answer> => raw(org.admin, 'PUT', id, body);
const end = (access: object[] = [], browser = org.admin): Promise<Answer> => browser.call('POST', `/api/copies/${id}/end`, { access });
/** The rest, with something else in it. */
const changed = (change: (head: any, board: any, cards: Record<string, any>) => void): string => { // eslint-disable-line @typescript-eslint/no-explicit-any -- as anybody could write it
  const [head, board, cards] = local.rest.split('\n').map((line) => JSON.parse(line));
  change(head, board.rest, cards.cards);
  return [head, board, cards].map((line) => JSON.stringify(line)).join('\n');
};

beforeEach(async () => {
  org = await newOrg();
  id = (await org.admin.ok('POST', '/api/copies')).id;
  const { state, log: entries } = localBoard();
  local = outgoing({ saved: { state, undo: entries.at(-1)!.seq, redo: null }, log: entries, files: [[sha, new Blob([content])]], used: new Set([sha]) }, id, org.adminId);
});

describe('a copy in progress', () => {
  it('is nowhere until the end', async () => {
    for (const each of [log, needs, file, needs, rest]) expect((await each()).error).toBeUndefined();
    expect(await org.admin.ok('GET', '/api/boards')).toHaveLength(2);
    expect((await org.admin.call('GET', `/api/boards/${id}`)).error).toEqual({ code: 'not-found' });
    expect((await org.admin.call('POST', `/api/boards/${id}/ticket`)).error).toEqual({ code: 'not-found' });
    expect((await org.admin.ok('GET', '/api/space')).boards).toHaveLength(2);
    expect(await org.admin.ok('GET', `/api/copies/${id}`)).toEqual({ last: local.rows.at(-1)!.first, done: true, board: null });
    const board = (await end([{ user: org.readerId, rights: 'read' }])).data;
    expect(board).toMatchObject({ id, name: 'Work', rights: 'edit' });
    expect(await org.reader.ok('GET', `/api/boards/${id}`)).toMatchObject({ rights: 'read' });
    // If the answer is lost, asking again changes nothing.
    expect((await end([{ user: org.otherId, rights: 'edit' }])).data).toEqual(board);
    expect((await org.other.call('GET', `/api/boards/${id}`)).error).toEqual({ code: 'not-found' });
  });

  it('is only of the admin who began it', async () => {
    const { link } = await org.admin.ok('POST', '/api/invitations', { firstName: 'Bea', lastName: 'Neri', role: 'admin' });
    const bea = new Another(org.server);
    await bea.ok('POST', '/api/invitations/accept', { secret: secretOf(link), firstName: 'Bea', lastName: 'Neri', nickname: 'bea', password: PASSWORD });
    const answers = [
      await bea.call('GET', `/api/copies/${id}`), await raw(bea, 'POST', `${id}/log`, text(local.rows)), await raw(bea, 'PUT', id, local.rest),
      await raw(bea, 'PUT', `${id}/files/${sha}`, content), await bea.call('POST', `/api/copies/${id}/files`, { files: [sha] }), await end([], bea), await bea.call('DELETE', `/api/copies/${id}`),
    ];
    expect(answers.map(({ error }) => error?.code)).toEqual(answers.map(() => 'not-found'));
  });

  it('cannot be ended before it is all here', async () => {
    expect((await end()).error).toEqual({ code: 'not-found' });
    await log();
    expect((await end()).error).toEqual({ code: 'not-found' });
    expect((await rest()).error).toEqual({ code: 'wrong-content' });
    expect((await needs()).data).toEqual({ missing: [sha] });
    await file();
    expect((await rest()).error).toEqual({ code: 'wrong-content' });
    expect((await needs()).data).toEqual({ missing: [] });
    expect((await rest()).error).toBeUndefined();
    // Nothing can be added after.
    expect((await log([{ ...local.rows[0], first: 99 }])).error).toEqual({ code: 'invalid' });
    expect((await needs()).error).toEqual({ code: 'invalid' });
    expect((await rest()).error).toBeUndefined();
  });

  it('gives it to nobody who has become an admin, or has gone, meanwhile', async () => {
    for (const each of [log, needs, file, needs, rest]) await each();
    await org.admin.ok('PATCH', `/api/users/${org.writerId}`, { role: 'admin' });
    await org.admin.ok('DELETE', `/api/users/${org.readerId}`, {});
    expect((await end([org.writerId, org.readerId, 'u:nobody000000'].map((user) => ({ user, rights: 'edit' })))).error).toBeUndefined();
    expect(org.server.db.all('SELECT * FROM access WHERE board = ?', id)).toEqual([]);
  });

  it('takes the place of a board, and is counted in the space', async () => {
    await log();
    await org.admin.ok('GET', `/api/copies/${id}`);
    expect(org.server.db.all<{ bytes: number }>('SELECT bytes FROM copies')[0]!.bytes).toBeGreaterThan(0);
    for (let n = 3; n < 100; n += 1) await org.admin.ok('POST', '/api/boards', { name: `Board ${n}` });
    expect((await org.admin.call('POST', '/api/boards', { name: 'One more' })).error).toEqual({ code: 'limit' });
    expect((await org.admin.call('POST', '/api/copies')).error).toEqual({ code: 'limit' });
  });

  it('takes its room while it arrives, also if nobody asks how it goes', async () => {
    const bytes = (): number => org.server.db.all<{ bytes: number }>('SELECT bytes FROM copies')[0]!.bytes;
    await log();
    const once = bytes();
    expect(once).toBe(Buffer.byteLength(text(local.rows)));
    await log();
    expect(bytes()).toBe(2 * once);
    // What is really there.
    await org.admin.ok('GET', `/api/copies/${id}`);
    expect(bytes()).not.toBe(2 * once);
  });

  it('is given up when who began it is no longer an admin', async () => {
    const { link } = await org.admin.ok('POST', '/api/invitations', { firstName: 'Bea', lastName: 'Neri', role: 'admin' });
    const bea = new Another(org.server);
    const { id: other } = await bea.ok('POST', '/api/invitations/accept', { secret: secretOf(link), firstName: 'Bea', lastName: 'Neri', nickname: 'bea', password: PASSWORD });
    const { id: hers } = await bea.ok('POST', '/api/copies');
    await org.admin.ok('PATCH', `/api/users/${other}`, { role: 'user' });
    expect(org.server.db.all('SELECT id FROM copies')).toEqual([{ id }]);
    expect(hers).not.toBe(id);
  });

  it('is refused if there is no room, on the server or for one board', async () => {
    org.server.db.all('UPDATE boards SET bytes = 4800000000 WHERE id = ?', org.alpha);
    expect((await log()).error).toEqual({ code: 'full' });
    org.server.db.all('UPDATE boards SET bytes = 0');
    org.server.world.space = { bytes: 1, characters: 1 };
    org.server.world.restart(id);
    expect((await log()).error).toEqual({ code: 'too-large' });
    expect((await org.admin.ok('GET', `/api/copies/${id}`)).last).toBe(0);
    org.server.world.space = { bytes: 1e9, characters: 1 };
    org.server.world.restart(id);
    await log();
    await needs();
    await file();
    await needs();
    expect((await rest()).error).toEqual({ code: 'too-large' });
    expect((await raw(org.admin, 'POST', `${id}/log`, text(local.rows), null)).error).toEqual({ code: 'invalid', field: 'content-length' });
  });

  it('leaves nothing, whatever was still on its way when it was given up', async () => {
    await log();
    await needs();
    await file();
    let givenUp: Promise<unknown> = Promise.resolve();
    org.server.world.pause = async () => {
      org.server.world.pause = null;
      givenUp = org.admin.ok('DELETE', `/api/copies/${id}`);
    };
    await needs();
    await givenUp;
    expect(org.server.world.filesDb.all('SELECT * FROM uses')).toEqual([]);
    const { incoming } = org.server.world.home(id).board;
    await expect(incoming.addLog(org.adminId, new Blob([text(local.rows)]).stream())).rejects.toMatchObject({ code: 'not-found' });
    await expect(incoming.finish(id, org.adminId, new Blob([local.rest]).stream())).rejects.toMatchObject({ code: 'not-found' });
    expect(org.server.world.home(id).db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
    expect((await org.admin.call('GET', `/api/copies/${id}`)).error).toEqual({ code: 'not-found' });
  });
});

describe('what is not of a local board is refused', () => {
  const row = (change: Partial<LogRow>): unknown[] => [{ ...local.rows[0], ...change }];
  const entry = (op: unknown, undo: unknown[] = []): unknown[] => row({ entries: [{ op, undo, names: {}, quiet: false, cards: [] }] as never });

  it.each<[string, () => unknown[]]>([
    ['another user as the author', () => row({ author: org.writerId })],
    ['the server as the author', () => row({ author: null })],
    ['a user of the server among the people', () => entry({ t: 'person.add', id: org.writerId, name: 'Walter' })],
    ['a user on a card', () => entry({ t: 'card.assign', id: CARD, person: org.writerId, on: true })],
    ['a user who is mentioned', () => entry({ t: 'comment.add', card: CARD, id: newId(), text: 'x', mentions: [org.writerId] })],
    ['a user who takes the place of somebody', () => entry({ t: 'person.merge', from: LUCA, to: org.writerId })],
    ['a user in what undoes it', () => entry({ t: 'card.archive', id: CARD }, [{ t: 'card.assign', id: CARD, person: org.writerId, on: true }])],
    ['something that deletes forever in what undoes it', () => entry({ t: 'card.archive', id: CARD }, [{ t: 'card.purge', id: CARD }])],
    ['a name that is erased', () => entry({ t: 'person.erase', id: LUCA })],
    ['something that is not an op', () => entry({ t: 'board.explode' })],
    ['a hole', () => row({ first: 2 })],
    ['the same batch twice', () => [local.rows[0], { ...local.rows[1], batch: local.rows[0]!.batch }]],
    ['nothing', () => []],
  ])('in the history: %s', async (_, rows) => {
    expect((await log(rows())).error).toEqual({ code: 'invalid' });
    expect((await org.admin.ok('GET', `/api/copies/${id}`)).last).toBe(0);
  });

  it.each<[string, Parameters<typeof changed>[0]]>([
    ['another user as the author of a card', (_, __, cards) => { cards[CARD].createdBy = org.writerId; }],
    ['the server as the author of a comment', (_, __, cards) => { cards[CARD].comments[0].author = null; }],
    ['another user as the author of a comment', (_, __, cards) => { cards[CARD].comments[0].author = org.writerId; }],
    ['a user among the people', (_, board) => { board.people[org.writerId] = { id: org.writerId, name: 'Walter' }; }],
    ['a user who took the place of somebody', (_, board) => { board.merged.old000000000 = org.writerId; }],
    ['something that another can undo', (head) => { head.steps[org.writerId] = { undo: [1], redo: [] }; }],
    ['something to undo that is not there', (head) => { head.steps[org.adminId].undo = [999]; }],
    ['another board', (head) => { head.board = org.alpha; }],
    ['another length of the history', (head) => { head.seq = 1; }],
    ['another length of a file', (_, __, cards) => { cards[CARD].files[0].size = 1; }],
    ['a card in a column that is not there', (_, __, cards) => { cards[CARD].col = 'nowhere00000'; }],
  ])('on the board: %s', async (_, change) => {
    for (const each of [log, needs, file, needs]) await each();
    expect((await rest(changed(change))).error).toEqual({ code: 'invalid' });
    expect((await org.admin.ok('GET', `/api/copies/${id}`)).done).toBe(false);
    expect((await rest()).error).toBeUndefined();
  });

  it('a file that this person has not sent', async () => {
    await log();
    // Somebody else has it on a board: knowing its hash is not enough (F2-276).
    await org.server.world.keeper.put(sha, org.writerId, content.length, new Blob([content]).stream());
    org.server.world.keeper.use(sha, org.alpha, org.writerId);
    expect((await needs()).data).toEqual({ missing: [sha] });
    expect((await rest()).error).toEqual({ code: 'wrong-content' });
  });

  it('a board that is already there, or was restored', async () => {
    const { incoming } = org.server.world.home(org.alpha).board;
    await org.admin.ok('POST', `/api/boards/${org.alpha}/ticket`);
    await expect(incoming.addLog(org.adminId, new Blob([text(local.rows)]).stream())).rejects.toMatchObject({ code: 'not-allowed' });
    expect((await org.admin.call('DELETE', `/api/copies/${org.alpha}`)).error).toEqual({ code: 'not-found' });
    expect((await raw(org.admin, 'POST', `${org.alpha}/log`, text(local.rows))).error).toEqual({ code: 'not-found' });
  });
});
