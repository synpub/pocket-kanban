import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { CLOSED } from '../../src/sync/protocol';
import { newOrg, openBoard, send, step, type Browser, type TestOrg } from './helpers';
import type { Socket } from './world';

const DAY = 24 * 60 * 60_000;
let org: TestOrg;
let admin: Socket;
let writer: Socket;
const [todo, done, shipped, card, other] = [newId(), newId(), newId(), newId(), newId()];

const list = async (browser: Browser) => (await browser.ok('GET', '/api/me/notices')) as readonly Record<string, unknown>[];
const brief = async (browser: Browser) => (await list(browser)).map(({ kind, title, more, author }) => [kind, title, more, author]);
const unread = async (browser: Browser): Promise<number> => (await browser.ok('GET', '/api/me/notices/unread')).unread;
const wish = (browser: Browser, ...kinds: readonly string[]) => browser.ok('PUT', `/api/boards/${org.alpha}/wishes`, { kinds });
const newCard = (id: string, title: string, col = todo) => ({ t: 'card.add', id, col, pos: 'a0', title });
const comment = (text: string, ...mentions: readonly string[]) => ({ t: 'comment.add', card, id: newId(), text, mentions });

beforeEach(async () => {
  org = await newOrg();
  admin = await openBoard(org, org.admin, org.alpha);
  writer = await openBoard(org, org.writer, org.alpha);
  await send(admin, { t: 'col.add', id: todo, name: 'To do', pos: 'a0' }, { t: 'col.add', id: done, name: 'Done', pos: 'a1', done: true }, { t: 'col.add', id: shipped, name: 'Shipped', pos: 'a2', done: true });
  await send(admin, newCard(card, 'Pay the rent'), newCard(other, 'Call Bob'));
  org.server.now += 1_000;
});

describe('what each person is told', () => {
  it('that a card was assigned to them', async () => {
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    expect(await list(org.writer)).toEqual([{
      board: org.alpha, boardName: 'Alpha', card, title: 'Pay the rent', kind: 'assigned', more: 0, author: 'Anna Rossi', at: org.server.now, seq: expect.any(Number), read: false,
    }]);
    expect(await list(org.reader)).toEqual([]);
    expect(await list(org.admin)).toEqual([]);
  });

  it('nothing about what they did themselves, nor about being taken off', async () => {
    await send(writer, { t: 'card.assign', id: card, person: org.writerId, on: true }, comment('For me', org.writerId), { t: 'card.move', id: card, col: done, pos: 'a0' });
    expect(await list(org.writer)).toEqual([]);
    await org.admin.ok('POST', '/api/me/notices/read', { until: org.server.now });
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: false });
    expect(await list(org.writer)).toEqual([]);
  });

  it('that they were mentioned, only the first time', async () => {
    const id = newId();
    await send(admin, { t: 'comment.add', card, id, text: '@Walter', mentions: [org.writerId] });
    await send(admin, { t: 'comment.set', card, id, text: '@Walter and @Rita', mentions: [org.writerId, org.readerId] });
    expect(await brief(org.writer)).toEqual([['mentioned', 'Pay the rent', 0, 'Anna Rossi']]);
    expect(await brief(org.reader)).toEqual([['mentioned', 'Pay the rent', 0, 'Anna Rossi']]);
  });

  it('that they were mentioned in a description, but not if only something else changes', async () => {
    await send(admin, { t: 'card.set', id: card, desc: 'Ask @walter', mentions: [org.writerId] });
    await send(admin, { t: 'card.set', id: card, desc: 'Ask @walter now' }, { t: 'card.set', id: card, title: 'Pay the rent', mentions: [org.readerId] });
    await send(admin, { t: 'card.set', id: card, title: 'Pay the rent', desc: 'Ask @walter now', mentions: [org.readerId] });
    expect(await brief(org.writer)).toEqual([['mentioned', 'Pay the rent', 0, 'Anna Rossi']]);
    expect(await brief(org.reader)).toEqual([]);
  });

  it('that a card was completed, but not when it was already', async () => {
    await send(writer, { t: 'card.move', id: card, col: done, pos: 'a0' });
    await send(writer, { t: 'card.move', id: card, col: shipped, pos: 'a0' });
    await send(writer, { t: 'card.move', id: card, col: todo, pos: 'a0' });
    expect(await brief(org.admin)).toEqual([['done', 'Pay the rent', 0, 'Walter Rossi']]);
    expect(await brief(org.reader)).toEqual([['done', 'Pay the rent', 0, 'Walter Rossi']]);
  });

  it('nothing about a card that went there and back in the same change', async () => {
    await send(writer, { t: 'card.move', id: card, col: done, pos: 'a0' }, { t: 'card.move', id: card, col: todo, pos: 'a0' });
    expect(await list(org.admin)).toEqual([]);
  });

  it('of new cards and comments only if they want to', async () => {
    const add = () => send(writer, newCard(newId(), 'New one'), comment('Nice'));
    await add();
    expect(await list(org.admin)).toEqual([]);
    await wish(org.admin, 'created', 'commented');
    org.server.now += 1;
    await add();
    expect((await brief(org.admin)).toSorted()).toEqual([['commented', 'Pay the rent', 0, 'Walter Rossi'], ['created', 'New one', 0, 'Walter Rossi']]);
    await wish(org.admin);
    await add();
    expect(await list(org.admin)).toHaveLength(2);
  });

  it('only the most important thing about each card, and once for many cards', async () => {
    await wish(org.reader, 'mentioned', 'assigned', 'commented', 'created');
    const more = Array.from({ length: 5 }, () => newId());
    await send(admin, comment('@Rita', org.readerId), ...more.flatMap((id, n) => [newCard(id, `Card ${n}`), { t: 'card.assign', id, person: org.readerId, on: true }]));
    expect((await brief(org.reader)).toSorted()).toEqual([['assigned', 'Card 0', 4, 'Anna Rossi'], ['mentioned', 'Pay the rent', 0, 'Anna Rossi']]);
  });

  it('nothing about undoing and redoing', async () => {
    const { batch } = await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    await step(admin, 'undo', batch);
    await step(admin, 'redo', batch);
    expect(await list(org.writer)).toHaveLength(1);
  });

  it('nothing about a board that they cannot see', async () => {
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });
    expect(await list(org.writer)).toEqual([]);
    expect(await unread(org.writer)).toBe(0);
    await send(admin, comment('@Walter', org.writerId));
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: 'read' });
    expect(await brief(org.writer)).toEqual([['assigned', 'Pay the rent', 0, 'Anna Rossi']]);
  });
});

describe('the list', () => {
  const assign = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      org.server.now += 1_000;
      await send(admin, comment(`Look ${i}`, org.writerId));
    }
  };

  it('knows which ones have been read: those of a card, or all until a moment', async () => {
    await assign(2);
    org.server.now += 1;
    await send(admin, { t: 'card.assign', id: other, person: org.writerId, on: true });
    expect(await unread(org.writer)).toBe(3);
    expect(await org.writer.ok('POST', '/api/me/notices/read', { board: org.alpha, card })).toEqual({ unread: 1, latest: [expect.objectContaining({ card: other })] });
    const seen = org.server.now;
    await assign(1);
    expect((await org.writer.ok('POST', '/api/me/notices/read', { until: seen })).unread).toBe(1);
    expect((await list(org.writer)).map(({ read }) => read)).toEqual([false, true, true, true]);
    expect((await org.writer.call('POST', '/api/me/notices/read', {})).error?.code).toBe('invalid');
  });

  it('keeps the last 200, of the last 90 days', async () => {
    await assign(203);
    expect(await list(org.writer)).toHaveLength(200);
    expect(await unread(org.writer)).toBe(200);
    expect((await org.writer.ok('GET', '/api/me/notices/unread')).latest).toHaveLength(10);
    org.server.now += 91 * DAY;
    await org.writer.ok('POST', '/api/sign-in', { nickname: 'walter', password: 'plum-Tractor-42' });
    expect(await list(org.writer)).toEqual([]);
    await org.admin.ok('POST', '/api/sign-in', { nickname: 'anna', password: 'plum-Tractor-42' });
    admin = await openBoard(org, org.admin, org.alpha);
    await assign(1);
    expect(org.server.db.all('SELECT count(*) AS n FROM notices')).toEqual([{ n: 1 }]);
  });

  it('says nothing more of a card deleted forever, nor of a deleted board', async () => {
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true }, { t: 'card.assign', id: other, person: org.writerId, on: true });
    org.server.now += 1;
    await send(admin, comment('@Walter', org.writerId));
    await send(admin, { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    expect(JSON.stringify(org.server.db.all('SELECT * FROM notices'))).not.toContain('rent');
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect(org.server.db.all('SELECT * FROM notices')).toEqual([]);
  });

  it('has no name of who was erased, and nothing of who has left', async () => {
    await send(writer, { t: 'card.assign', id: card, person: org.adminId, on: true });
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    await org.admin.ok('DELETE', `/api/users/${org.writerId}`, { erase: true });
    expect(await brief(org.admin)).toEqual([['assigned', 'Pay the rent', 0, null]]);
    expect(org.server.db.all('SELECT * FROM notices WHERE user = ?', org.writerId)).toEqual([]);
  });

  it('is not lost if the Org does not answer, and does not repeat itself', async () => {
    org.server.world.down.org = true;
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    expect(await list(org.writer)).toEqual([]);
    org.server.world.restart(org.alpha);
    org.server.world.down.org = false;
    await org.server.world.wake(org.alpha);
    await org.server.world.wake(org.alpha);
    expect(await list(org.writer)).toHaveLength(1);
    expect(org.server.world.home(org.alpha).db.all('SELECT * FROM outbox')).toEqual([]);
  });
});

describe('what to be told about', () => {
  it('is chosen by each person for each board, and remembered only if it is not the usual', async () => {
    expect(await org.writer.ok('GET', '/api/me/wishes')).toEqual([]);
    await wish(org.writer, 'created', 'mentioned');
    expect(await org.writer.ok('GET', '/api/me/wishes')).toEqual([{ board: org.alpha, kinds: ['mentioned', 'created'] }]);
    expect(await org.reader.ok('GET', '/api/me/wishes')).toEqual([]);
    await wish(org.writer, 'done', 'mentioned', 'assigned');
    expect(await org.writer.ok('GET', '/api/me/wishes')).toEqual([]);
    expect((await org.writer.call('PUT', `/api/boards/${org.alpha}/wishes`, { kinds: ['everything'] })).error?.code).toBe('invalid');
  });

  it('counts at once', async () => {
    await wish(org.writer);
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    expect(await list(org.writer)).toEqual([]);
  });
});

describe('the line', () => {
  it('rings for who has something new, on every page of theirs', async () => {
    const line = await org.server.lines.open(org.writer);
    const others = await org.server.lines.open(org.reader);
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    expect(line.received).toEqual(['news']);
    expect(others.received).toEqual([]);
  });

  it('rings also when something was read elsewhere', async () => {
    await send(admin, { t: 'card.assign', id: card, person: org.writerId, on: true });
    const line = await org.server.lines.open(org.writer);
    await org.writer.ok('POST', '/api/me/notices/read', { until: org.server.now });
    expect(line.received).toEqual(['news']);
    await org.writer.ok('POST', '/api/me/notices/read', { until: org.server.now });
    expect(line.received).toEqual(['news']);
  });

  it('opens with a ticket that works once, and closes with the session', async () => {
    const { ticket } = await org.writer.ok('POST', '/api/me/line');
    expect(org.server.lines.admit(ticket)).toMatchObject({ user: org.writerId });
    expect(org.server.lines.admit(ticket)).toBeNull();
    org.server.now += 31_000;
    const late = (await org.writer.ok('POST', '/api/me/line')).ticket;
    org.server.now += 31_000;
    expect(org.server.lines.admit(late)).toBeNull();
    const line = await org.server.lines.open(org.writer);
    await org.writer.ok('POST', '/api/sign-out');
    expect(line.code).toBe(CLOSED.signedOut);
  });
});
