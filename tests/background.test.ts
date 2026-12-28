import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { newOrg, openBoard, ORIGIN, send, type TestOrg } from '../server/tests/helpers';
import { visitInBackground, wakeWorker } from '../src/background/messages';
import { Rounds } from '../src/background/rounds';
import { startWorker } from '../src/background/start';
import { capture } from '../src/capture/add';
import { openLastBoard } from '../src/capture/open-board';
import { lastPlace } from '../src/capture/place';
import { listTargets, stateOf } from '../src/capture/targets';
import { newId } from '../src/model/ids';
import { cardsIn, columnsOf } from '../src/model/select';
import type { Unread } from '../src/org/answers';
import { OrgError } from '../src/org/error';
import type { ConnectedServer } from '../src/org/server-record';
import { createBoard } from '../src/storage/boards';
import { db } from '../src/storage/db';
import { changeServer, readServer, saveServer } from '../src/storage/servers';
import { countUnsent, loadShared, queue, readLost } from '../src/storage/shared';
import type { Place } from '../src/sync/copies';
import { SharedSession } from '../src/sync/shared-session';
import { visit } from '../src/sync/visit';
import { fakeAction } from './fake-action';
import { Network, QUICK, until } from './sync-world';

let org: TestOrg;
let server: ConnectedServer;
let place: Place;
let online: boolean;
let asked: string[];
let badge: () => string;
const errors: unknown[] = [];

const remote = (board: string): Network => {
  const network = new Network(org, org.writer, board);
  network.online = online;
  return network;
};
const boards = async () => {
  asked.push('boards');
  if (!online) throw new OrgError('offline');
  return await org.writer.ok('GET', '/api/boards') as unknown as ConnectedServer['boards'];
};
const unread = async (): Promise<Unread> => {
  asked.push('unread');
  if (!online) throw new OrgError('offline');
  return await org.writer.ok('GET', '/api/me/notices/unread') as Unread;
};
const newRounds = () => new Rounds({ api: () => ({ boards: async () => [...await boards()], unread }), remote: (_, board) => remote(board), delays: QUICK, onError: (error) => errors.push(error) });
const col = newId();
const column = (name: string, id = newId()) => ({ batch: { id: newId(), kind: 'do', ops: [{ t: 'col.add', id, name, pos: 'a0' }] }, at: Date.now() }) as const;
/** What everybody has. */
const onServer = async (): Promise<readonly string[]> => {
  const seen = visit({ server: '', user: org.adminId, board: org.alpha }, new Network(org, org.admin), QUICK, { onError: () => {}, onLost: () => {}, onOver: () => {} });
  expect(await seen.outcome).toBe('done');
  await seen.leave();
  const { copy } = await loadShared({ server: '', user: org.adminId, board: org.alpha });
  return [...columnsOf(copy!.state).map(({ name }) => name), ...Object.values(copy!.state.cards).map(({ title }) => title)];
};
const access = (allowed: boolean) => Object.assign(fakeBrowser.permissions, { contains: vi.fn(async () => allowed) });

beforeEach(async () => {
  fakeBrowser.reset();
  org = await newOrg();
  [online, asked] = [true, []];
  errors.length = 0;
  const database = await db();
  await Promise.all((['servers', 'shared', 'outbox', 'lost', 'boards', 'states', 'ops', 'blobs'] as const).map((store) => database.clear(store)));
  const user = await org.writer.ok('GET', '/api/me') as unknown as ConnectedServer['user'];
  server = { id: 'acme', publicKey: 'x', origin: ORIGIN, org: 'Acme', user, session: 'secret', boards: await boards(), last: null };
  asked = [];
  badge = fakeAction();
  place = { server: 'acme', user: user.id, board: org.alpha };
  await saveServer(server);
  access(true);
});
afterEach(() => { vi.restoreAllMocks(); expect(errors).toEqual([]); });

describe('the service worker', () => {
  it('does not contact a server with nothing to send', async () => {
    await newRounds().run();
    expect(asked).toEqual([]);
  });

  it('sends what is waiting, and only then takes it away from here', async () => {
    const rounds = newRounds();
    expect(await rounds.visit('acme', org.alpha)).toBe(true);
    online = false;
    await queue(place, column('Later'));
    await rounds.run();
    expect(await countUnsent('acme', place.user)).toBe(1);
    online = true;
    await Promise.all([rounds.run(), rounds.run()]);
    expect(await countUnsent('acme', place.user)).toBe(0);
    expect(await onServer()).toEqual(['Later']);
  });

  it('leaves alone those that it cannot reach, or does not know', async () => {
    const rounds = newRounds();
    expect(await rounds.visit('other', org.alpha)).toBe(false);
    expect(await rounds.visit('acme', org.beta)).toBe(false);
    await rounds.visit('acme', org.alpha);
    await queue(place, column('Mine'));
    access(false);
    await rounds.run();
    access(true);
    await changeServer('acme', { session: null });
    await rounds.run();
    expect(asked).toEqual([]);
    expect(await countUnsent('acme', place.user)).toBe(1);
  });

  it('finds it out also from the list of the boards, which comes first', async () => {
    await queue(place, column('To do'));
    const rounds = new Rounds({
      api: () => ({ boards: () => Promise.reject(new OrgError('signed-out')), unread }), remote: (_, board) => remote(board), delays: QUICK, onError: (error) => errors.push(error),
    });
    await rounds.run();
    expect((await readServer('acme'))?.session).toBeNull();
    expect(await countUnsent(place.server, place.user)).toBe(1);
  });

  it('finds out that the session has ended, and keeps what was not sent', async () => {
    const rounds = newRounds();
    await rounds.visit('acme', org.alpha);
    await queue(place, column('Mine'));
    await org.writer.ok('POST', '/api/sign-out');
    expect(await rounds.visit('acme', org.alpha)).toBe(false);
    await vi.waitFor(async () => expect((await readServer('acme'))?.session).toBeNull());
    expect(await countUnsent('acme', place.user)).toBe(1);
  });

  it('keeps for the person what they did on a board that they no longer have', async () => {
    const rounds = newRounds();
    await rounds.visit('acme', org.alpha);
    await queue(place, column('Mine'));
    await org.admin.ok('PUT', `/api/boards/${org.alpha}/people/${org.writerId}`, { rights: null });
    expect(await rounds.visit('acme', org.alpha)).toBe(false);
    expect(await readLost(place)).toMatchObject([{ why: 'ended' }]);
    expect((await readServer('acme'))?.boards.some(({ id }) => id === org.alpha)).toBe(false);
  });

  it('gives what it finds in the outbox to the page that has the board', async () => {
    const page = new SharedSession(place, remote(org.alpha), {
      onChange: () => {}, onError: (error) => errors.push(error), onStatus: () => {}, onLost: () => {}, onStepRefused: () => {}, onRestored: () => {}, onOver: () => {},
    }, QUICK);
    await until(() => page.status.kind === 'synced');
    await queue(place, column('From the popup'));
    expect(await newRounds().visit('acme', org.alpha)).toBe(true);
    expect(columnsOf(page.state!).map(({ name }) => name)).toEqual(['From the popup']);
    await page.close();
    expect(await onServer()).toEqual(['From the popup']);
  });
});

describe('what there is to know', () => {
  const tell = async () => {
    const socket = await openBoard(org, org.admin, org.alpha);
    const [list, card] = [newId(), newId()];
    await send(socket, { t: 'col.add', id: list, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col: list, pos: 'a0', title: 'Pay' }, { t: 'card.assign', id: card, person: org.writerId, on: true });
    return card;
  };

  it('is asked to each server, and is on the icon', async () => {
    await newRounds().check();
    expect(badge()).toBe('');
    await tell();
    await newRounds().check();
    expect(asked).toEqual(['unread', 'unread']);
    expect(badge()).toBe('1');
    expect(await readServer('acme')).toMatchObject({ unread: 1 });
  });

  it('is not asked to who cannot be reached, and no longer counts once the session is over', async () => {
    await tell();
    await newRounds().check();
    online = false;
    await newRounds().check();
    expect(badge()).toBe('1');
    online = true;
    const clear = vi.spyOn(fakeBrowser.notifications, 'clear');
    vi.spyOn(fakeBrowser.permissions, 'contains').mockResolvedValue(true as never);
    await org.writer.ok('POST', '/api/sign-out');
    await new Rounds({ api: () => ({ boards: async () => [], unread: () => Promise.reject(new OrgError('signed-out')) }), delays: QUICK, onError: (error) => errors.push(error) }).check();
    expect((await readServer('acme'))?.session).toBeNull();
    expect(clear).toHaveBeenCalledExactlyOnceWith('notices:acme');
    expect(badge()).toBe('');
    asked = [];
    await newRounds().check();
    expect(asked).toEqual([]);
  });
});

describe('waking the service worker', () => {
  it('asks what is new when Chrome starts, and from time to time', async () => {
    const [run, check] = [vi.fn(async () => {}), vi.fn(async () => {})];
    startWorker({ run, check, visit: vi.fn() } as unknown as Rounds);
    await fakeBrowser.runtime.onStartup.trigger();
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await fakeBrowser.alarms.onAlarm.trigger({ name: 'outbox', scheduledTime: 0, persistAcrossSessions: true });
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    await wakeWorker();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
    expect(check).toHaveBeenCalledTimes(2);
  });

  const alarm = () => fakeBrowser.alarms.get('outbox');

  it('is for the known messages, and it comes back only if there is a server', async () => {
    const run = vi.fn(async () => {}); const seen = vi.fn(async () => true);
    startWorker({ run, visit: seen } as unknown as Rounds);
    await wakeWorker();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect((await alarm())?.periodInMinutes).toBe(5);
    expect(await visitInBackground('acme', org.alpha, 1_000)).toBe(true);
    expect(seen).toHaveBeenCalledWith('acme', org.alpha);
    await (await db()).clear('servers');
    await wakeWorker();
    await vi.waitFor(async () => expect(await alarm()).toBeFalsy());
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not make the popup wait forever', async () => {
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockReturnValue(new Promise(() => {}) as never);
    expect(await visitInBackground('acme', org.alpha, 5)).toBe(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockRejectedValue(new Error('gone'));
    await wakeWorker();
    expect(await visitInBackground('acme', org.alpha, 5)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('a card from the popup on a shared board', () => {
  const PAGE = { title: 'One', link: 'https://example.com/' };
  const target = () => ({ place, board: org.alpha });
  /** As if the service worker were there. */
  const working = (rounds = newRounds()) => vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockImplementation((async ({ server: id, board }: { server: string; board: string }) => ({ done: await rounds.visit(id, board) })) as never);

  beforeEach(async () => {
    await newRounds().visit('acme', org.alpha);
    await queue(place, column('To do', col));
    await newRounds().run();
  });

  it('can go on the boards that the person can change', async () => {
    const { state } = await createBoard('Mine');
    expect(await listTargets()).toEqual([{ place: null, board: state.id, name: 'Mine', org: null }, { place, board: org.alpha, name: 'Alpha', org: 'Acme' }]);
    await changeServer('acme', { boards: server.boards.map((board) => ({ ...board, rights: 'read' as const })) });
    expect(await listTargets()).toHaveLength(1);
    await changeServer('acme', { boards: server.boards, session: null });
    expect(await listTargets()).toHaveLength(1);
    expect((await stateOf({ place: null, board: state.id }))?.name).toBe('Mine');
    expect(await stateOf({ place: { ...place, board: org.beta }, board: org.beta })).toBeNull();
  });

  it('is sent, and the place is remembered', async () => {
    working();
    expect(await capture(target(), col, PAGE)).toBe('added');
    expect(await onServer()).toEqual(['To do', 'One']);
    expect(await lastPlace()).toEqual({ server: 'acme', board: org.alpha, col });
  });

  it('waits without a connection, and is seen at once from here', async () => {
    working();
    online = false;
    expect(await capture(target(), col, PAGE)).toBe('waiting');
    expect(cardsIn((await stateOf(target()))!, col).map(({ title }) => title)).toEqual(['One']);
    online = true;
    await newRounds().run();
    expect(await onServer()).toEqual(['To do', 'One']);
  });

  it('is refused if the column is gone, and what was written is kept', async () => {
    working();
    const { state } = (await loadShared(place)).copy!;
    const admin = { server: '', user: org.adminId, board: org.alpha };
    const seen = visit(admin, new Network(org, org.admin), QUICK, { onError: () => {}, onLost: () => {}, onOver: () => {} });
    await seen.outcome;
    await seen.leave();
    await queue(admin, { batch: { id: newId(), kind: 'do', ops: [{ t: 'col.archive', id: col }] }, at: Date.now() });
    await queue(admin, { batch: { id: newId(), kind: 'do', ops: [{ t: 'col.purge', id: col }] }, at: Date.now() });
    expect(await onServer()).toEqual([]);
    expect(state.cols[col]).toBeDefined();
    expect(await capture(target(), col, PAGE)).toBe('refused');
    expect(await readLost(place)).toHaveLength(1);
  });

  it('is not written down if it could never be done', async () => {
    await expect(capture(target(), 'gone', PAGE)).rejects.toMatchObject({ code: 'invalid-op' });
    await expect(capture({ place: { ...place, board: org.beta }, board: org.beta }, col, PAGE)).rejects.toMatchObject({ code: 'not-found' });
    expect(await countUnsent('acme', place.user)).toBe(0);
  });

  it('is followed by the last board used, wherever it is', async () => {
    const create = vi.fn();
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation(((path: string) => `chrome-extension://test${path}`) as never);
    Object.assign(fakeBrowser.runtime, { getContexts: async () => [] });
    Object.assign(fakeBrowser.tabs, { create });
    await createBoard('Mine', 10);
    await changeServer('acme', { last: { board: org.alpha, at: 20 } });
    await openLastBoard();
    expect(create).toHaveBeenLastCalledWith({ url: `chrome-extension://test/shared.html?server=acme#${org.alpha}` });
    await createBoard('Newer', 30);
    await openLastBoard();
    expect(create.mock.lastCall![0].url).toContain('/board.html#');
  });
});
