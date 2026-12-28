import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../../src/model/ids';
import { assemble } from '../../src/sync/pieces';
import type { NewsRow } from '../../src/sync/rows';
import type { FromServer, Whole } from '../../src/sync/protocol';
import { cutText } from '../core/board/long-text';
import { newOrg, openBoard, PASSWORD, send, step, type TestOrg } from './helpers';
import type { Socket } from './world';

let org: TestOrg;
let admin: Socket;
let writer: Socket;
let col: string;
let card: string;

const rowsIn = (messages: readonly FromServer[]): readonly NewsRow[] => messages.flatMap((message) => (message.t === 'news' || message.t === 'welcome' ? message.rows : []));
const opsIn = (messages: readonly FromServer[]) => rowsIn(messages).flatMap(({ ops }) => ops.map(({ op }) => op));
const wholeIn = (messages: readonly FromServer[]): Whole => messages.find((message) => message.t === 'whole')!;
const stateIn = (messages: readonly FromServer[]) => assemble(org.alpha, messages.flatMap((message) => (message.t === 'part' ? [message] : [])));
/** What somebody who has never opened it receives. */
const seen = async () => stateIn((await openBoard(org, org.admin, org.alpha)).take());

beforeEach(async () => {
  org = await newOrg();
  admin = await openBoard(org, org.admin, org.alpha);
  writer = await openBoard(org, org.writer, org.alpha);
  [col, card] = [newId(), newId()];
  await send(admin, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, title: 'First', pos: 'a0' });
  admin.take();
  writer.take();
});

describe('a new board', () => {
  it('starts with its name and its people, from the server', async () => {
    const state = await seen();
    expect(state).toMatchObject({ id: org.alpha, name: 'Alpha', description: 'First' });
    expect(Object.values(state.people).map(({ id, name }) => [id, name]).sort()).toEqual([[org.adminId, 'Anna Rossi'], [org.readerId, 'Rita Rossi'], [org.writerId, 'Walter Rossi']].sort());
    const { rows } = await org.admin.ok('GET', `/api/boards/${org.alpha}/history`);
    expect(rows.at(-1)).toMatchObject({ first: 1, author: null, entries: [{ op: { t: 'person.add' } }] });
    expect(rows.some((row: { author: string; entries: { op: { t: string } }[] }) => row.author === org.adminId && row.entries[0]!.op.t === 'board.set')).toBe(true);
  });

  it('writes nothing for a board that does not exist', () => {
    const home = org.server.world.home('x'.repeat(16));
    expect(home.board.admit('ticket')).toBeNull();
    expect(home.db.all('SELECT name FROM sqlite_master')).toEqual([]);
  });
});

describe('a change', () => {
  it('reaches everybody at once, with its number, its author and the time of the server', async () => {
    const { batch, answer } = await send(writer, { t: 'card.set', id: card, title: 'Changed' });
    const [row] = rowsIn(answer);
    expect(row).toEqual({ first: row!.first, batch, author: org.writerId, at: org.server.now, kind: 'do', ops: [{ op: { t: 'card.set', id: card, title: 'Changed' }, quiet: false }] });
    expect(rowsIn(admin.take())).toEqual([row]);
    expect((await seen()).cards[card]!.title).toBe('Changed');
  });

  it('is applied once, also after a restart', async () => {
    const batch = { id: newId(), kind: 'do' as const, ops: [{ t: 'comment.add' as const, card, id: newId(), text: 'Hello' }] };
    await writer.tell({ t: 'send', batches: [batch, batch] });
    expect(writer.take().map(({ t }) => t)).toEqual(['news', 'nothing']);
    org.server.world.restart(org.alpha);
    await writer.tell({ t: 'send', batches: [batch] });
    expect(writer.take()).toEqual([{ t: 'nothing', batch: batch.id }]);
    expect((await seen()).cards[card]!.comments).toHaveLength(1);
  });

  it('skips the ops that are not valid, and tells only who sent them', async () => {
    const { answer } = await send(writer, { t: 'card.set', id: newId(), title: 'Nowhere' }, { t: 'card.set', id: card, title: 'Good' }, { t: 'no.such' }, { t: 'board.set', name: 'Mine' });
    expect(rowsIn(answer)[0]).toMatchObject({ ops: [{ op: { title: 'Good' } }], refused: [{ n: 0 }, { n: 2, why: 'malformed' }, { n: 3, why: 'not-allowed' }] });
    const nothing = await send(writer, { t: 'board.set', name: 'Mine' });
    expect(nothing.answer).toEqual([{ t: 'nothing', batch: nothing.batch, refused: [{ n: 0, why: 'not-allowed' }] }]);
  });

  it('is refused from who can only read, and people cannot be touched by hand', async () => {
    const reader = await openBoard(org, org.reader, org.alpha);
    expect(wholeIn(reader.take()).rights).toBe('read');
    const { batch, answer } = await send(reader, { t: 'card.set', id: card, title: 'No' });
    expect(answer).toEqual([{ t: 'nothing', batch, why: 'read-only' }]);
    for (const op of [{ t: 'person.set', id: org.readerId, name: 'X' }, { t: 'person.erase', id: org.readerId }, { t: 'person.remove', id: org.readerId }]) {
      expect((await send(admin, op)).answer[0], op.t).toMatchObject({ t: 'nothing', refused: [{ n: 0 }] });
    }
  });

  it('takes more than one row, if it is long', async () => {
    const texts = Array.from({ length: 160 }, () => ({ t: 'comment.add', card, id: newId(), text: '😀'.repeat(2_000) }));
    const { batch } = await send(writer, ...texts);
    expect(org.server.world.home(org.alpha).db.all('SELECT n FROM log WHERE batch = ?', batch).length).toBeGreaterThan(1);
    org.server.world.restart(org.alpha);
    expect((await seen()).cards[card]!.comments).toMatchObject(texts.map(({ id, text }) => ({ id, text })));
    expect((await org.admin.ok('GET', `/api/boards/${org.alpha}/history?count=1`)).rows[0].entries).toHaveLength(160);
  });

  it('changes nothing, neither in memory, if it cannot be written', async () => {
    const { db } = org.server.world.home(org.alpha);
    db.all("CREATE TRIGGER broken BEFORE INSERT ON blocks BEGIN SELECT RAISE(ABORT, 'disk'); END");
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await send(writer, { t: 'card.set', id: card, title: 'Lost?' });
    expect(writer.code).toBe(1011);
    expect(errors.mock.calls.flat().join(' ')).not.toContain('disk');
    errors.mockRestore();
    db.all('DROP TRIGGER broken');
    expect((await seen()).cards[card]!.title).toBe('First');
    expect(rowsIn(admin.take())).toEqual([]);
  });

  it('closes the connection if it is not in the protocol', async () => {
    await writer.tell('{"t":"what"}');
    expect(writer.code).toBe(4010);
    await admin.tell('x'.repeat(2_000_001));
    expect(admin.code).toBe(4010);
  });
});

describe('who comes back', () => {
  it('gets only what is missing', async () => {
    const { generation, seq } = wholeIn((await openBoard(org, org.writer, org.alpha)).take());
    await send(admin, { t: 'card.set', id: card, title: 'Second' });
    const back = (await openBoard(org, org.writer, org.alpha, { generation, after: seq })).take();
    expect(back).toHaveLength(1);
    expect(opsIn(back)).toEqual([{ t: 'card.set', id: card, title: 'Second' }]);
    const nothing = (await openBoard(org, org.writer, org.alpha, { generation, after: seq + 1 })).take();
    expect(nothing).toMatchObject([{ t: 'welcome', rows: [] }]);
  });

  it('gets the whole board if the log is another one, or too much is missing, and learns what had arrived', async () => {
    const { generation } = wholeIn((await openBoard(org, org.writer, org.alpha)).take());
    const { batch } = await send(writer, { t: 'card.set', id: card, title: 'Second' }, { t: 'no.such' });
    const other = (await openBoard(org, org.writer, org.alpha, { generation: 'another', after: 999, pending: [batch, newId()] })).take();
    expect(wholeIn(other).arrived).toEqual([{ batch, refused: [{ n: 1, why: 'malformed' }] }]);
    for (let n = 0; n < 501; n += 1) await send(admin, { t: 'card.set', id: card, title: `Title ${n}` });
    expect(wholeIn((await openBoard(org, org.writer, org.alpha, { generation, after: 1, pending: [batch] })).take()).arrived).toHaveLength(1);
  });

  it('gets the whole board also from a number that is not the end of a batch, or that does not exist yet', async () => {
    const { generation, seq } = wholeIn((await openBoard(org, org.writer, org.alpha)).take());
    for (const after of [seq - 1, seq + 100]) expect(wholeIn((await openBoard(org, org.writer, org.alpha, { generation, after })).take()).seq).toBe(seq);
  });
});

describe('undo and redo', () => {
  it('work from another browser of the same person, and never on what others did', async () => {
    const { batch } = await send(writer, { t: 'card.set', id: card, title: 'Mine' });
    expect((await step(admin, 'undo', batch)).answer).toMatchObject([{ t: 'nothing', why: 'gone' }]);
    org.server.world.restart(org.alpha);
    const elsewhere = await openBoard(org, org.writer, org.alpha);
    expect(wholeIn(elsewhere.take()).undo.map((row) => row.batch)).toEqual([batch]);
    const undone = await step(elsewhere, 'undo', batch);
    expect(rowsIn(undone.answer)[0]).toMatchObject({ kind: 'undo', target: batch, ops: [{ op: { t: 'card.set', title: 'First' } }] });
    await step(elsewhere, 'redo', undone.batch);
    expect((await seen()).cards[card]!.title).toBe('Mine');
  });

  it('are refused if somebody has changed the same thing since, and then go on to the one before', async () => {
    const first = await send(writer, { t: 'comment.add', card, id: newId(), text: 'Hello' });
    const second = await send(writer, { t: 'card.set', id: card, title: 'Mine' });
    await send(admin, { t: 'card.set', id: card, title: 'Theirs' });
    writer.take();
    expect((await step(writer, 'undo', second.batch)).answer).toMatchObject([{ t: 'nothing', why: 'changed' }]);
    expect(wholeIn((await openBoard(org, org.writer, org.alpha)).take()).undo.map((row) => row.batch)).toEqual([first.batch]);
    expect((await seen()).cards[card]!.title).toBe('Theirs');
  });

  it('take the saves of the same text as one, in the history too', async () => {
    const one = await send(writer, { t: 'card.set', id: card, desc: 'One' });
    org.server.now += 1_000;
    const two = await send(writer, { t: 'card.set', id: card, desc: 'One two' });
    const { rows } = await org.writer.ok('GET', `/api/boards/${org.alpha}/history?card=${card}`);
    const batches = rows.map((row: { batch: string }) => row.batch);
    expect(batches).toContain(two.batch);
    expect(batches).not.toContain(one.batch);
    await step(writer, 'undo', two.batch);
    expect((await seen()).cards[card]!.desc).toBe('');
  });
});

describe('what is deleted forever', () => {
  it('leaves no text behind, in the log and in what can be undone', async () => {
    await send(writer, { t: 'comment.add', card, id: newId(), text: 'Very secret' });
    await send(writer, { t: 'card.archive', id: card });
    await send(admin, { t: 'card.purge', id: card });
    const { db } = org.server.world.home(org.alpha);
    expect(JSON.stringify([db.all('SELECT * FROM log'), db.all('SELECT * FROM blocks'), db.all('SELECT * FROM steps')])).not.toContain('Very secret');
    const { undo } = wholeIn((await openBoard(org, org.writer, org.alpha)).take());
    expect(undo).toEqual([]);
    const { generation } = wholeIn((await openBoard(org, org.writer, org.alpha)).take());
    expect(wholeIn((await openBoard(org, org.writer, org.alpha, { generation, after: 5 })).take())).toBeDefined();
  });
});

describe('the history', () => {
  it('is read a page at a time, from the last action', async () => {
    for (let n = 0; n < 5; n += 1) await send(writer, { t: 'comment.add', card, id: newId(), text: `Comment ${n}` });
    const page = await org.reader.ok('GET', `/api/boards/${org.alpha}/history?count=2`);
    expect(page.rows.map((row: { entries: { op: { text: string } }[] }) => row.entries[0]!.op.text)).toEqual(['Comment 4', 'Comment 3']);
    expect(page.next).toBe(page.rows[1].first);
    const rest = await org.reader.ok('GET', `/api/boards/${org.alpha}/history?before=${page.next}&card=${card}`);
    expect(rest.rows).toHaveLength(4);
    expect(rest.next).toBeNull();
    expect((await org.reader.call('GET', `/api/boards/${org.alpha}/history?count=1000`)).error?.code).toBe('invalid');
    expect((await org.reader.call('GET', `/api/boards/${org.alpha}/history?what=1`)).error?.code).toBe('invalid');
  });

  it('of a card has also the actions about very many', async () => {
    const cards = Array.from({ length: 60 }, () => newId());
    await send(writer, ...cards.map((id, n) => ({ t: 'card.add', id, col, title: `Card ${n}`, pos: `b${String(n).padStart(2, '0')}V` })));
    const { rows } = await org.reader.ok('GET', `/api/boards/${org.alpha}/history?card=${cards[30]}`);
    expect(rows).toHaveLength(1);
    expect((await org.reader.ok('GET', `/api/boards/${org.alpha}/history?card=${card}`)).rows).toHaveLength(1);
  });
});

describe('when the rights change', () => {
  const give = (user: string, rights: string | null) => org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${user}`, { rights });

  it('the open connections follow at once', async () => {
    await give(org.writerId, 'read');
    expect(writer.take()).toEqual([{ t: 'rights', rights: 'read' }]);
    expect((await send(writer, { t: 'card.set', id: card, title: 'No' })).answer).toMatchObject([{ why: 'read-only' }]);
    await give(org.writerId, null);
    expect(writer.code).toBe(4003);
    expect(admin.code).toBeNull();
    expect((await seen()).people[org.writerId]).toMatchObject({ name: 'Walter Rossi' });
  });

  it('a new person appears on the board, and a new name too', async () => {
    await give(org.otherId, 'edit');
    expect(opsIn(admin.take())).toEqual([{ t: 'person.add', id: org.otherId, name: 'Olga Rossi', nickname: 'olga' }]);
    await org.other.ok('PATCH', '/api/me', { lastName: 'Verdi' });
    expect(opsIn(admin.take())).toEqual([{ t: 'person.set', id: org.otherId, name: 'Olga Verdi', nickname: 'olga' }]);
  });

  it('a new nickname too, and who is gone leaves theirs to somebody else', async () => {
    const rename = (browser: typeof org.other, nickname: string) => browser.ok('PUT', '/api/me/nickname', { nickname, password: PASSWORD });
    await give(org.otherId, 'edit');
    await rename(org.other, 'olga.r');
    expect(opsIn(admin.take()).at(-1)).toEqual({ t: 'person.set', id: org.otherId, name: 'Olga Rossi', nickname: 'olga.r' });
    await give(org.otherId, null);
    await rename(org.other, 'olga');
    admin.take();
    await rename(org.writer, 'olga.r');
    expect(opsIn(admin.take())).toEqual([{ t: 'person.set', id: org.otherId, name: 'Olga Rossi' }, { t: 'person.set', id: org.writerId, name: 'Walter Rossi', nickname: 'olga.r' }]);
  });

  it('who is removed, or signs out, is out at once', async () => {
    const second = await openBoard(org, org.writer, org.alpha);
    await org.writer.ok('POST', '/api/sign-out');
    expect([writer.code, second.code]).toEqual([4001, 4001]);
    await org.admin.ok('DELETE', `/api/users/${org.readerId}`, { erase: false });
    expect(admin.code).toBeNull();
    expect((await seen()).people[org.readerId]!.name).toBe('Rita Rossi');
  });

  it('what was still on its way from a closed connection does not count', async () => {
    await org.writer.ok('POST', '/api/sign-out');
    await writer.tell({ t: 'send', batches: [{ id: newId(), kind: 'do', ops: [{ t: 'card.set', id: card, title: 'Late' }] }] });
    expect((await seen()).cards[card]!.title).toBe('First');
  });

  it('the other sessions end when the password changes, and this one does not', async () => {
    const { Browser } = await import('./helpers');
    const elsewhere = new Browser(org.server, '203.0.113.9');
    await elsewhere.ok('POST', '/api/sign-in', { nickname: 'walter', password: PASSWORD });
    const other = await openBoard(org, elsewhere, org.alpha);
    await org.writer.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    expect([writer.code, other.code]).toEqual([null, 4001]);
  });

  it('an admin who becomes a user loses the board', async () => {
    await org.admin.ok('PATCH', `/api/users/${org.otherId}`, { role: 'admin' });
    const other = await openBoard(org, org.other, org.alpha);
    await org.admin.ok('PATCH', `/api/users/${org.otherId}`, { role: 'user' });
    expect(other.code).toBe(4003);
  });

  it('a name can be erased everywhere, history included', async () => {
    await send(writer, { t: 'card.assign', id: card, person: org.writerId, on: true }, { t: 'card.set', id: card, title: 'By Walter' });
    await org.admin.ok('DELETE', `/api/users/${org.writerId}`, { erase: true });
    const { db } = org.server.world.home(org.alpha);
    expect(JSON.stringify([db.all('SELECT * FROM log'), db.all('SELECT * FROM blocks')])).not.toContain('Walter Rossi');
    expect((await seen()).people[org.writerId]).toMatchObject({ erased: true });
  });

  it('a board that does not answer is told later', async () => {
    org.server.world.down.boards = true;
    await give(org.writerId, null);
    expect(writer.code).toBeNull();
    org.server.world.down.boards = false;
    await org.server.wake();
    expect(writer.code).toBe(4003);
  });

  it('old news never take the place of new ones', async () => {
    const { board } = org.server.world.home(org.alpha);
    const start = { by: org.adminId, name: 'Old', description: '', color: null };
    board.tell(org.alpha, { version: 1, start, people: [], erased: [], ended: [] });
    expect([admin.code, writer.code]).toEqual([null, null]);
  });
});

describe('a ticket', () => {
  it('works once, for 30 seconds, and only while the session does', async () => {
    const ticket = async (): Promise<string> => (await org.writer.ok('POST', `/api/boards/${org.alpha}/ticket`)).ticket;
    const { world } = org.server;
    const once = await ticket();
    expect(world.connect(org.alpha, once)).not.toBeNull();
    expect(world.connect(org.alpha, once)).toBeNull();
    const late = await ticket();
    org.server.now += 30_000;
    expect(world.connect(org.alpha, late)).toBeNull();
    const other = await ticket();
    expect(world.connect(org.beta, other)).toBeNull();
    const ended = await ticket();
    await org.writer.ok('POST', '/api/sign-out');
    expect(world.connect(org.alpha, ended)).toBeNull();
  });
});

describe('the name of a board', () => {
  it('changed from the board, or from outside, is the same in both places', async () => {
    await send(admin, { t: 'board.set', name: 'From the board', color: 'teal' });
    expect(await org.reader.ok('GET', `/api/boards/${org.alpha}`)).toMatchObject({ name: 'From the board', color: 'teal' });
    await org.admin.ok('PATCH', `/api/boards/${org.alpha}`, { description: 'From outside' });
    expect(await seen()).toMatchObject({ name: 'From the board', description: 'From outside' });
    expect(opsIn(writer.take()).at(-1)).toEqual({ t: 'board.set', description: 'From outside' });
  });

  it('reaches the list later, if the Org does not answer', async () => {
    const { world } = org.server;
    world.down.org = true;
    await send(admin, { t: 'board.set', name: 'New' });
    expect((await org.reader.ok('GET', `/api/boards/${org.alpha}`)).name).toBe('Alpha');
    world.down.org = false;
    expect(world.home(org.alpha).wakeAt).not.toBeNull();
    await world.wake(org.alpha);
    expect((await org.reader.ok('GET', `/api/boards/${org.alpha}`)).name).toBe('New');
  });
});

describe('a board that is deleted', () => {
  it('closes, and leaves nothing', async () => {
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect([admin.code, writer.code]).toEqual([4004, 4004]);
    expect(org.server.world.home(org.alpha).db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([]);
    expect(org.server.db.all('SELECT * FROM deleted_boards')).toEqual([]);
  });

  it('is deleted later if it does not answer, and meanwhile nobody can open it', async () => {
    const { world } = org.server;
    world.down.boards = true;
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect((await org.admin.call('POST', `/api/boards/${org.alpha}/ticket`)).error?.code).toBe('not-found');
    world.down.boards = false;
    await org.server.wake();
    expect(admin.code).toBe(4004);
  });
});

describe('a board without space', () => {
  it('refuses everything except deleting forever', async () => {
    await send(admin, { t: 'card.archive', id: card });
    org.server.world.space = { ...org.server.world.space, bytes: 1 };
    org.server.world.restart(org.alpha);
    expect((await send(writer, { t: 'card.set', id: card, title: 'More' })).answer).toMatchObject([{ t: 'nothing', why: 'full' }]);
    expect(rowsIn((await send(writer, { t: 'card.purge', id: card })).answer)).toHaveLength(1);
  });
});

it('a text is never cut in the middle of a character', () => {
  const text = `a${'😀'.repeat(10)}`;
  const pieces = cutText(text, 4);
  expect(pieces.join('')).toBe(text);
  expect(pieces.every((piece) => piece.isWellFormed() && piece.length <= 4)).toBe(true);
  expect(cutText('')).toEqual([]);
});
