import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { newOrg, openBoard, send, type TestOrg } from '../server/tests/helpers';
import type { TestLine } from '../server/tests/lines';
import { clearAlert, heard, openAlert, showBadge } from '../src/background/unread';
import { findMentions, matching, mentionBefore, mentionsIn } from '../src/board/mentions';
import { NOTICE_WORDS } from '../src/i18n/notices';
import { newId } from '../src/model/ids';
import type { Notice, Unread } from '../src/org/answers';
import { alertFor, noticePieces, noticeText } from '../src/org/notice-text';
import { areUsual, inOrder } from '../src/org/notices';
import type { ConnectedServer } from '../src/org/server-record';
import { db } from '../src/storage/db';
import { changeServer, readServer, saveServer } from '../src/storage/servers';
import { Bell } from '../src/sync/bell';
import { Unreachable, type WireEvents } from '../src/sync/remote';
import { sharedAddress, targetOf, webAddress } from '../src/ui/places';
import { fakeAction } from './fake-action';
import { QUICK, until } from './sync-world';

const notice = (more: Partial<Notice> = {}): Notice => ({ board: 'b', boardName: 'Home', card: 'c', title: 'Pay', kind: 'assigned', more: 0, author: 'Anna Rossi', at: 10, seq: 1, read: false, ...more });
const en = NOTICE_WORDS.en;

describe('mentions', () => {
  const people = [{ id: 'anna', name: 'Anna Rossi' }, { id: 'long', name: 'Anna Rossini' }, { id: 'jose', name: 'José' }, { id: 'jose2', name: 'José' }];

  it('are the whole names after an @', () => {
    expect(mentionsIn('@Anna Rossi, look. And you, @Anna Rossini?', people)).toEqual(['anna', 'long']);
    expect(mentionsIn('(@Anna Rossi) @Anna Rossi', people)).toEqual(['anna']);
    // The longest name wins, whoever it is.
    expect(mentionsIn('@Ann Marie', [{ id: 'ann', name: 'Ann' }, { id: 'me', name: 'Ann Marie' }])).toEqual(['me']);
    expect(mentionsIn('Anna Rossi, a@Anna Rossi, @Anna, @Anna Rossina', people)).toEqual([]);
  });
  it('are of everybody with that name', () => expect(mentionsIn('@José!', people)).toEqual(['jose', 'jose2']));
  it('are found where they are', () => expect(findMentions('Hi @Anna Rossi.', people)).toEqual([{ at: 3, end: 14, id: 'anna', name: 'Anna Rossi' }]));
  it('are also the nicknames, whole and without minding the capitals', () => {
    const users = [{ id: 'luca', name: 'Luca Bianchi', nickname: 'luca' }, { id: 'neri', name: 'Luca Neri', nickname: 'luca.neri' }, { id: 'dash', name: 'Eva', nickname: 'e-v' }];
    expect(mentionsIn('@luca. @Luca.Neri, (@e-v) @luca', users)).toEqual(['luca', 'neri', 'dash']);
    expect(mentionsIn('@Luca Bianchi', users)).toEqual(['luca']);
    expect(mentionsIn('@luca.verdi @luca-x @lucas a@luca @e-', users)).toEqual([]);
    expect(findMentions('@LUCA', users)).toEqual([{ at: 0, end: 5, id: 'luca', name: 'Luca Bianchi' }]);
    expect(matching(users, 'luca.').map(({ id }) => id)).toEqual(['neri']);
    expect(matching(users, 'E-').map(({ id }) => id)).toEqual(['dash']);
  });

  it.each([['@', ''], ['Hello @an', 'an'], ['(@Anna Ro', 'Anna Ro'], ['a@b', null], ['@ no', null], ['@Anna  and', null], ['nothing', null], ['@a\nb', null]])('while typing %j the search is %j', (text, query) => {
    expect(mentionBefore(text)).toBe(query);
  });
  it('are proposed from any word of the name, without minding the accents', () => {
    expect(matching(people, 'jose').map(({ id }) => id)).toEqual(['jose', 'jose2']);
    expect(matching(people, 'ross').map(({ id }) => id)).toEqual(['anna', 'long']);
    expect(matching(people, 'x')).toEqual([]);
    expect(matching(Array.from({ length: 20 }, (_, n) => ({ id: String(n), name: 'Bob' })), '')).toHaveLength(8);
  });
});

describe('in words', () => {
  it('a notice says who, what and on which card', () => {
    expect(noticeText(en, notice())).toBe('Anna Rossi assigned “Pay” to you');
    expect(noticeText(en, notice({ kind: 'done', author: null, more: 2 }))).toBe('Former member completed “Pay” and 2 other cards');
    expect(noticePieces(en, notice({ more: 1 }))).toEqual([
      { text: 'Anna Rossi', strong: true }, { text: ' assigned “', strong: false }, { text: 'Pay', strong: true }, { text: '” to you', strong: false }, { text: ' and 1 other card', strong: false },
    ]);
  });
  it('a system notification is one, for many', () => {
    expect(alertFor(en, [notice()])).toEqual({ title: 'Home', body: 'Anna Rossi assigned “Pay” to you', card: { board: 'b', card: 'c' } });
    const { title, body, card } = alertFor(en, ['1', '2', '3', '4'].map((id) => notice({ card: id, title: id })));
    expect([title, body.split('\n').length, card]).toEqual(['4 new notifications', 3, null]);
    expect(alertFor(en, [notice()], 12)).toMatchObject({ title: '12 new notifications', card: null });
  });
  it('the usual wishes are known in any order', () => {
    expect([areUsual(['done', 'assigned', 'mentioned']), areUsual([])]).toEqual([true, false]);
    expect(inOrder(['created', 'mentioned'])).toEqual(['mentioned', 'created']);
  });
});

it('an address can lead to a card', () => {
  expect(targetOf(new URL(sharedAddress('acme', 'b', 'c'), 'http://x').hash)).toEqual({ board: 'b', card: 'c' });
  expect(targetOf(new URL(webAddress('b', 'c'), 'http://x').hash)).toEqual({ board: 'b', card: 'c' });
  expect([targetOf('#b'), targetOf('')]).toEqual([{ board: 'b', card: null }, null]);
});

describe('in the extension', () => {
  const create = vi.fn(async () => 'id');
  const clear = vi.fn(async () => true);
  let badge: () => string;
  let allowed: boolean;
  const server = (id: string, more: Partial<ConnectedServer> = {}): ConnectedServer => ({
    id, publicKey: 'x', origin: 'https://a.example', org: 'Acme', user: { id: 'u:1', firstName: 'A', lastName: 'B', nickname: 'ab', role: 'user' }, session: 's', boards: [], last: null, ...more,
  });
  const unread = (...latest: readonly Notice[]): Unread => ({ unread: latest.length, latest: [...latest] });

  beforeEach(async () => {
    fakeBrowser.reset();
    vi.clearAllMocks();
    badge = fakeAction();
    allowed = true;
    Object.assign(fakeBrowser.permissions, { contains: async () => allowed });
    Object.assign(fakeBrowser, { notifications: { create, clear } });
    Object.assign(fakeBrowser.runtime, { getContexts: async () => [] });
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation(((path: string) => `chrome-extension://test${path}`) as never);
    await (await db()).clear('servers');
    await saveServer(server('one', { alerts: true, noticed: 5 }));
    await saveServer(server('two', { unread: 3 }));
  });

  it('the icon counts all the servers', async () => {
    await heard('one', unread(notice()), false);
    expect(badge()).toBe('4');
    await changeServer('two', { unread: 200 });
    await showBadge();
    expect(badge()).toBe('99+');
    await changeServer('two', { session: null });
    await heard('one', unread(), false);
    expect(badge()).toBe('');
  });

  it('a system notification is shown once, only for what is new', async () => {
    await heard('one', unread(notice({ at: 10 }), notice({ at: 4, card: 'old' })), false);
    expect(create).toHaveBeenCalledExactlyOnceWith('notices:one', expect.objectContaining({ title: 'Home', message: 'Anna Rossi assigned “Pay” to you', contextMessage: 'Acme' }));
    await heard('one', unread(notice({ at: 10 })), false);
    expect(create).toHaveBeenCalledTimes(1);
    await changeServer('one', { language: 'it' });
    await heard('one', unread(notice({ at: 11 })), false);
    expect(create).toHaveBeenLastCalledWith('notices:one', expect.objectContaining({ message: 'Anna Rossi ti ha assegnato “Pay”' }));
  });

  it('is not shown to who is looking, has not turned them on, or no longer allows them', async () => {
    await heard('one', unread(notice()), true);
    await heard('two', unread(notice()), false);
    allowed = false;
    await heard('one', unread(notice({ at: 20 })), false);
    await clearAlert('one');
    await heard('gone', unread(notice()), false);
    expect(create).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(await readServer('gone')).toBeNull();
  });

  it('is not shown if another page of that server is in front of the person', async () => {
    const [tab, window] = [{ active: true }, { focused: true }];
    Object.assign(fakeBrowser.runtime, { getContexts: async () => [{ tabId: 1, windowId: 2, documentUrl: 'chrome-extension://test/shared.html?server=one#b' }] });
    Object.assign(fakeBrowser.tabs, { get: async () => tab });
    Object.assign(fakeBrowser.windows, { get: async () => window });
    await heard('one', unread(notice({ at: 10 })), false);
    expect(create).not.toHaveBeenCalled();
    window.focused = false;
    await heard('one', unread(notice({ at: 11 })), false);
    expect(create).toHaveBeenCalledTimes(1);
    Object.assign(fakeBrowser.tabs, { get: () => Promise.reject(new Error('No tab')) });
    // There are more than those that are known here.
    await heard('one', { unread: 30, latest: [notice({ at: 12 })] }, false);
    expect(create).toHaveBeenLastCalledWith('notices:one', expect.objectContaining({ title: '30 new notifications' }));
  });

  it('goes away when everything has been read', async () => {
    await heard('one', unread(), true);
    expect(clear).toHaveBeenCalledWith('notices:one');
  });

  it('leads to the card, or to the list', async () => {
    const open = vi.fn();
    const [update, front] = [vi.fn(), vi.fn()];
    let tabs: object[] = [];
    Object.assign(fakeBrowser.runtime, { getContexts: async () => tabs });
    Object.assign(fakeBrowser.tabs, { create: open, update });
    Object.assign(fakeBrowser.windows, { update: front });
    await heard('one', unread(notice()), false);
    await openAlert('notices:one');
    expect(open).toHaveBeenLastCalledWith({ url: 'chrome-extension://test/shared.html?server=one#b/c' });
    await heard('one', unread(notice({ at: 20 }), notice({ at: 21, card: 'd' })), false);
    await openAlert('notices:one');
    expect(open).toHaveBeenLastCalledWith({ url: 'chrome-extension://test/shared.html?server=one#/notices' });
    await openAlert('something else');
    await openAlert('notices:gone');
    expect(open).toHaveBeenCalledTimes(2);
    // Where that server is already open, the page stays as it is.
    tabs = [{ tabId: 1, windowId: 2, documentUrl: 'chrome-extension://test/shared.html?server=two#b' }, { tabId: 3, windowId: 4, documentUrl: 'chrome-extension://test/shared.html?server=one#x' }];
    await openAlert('notices:one');
    expect(update).toHaveBeenCalledExactlyOnceWith(3, { active: true, url: 'chrome-extension://test/shared.html?server=one#/notices' });
    expect(front).toHaveBeenCalledExactlyOnceWith(4, { focused: true });
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('the bell', () => {
  let org: TestOrg;
  let line: TestLine | null;
  let bell: Bell;
  const heardOf: number[] = [];
  const [over, onError] = [vi.fn(), vi.fn()];
  const ask = (): Promise<Unread> => org.writer.ok('GET', '/api/me/notices/unread');
  /** As the network would do. */
  const connect = async ({ onText, onClose }: WireEvents) => {
    const answer = await org.writer.call('POST', '/api/me/line');
    if (answer.error) throw new Unreachable('signed-out');
    const opened = org.server.lines.connect(answer.data.ticket)!;
    line = opened;
    vi.spyOn(opened, 'send').mockImplementation((text) => queueMicrotask(() => onText(text)));
    const close = opened.close.bind(opened);
    vi.spyOn(opened, 'close').mockImplementation((code) => { close(code); onClose(code); });
    return { send: () => {}, close: () => close(1000) };
  };
  const assign = async () => {
    const socket = await openBoard(org, org.admin, org.alpha);
    const [col, card] = [newId(), newId()];
    await send(socket, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, pos: 'a0', title: 'Pay' }, { t: 'card.assign', id: card, person: org.writerId, on: true });
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    org = await newOrg();
    heardOf.length = 0;
    line = null;
    bell = new Bell({ connect }, ask, { onUnread: ({ unread }) => heardOf.push(unread), onOver: over, onError }, QUICK);
    await until(() => heardOf.length === 1);
  });
  afterEach(() => bell.close());

  it('tells how many there are, at the beginning and at each ring', async () => {
    expect(heardOf).toEqual([0]);
    await assign();
    await until(() => heardOf.at(-1) === 1);
  });

  it('opens another line when this one is closed, and asks what it has missed', async () => {
    const first = line;
    line!.close(1012);
    await assign();
    await until(() => heardOf.at(-1) === 1);
    expect(line).not.toBe(first);
  });

  it('stops when the session is over', async () => {
    await org.writer.ok('POST', '/api/sign-out');
    await until(() => over.mock.calls.length > 0);
    expect(onError).not.toHaveBeenCalled();
  });

  it('hears also that there is less', async () => {
    await assign();
    await until(() => heardOf.at(-1) === 1);
    const { card } = (await ask()).latest[0]!;
    await send(await openBoard(org, org.admin, org.alpha), { t: 'card.archive', id: card }, { t: 'card.purge', id: card });
    await until(() => heardOf.at(-1) === 0);
  });

  it('asks once more after a failure', async () => {
    const asking = vi.fn(() => Promise.reject(new Error('no')));
    const failing = new Bell({ connect }, asking, { onUnread: () => {}, onOver: over, onError }, QUICK, 10);
    await until(() => asking.mock.calls.length === 2);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(asking).toHaveBeenCalledTimes(2);
    failing.close();
  });

  it('says nothing more once closed, and tells what goes wrong', async () => {
    const failing = new Bell({ connect }, () => Promise.reject(new Error('no')), { onUnread: () => {}, onOver: over, onError }, QUICK);
    await until(() => onError.mock.calls.length > 0);
    failing.close();
    await failing.look();
    failing.hurry();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
