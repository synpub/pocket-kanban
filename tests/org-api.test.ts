import { beforeEach, describe, expect, it } from 'vitest';
import { newServer, ORIGIN, PASSWORD, secretOf, setupToken, type TestServer } from '../server/tests/helpers';
import { orgApi, OrgError, type OrgApi } from '../src/org/api';
import { remoteBoard } from '../src/sync/http-remote';

/** As a browser: it keeps the cookies, and says where the page comes from. */
function browserOf(server: TestServer): typeof fetch {
  const cookies = new Map<string, string>();
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (init?.method !== 'GET') headers.set('origin', ORIGIN);
    headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    headers.set('cf-connecting-ip', '203.0.113.9');
    const { credentials: _, cache: __, ...rest } = init ?? {};
    const response = await server.serve(new Request(String(input), { ...rest, headers }));
    for (const set of response.headers.getSetCookie()) {
      const [name, value] = set.split(';')[0]!.split('=') as [string, string];
      if (set.includes('Max-Age=0')) cookies.delete(name);
      else cookies.set(name, value);
    }
    return response;
  };
}
const person = (firstName: string) => ({ firstName, lastName: 'Rossi', nickname: firstName.toLowerCase(), password: PASSWORD });
const problem = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'ok', (error: OrgError) => ({ code: error.code, field: error.field }));
const answering = (status: number, body: string): OrgApi => orgApi({ fetch: async () => new Response(body, { status }) });

let server: TestServer;
let admin: OrgApi;
const newApi = (): OrgApi => orgApi({ origin: ORIGIN, fetch: browserOf(server) });
beforeEach(async () => {
  server = await newServer();
  admin = newApi();
  const token = await setupToken(server);
  expect(await admin.lookAtSetup(token)).toEqual({ org: null, admins: [] });
  await admin.setUp(token, person('Anna'), { name: 'Acme', description: 'We make things' });
});

describe('who the page is for', () => {
  it('goes with every request, so that another person who signs in elsewhere in this browser is not taken for them', async () => {
    const mine = browserOf(server);
    const luca = orgApi({ origin: ORIGIN, fetch: mine });
    const board = await admin.createBoard('Work');
    const { link } = await admin.invite({ firstName: 'Luca', lastName: 'Rossi', role: 'user', boards: [{ id: board.id, rights: 'edit' }] });
    const { id } = await luca.acceptInvitation(secretOf(link), person('Luca'));
    const pageOf = (user: string) => ({ api: orgApi({ origin: ORIGIN, fetch: mine, user }), remote: remoteBoard({ origin: ORIGIN, fetch: mine, board: board.id, user }) });
    const [his, other] = [pageOf(id), pageOf('x'.repeat(16))];
    expect(await his.api.boards()).toHaveLength(1);
    expect((await his.remote.history(null, 1)).rows).toBeInstanceOf(Array);
    expect(await his.remote.download('0'.repeat(64))).toBeNull();
    for (const work of [other.api.boards(), other.api.changeProfile({ firstName: 'X', lastName: 'Y' })]) expect(await problem(work)).toMatchObject({ code: 'signed-out' });
    for (const work of [other.remote.history(null, 1), other.remote.download('0'.repeat(64)), other.remote.upload('0'.repeat(64), new Blob(['x'])), other.remote.connect({ onText: () => {}, onClose: () => {} })]) {
      await expect(work).rejects.toMatchObject({ trouble: 'signed-out' });
    }
    // Signing out from the page of somebody else does not end this session either; without one, there is nothing to refuse.
    expect(await problem(other.api.signOut())).toMatchObject({ code: 'signed-out' });
    expect(await luca.me()).toMatchObject({ firstName: 'Luca' });
    await his.api.signOut();
    await his.api.signOut();
  });
});

/** Every answer of the real server is read as the interface expects it. */
describe('the requests to a server', () => {
  it('are enough for a person to come in, and to go', async () => {
    const board = await admin.createBoard('Work', 'What we do');
    expect(board).toMatchObject({ name: 'Work', description: 'What we do', color: null, rights: 'edit' });
    const { link } = await admin.invite({ firstName: 'Luca', lastName: 'Rossi', role: 'user', boards: [{ id: board.id, rights: 'read' }] });
    const luca = newApi();
    expect(await luca.lookAtInvitation(secretOf(link))).toMatchObject({ org: { name: 'Acme' }, firstName: 'Luca', role: 'user', boards: ['Work'] });
    const me = await luca.acceptInvitation(secretOf(link), person('Luca'));
    expect(await luca.me()).toEqual(me);
    expect(await luca.boards()).toMatchObject([{ id: board.id, rights: 'read' }]);
    expect(await luca.changeProfile({ firstName: 'Lucas', lastName: 'Rossi' })).toMatchObject({ firstName: 'Lucas' });
    expect(await Promise.all(['lucas', 'anna'].map((nickname) => luca.isNicknameFree(nickname)))).toEqual([true, false]);
    expect(await luca.changeNickname('lucas', PASSWORD)).toMatchObject({ nickname: 'lucas' });
    await luca.changePassword(PASSWORD, 'cherry-Tractor-43');
    const [session] = await luca.sessions();
    expect(session).toMatchObject({ current: true });
    await luca.signOut();
    expect(await problem(luca.me())).toMatchObject({ code: 'signed-out' });
    await luca.signIn('lucas', 'cherry-Tractor-43');
    await luca.leave('cherry-Tractor-43');
    expect((await admin.members()).find(({ id }) => id === me.id)).toMatchObject({ nickname: null, removedAt: server.now });
  });

  it('are enough to administer', async () => {
    const board = await admin.createBoard('Work');
    const { link } = await admin.invite({ firstName: 'Luca', lastName: 'Rossi', role: 'user', boards: [] });
    const [invitation] = await admin.invitations();
    expect(invitation).toMatchObject({ firstName: 'Luca', role: 'user', expired: false });
    const renewed = await admin.renewInvitation(invitation!.id);
    const luca = newApi();
    expect(await problem(luca.lookAtInvitation(secretOf(link)))).toMatchObject({ code: 'no-such-link' });
    const { id } = await luca.acceptInvitation(secretOf(renewed.link), person('Luca'));

    await admin.giveBoard(board.id, id, 'edit');
    expect(await luca.boards()).toMatchObject([{ rights: 'edit' }]);
    await admin.giveBoard(board.id, id, null);
    expect(await luca.boards()).toEqual([]);
    await admin.changeRole(id, 'admin');
    await admin.changeRole(id, 'user');

    const reset = await admin.newReset(id);
    expect((await admin.members()).find((member) => member.id === id)!.reset).toEqual({ expiresAt: reset.expiresAt, usedAt: null });
    expect(await luca.lookAtReset(secretOf(reset.link))).toEqual({ org: 'Acme', firstName: 'Luca', nickname: 'luca' });
    expect(await luca.useReset(secretOf(reset.link), 'cherry-Tractor-43')).toMatchObject({ id });
    await admin.newReset(id);
    await admin.cancelReset(id);
    await admin.removeUser(id, true);
    expect((await admin.members()).find((member) => member.id === id)).toMatchObject({ erased: true });

    expect(await admin.changeOrg({ name: 'Acme 2', description: '' })).toEqual({ name: 'Acme 2', description: '' });
    expect(await admin.org()).toEqual({ name: 'Acme 2', description: '' });
    expect(await admin.changeBoard(board.id, { color: 'red' })).toMatchObject({ color: 'red' });
    expect((await admin.space()).boards).toMatchObject([{ id: board.id, name: 'Work' }]);
    await admin.deleteBoard(board.id, 'Work');
    expect(await admin.boards()).toEqual([]);
    expect(await admin.server()).toMatchObject({ ready: true });
  });

  it('are enough to let a locked out admin in, or to add one', async () => {
    const [token, me] = [await setupToken(server), await admin.me()];
    const locked = newApi();
    expect(await locked.lookAtSetup(token)).toMatchObject({ org: { name: 'Acme' }, admins: [{ id: me.id, nickname: 'anna' }] });
    expect(await locked.setUpPassword(token, me.id, 'cherry-Tractor-43')).toEqual(me);
    expect(await locked.setUp(await setupToken(server), person('Luca'))).toMatchObject({ role: 'admin' });
  });

  it('say what was refused, and which field', async () => {
    expect(await problem(admin.createBoard(''))).toEqual({ code: 'invalid', field: 'name' });
    expect(await problem(newApi().signIn('anna', 'not the password'))).toMatchObject({ code: 'wrong-sign-in' });
  });

  it('tell apart no network, the limit of the day, and what makes no sense', async () => {
    expect(await problem(orgApi({ fetch: () => Promise.reject(new TypeError('no')) }).me())).toMatchObject({ code: 'offline' });
    expect(await problem(answering(429, '<h1>1027</h1>').me())).toMatchObject({ code: 'daily-limit' });
    expect(await problem(answering(502, '<h1>Bad</h1>').me())).toMatchObject({ code: 'failed' });
    expect(await problem(answering(400, '{"ok":false,"error":{"code":"toString"}}').me())).toMatchObject({ code: 'failed' });
    expect(await problem(answering(200, '{"ok":true,"data":{"id":3}}').me())).toMatchObject({ code: 'failed' });
    expect(await problem(answering(200, 'hello').me())).toMatchObject({ code: 'failed' });
    const board = { id: 'a'.repeat(16), name: 'x'.repeat(2_001), description: '', color: null, rights: 'edit' };
    expect(await problem(answering(200, JSON.stringify({ ok: true, data: [board] })).boards())).toMatchObject({ code: 'failed' });
    expect(await problem(answering(400, `{"error":{"code":"invalid","field":"${'x'.repeat(20_000)}"}}`).me())).toEqual({ code: 'failed' });
  });
});
