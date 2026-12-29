import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { newOrg, ORIGIN, type Browser, type TestOrg } from '../server/tests/helpers';
import { messageFor } from '../src/errors';
import { t } from '../src/i18n';
import { newId } from '../src/model/ids';
import { askAccess, hasAccess, returnAccess } from '../src/org/access';
import { orgApi } from '../src/org/api';
import { connect, readCode, recognize } from '../src/org/connect';
import { ConnectError } from '../src/org/error';
import type { ConnectedServer } from '../src/org/server-record';
import { Drafts } from '../src/board/drafts';
import { db } from '../src/storage/db';
import { changeServer, forgetServer, leftOn, listServers, readServer, saveServer, watchServers } from '../src/storage/servers';
import { loadShared, queue, saveShared } from '../src/storage/shared';
import { remoteBoard } from '../src/sync/http-remote';
import { emptyReplica } from '../src/sync/replica';
import { fakeStorage } from './helpers';

const SECRET = 'a'.repeat(43);

describe('a connection code', () => {
  it.each([
    ['https://kanban.example', 'https://kanban.example'], [' https://kanban.example:8443', 'https://kanban.example:8443'], ['http://localhost:8787', 'http://localhost:8787'],
    ['http://127.0.0.1:8787', 'http://127.0.0.1:8787'],
  ])('at %s is good', (address, origin) => expect(readCode(`${address}/connect#${SECRET} `)).toEqual({ origin, secret: SECRET }));
  it.each([
    '', 'hello', SECRET, `http://kanban.example/connect#${SECRET}`, `https://kanban.example/invite#${SECRET}`, 'https://kanban.example/connect', `https://kanban.example/connect#${SECRET}x`,
    `https://me:pass@kanban.example/connect#${SECRET}`, `https://kanban.example/connect?x=1#${SECRET}`, `http://localhost.evil.example/connect#${SECRET}`, `javascript:/connect#${SECRET}`, `https://*/connect#${SECRET}`, `https://*.example/connect#${SECRET}`,
  ])('is not %j', (text) => expect(readCode(text)).toBeNull());
});

let org: TestOrg;
/** As Chrome does for an extension: it says where it is from only when it changes something. */
const fetchOf = (options: { readonly seen?: Request[]; readonly origin?: string } = {}): typeof fetch => async (input, init) => {
  const { credentials, redirect, cache: _, ...rest } = init ?? {};
  expect([credentials, redirect]).toEqual(['omit', 'error']);
  const headers = new Headers(init?.headers);
  if (init?.method !== undefined && init.method !== 'GET') headers.set('origin', `chrome-extension://${'a'.repeat(32)}`);
  headers.set('cf-connecting-ip', '203.0.113.9');
  const request = new Request(String(input).replace(options.origin ?? ORIGIN, ORIGIN), { ...rest, headers });
  options.seen?.push(request);
  return org.server.serve(request);
};
const codeOf = async (browser: Browser) => readCode((await browser.ok('POST', '/api/me/connection-code')).code)!;
const problem = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'ok', (error: ConnectError) => error.code);

beforeEach(async () => {
  org = await newOrg();
  const database = await db();
  await Promise.all((['servers', 'shared', 'outbox', 'lost'] as const).map((store) => database.clear(store)));
});

describe('connecting', () => {
  it('gives a session with what there is to remember', async () => {
    const server = await connect(await codeOf(org.writer), [], fetchOf());
    expect(server).toMatchObject({ origin: ORIGIN, org: 'Acme', user: { id: org.writerId, firstName: 'Walter' }, boards: [{ id: org.alpha, name: 'Alpha', rights: 'edit' }], last: null });
    const api = orgApi({ origin: ORIGIN, session: server.session!, user: server.user.id, fetch: fetchOf() });
    expect((await api.sessions()).toSorted((a, b) => Number(a.extension) - Number(b.extension))).toMatchObject([{ extension: false, current: false }, { extension: true, current: true }]);
    const remote = remoteBoard({ origin: ORIGIN, session: server.session!, user: server.user.id, board: org.alpha, fetch: fetchOf() });
    expect((await remote.history(null, 1)).rows).toBeInstanceOf(Array);
    await api.signOut();
    expect(await problem(api.me())).toBe('signed-out');
  });

  it('says that the code is used up, in the words of the person', async () => {
    const code = await codeOf(org.writer);
    await connect(code, [], fetchOf());
    const error = await connect(code, [], fetchOf()).catch((why: unknown) => why);
    expect(messageFor(error)).toBe(t.org.servers.usedCode);
  });

  it('sends nothing to a server that is not the one it says it is', async () => {
    const known = await connect(await codeOf(org.writer), [], fetchOf());
    // Another one, with the ID of the first: it says so, but it does not have its key.
    const real = org;
    org = await newOrg();
    org.server.db.all('UPDATE org SET id = ?', known.id);
    const seen: Request[] = [];
    expect(await problem(connect(await codeOf(org.writer), [known], fetchOf({ seen })))).toBe('impostor');
    expect(seen.map(({ url, headers }) => [new URL(url).pathname, headers.get('authorization')])).toEqual([['/api/server', null], ['/api/server/proof', null]]);
    org = real;
    expect((await recognize(ORIGIN, [known], fetchOf())).id).toBe(known.id);
  });

  it('does not take for good an answer that was asked at another address', async () => {
    // It passes everything on to the real one.
    expect(await problem(recognize('https://evil.example', [], fetchOf({ origin: 'https://evil.example' })))).toBe('impostor');
  });

  it('is for one person at a time for each server, and does not leave the other session open', async () => {
    const known = await connect(await codeOf(org.writer), [], fetchOf());
    const error = await connect(await codeOf(org.reader), [known], fetchOf()).catch((why: unknown) => why);
    expect(messageFor(error)).toBe(t.org.servers.otherPerson('Acme', 'Walter Rossi'));
    expect((await org.reader.ok('GET', '/api/me/sessions')).filter(({ extension }: { extension: boolean }) => extension)).toEqual([]);
    const copies = { local0000000000x: { id: 'copy00000000000x', seq: 3, access: [] } };
    // The same person again, for example because the session has ended.
    const again = await connect(await codeOf(org.writer), [{ ...known, session: null, last: { board: org.alpha, at: 1 }, copies }], fetchOf());
    expect(again).toMatchObject({ last: { board: org.alpha, at: 1 }, copies });
  });

  it.each([[2, 'newer'], [0, 'older']])('stops if the server speaks version %i', async (protocol, code) => {
    const real = fetchOf();
    const other: typeof fetch = async (input, init) => {
      const response = await real(input, init);
      if (!String(input).endsWith('/api/server')) return response;
      const { data } = await response.json() as { data: object };
      return Response.json({ data: { ...data, protocol } });
    };
    expect(await problem(connect(await codeOf(org.writer), [], other))).toBe(code);
  });

  it('does not read an answer that never ends', async () => {
    const huge: typeof fetch = async () => new Response(`{"data":"${'x'.repeat(5_000_001)}"}`);
    expect(await problem(orgApi({ origin: ORIGIN, session: SECRET, fetch: huge }).me())).toBe('failed');
  });
});

describe('the access to an address', () => {
  it('is asked for that one only, and is given back when nobody needs it', async () => {
    const permissions = { request: vi.fn(async () => true), contains: vi.fn(async () => true), remove: vi.fn(async () => true) };
    Object.assign(fakeBrowser, { permissions });
    await askAccess('https://kanban.example:8443');
    await hasAccess('http://localhost:8787');
    expect(permissions.request).toHaveBeenCalledExactlyOnceWith({ origins: ['https://kanban.example/*'] });
    expect(permissions.contains).toHaveBeenCalledExactlyOnceWith({ origins: ['http://localhost/*'] });
    await returnAccess('https://kanban.example', [{ origin: 'https://kanban.example:8443' }]);
    expect(permissions.remove).not.toHaveBeenCalled();
    await returnAccess('https://kanban.example', [{ origin: 'https://other.example' }]);
    expect(permissions.remove).toHaveBeenCalledExactlyOnceWith({ origins: ['https://kanban.example/*'] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    permissions.remove.mockRejectedValueOnce(new Error('imposed'));
    await returnAccess('https://kanban.example', []);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('the connected servers', () => {
  const serverOf = (id: string, name: string): ConnectedServer => ({
    id, org: name, origin: ORIGIN, publicKey: 'k', session: SECRET, last: null,
    user: { id: org.writerId, firstName: 'Walter', lastName: 'Rossi', nickname: 'walter', role: 'user' },
    boards: [{ id: org.alpha, name: 'Alpha', description: '', color: null, rights: 'edit' }],
  });
  const change = { batch: { id: newId(), kind: 'do', ops: [] }, at: 1 } as const;

  it('are listed by name, and can change until they are disconnected', async () => {
    const [b, a] = [serverOf('one', 'Beta'), serverOf('two', 'Alpha')];
    await saveServer(b);
    await saveServer(a);
    expect((await listServers()).map(({ org: name }) => name)).toEqual(['Alpha', 'Beta']);
    expect(await changeServer('one', { session: null })).toMatchObject({ session: null, org: 'Beta' });
    await forgetServer(b, fakeStorage());
    expect(await changeServer('one', { session: SECRET })).toBeNull();
    expect(await readServer('one')).toBeNull();
  });

  it('tell the other pages, but not when nothing changes', async () => {
    const heard = vi.fn();
    const other = new BroadcastChannel('pocket-kanban servers');
    other.onmessage = ({ data }) => heard(data);
    await saveServer(serverOf('one', 'Beta'));
    await changeServer('one', { org: 'Beta' });
    await changeServer('one', { org: 'Gamma' });
    await vi.waitFor(() => { expect(heard).toHaveBeenCalledTimes(2); });
    const mine = vi.fn();
    const stop = watchServers(mine);
    other.postMessage('one');
    await vi.waitFor(() => { expect(mine).toHaveBeenCalledExactlyOnceWith('one'); });
    stop();
    other.close();
  });

  it('leave nothing behind when they are disconnected, and nothing comes back', async () => {
    const [one, two] = [serverOf('one', 'Beta'), { ...serverOf('two', 'Alpha'), boards: [] }];
    await saveServer(one);
    await saveServer(two);
    const place = { server: 'one', user: org.writerId, board: org.alpha };
    const copy = { ...place, generation: 'g', rights: 'edit', seq: 1, state: emptyReplica(org.writerId, org.alpha).shown.state, stacks: { undo: [], redo: [] } } as const;
    await saveShared(copy, [], []);
    await queue(place, change);
    // The server may have said, for a while, that they were somebody else.
    await queue({ ...place, user: 'u:somebody-else' }, change);
    await queue({ ...place, server: 'two' }, change);
    const store = fakeStorage();
    new Drafts(org.alpha, 'card', store, 'x').set('title', { text: 'half', base: '' });
    new Drafts('local', 'card', store, 'x').set('title', { text: 'mine', base: '' });
    expect([await leftOn(one, store), await leftOn(two, store)]).toEqual([2, 1]);
    await forgetServer(one, store);
    expect([await leftOn(one, store), await leftOn(two, store), store.length]).toEqual([0, 1, 1]);
    expect((await loadShared({ ...place, user: 'u:somebody-else' })).pending).toEqual([]);
    // From a page that does not know yet.
    await saveShared(copy, [], []);
    await expect(queue(place, change)).rejects.toMatchObject({ code: 'not-found' });
    expect(await loadShared(place)).toEqual({ copy: null, pending: [] });
  });
});
