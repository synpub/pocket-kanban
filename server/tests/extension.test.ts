import { beforeEach, describe, expect, it } from 'vitest';
import { proves } from '../../src/org/identity';
import { Browser, Extension, newOrg, operator, ORIGIN, PASSWORD, secretOf, type TestOrg } from './helpers';

const MINUTE = 60_000;
const DAY = 86_400_000;
let org: TestOrg;
beforeEach(async () => { org = await newOrg(); });
const newCode = async (browser: Browser): Promise<string> => (await browser.ok('POST', '/api/me/connection-code')).code;
const extension = (id?: string): Extension => new Extension(org.server, id);
const connected = async (browser: Browser): Promise<Extension> => {
  const one = extension();
  await one.connect(await newCode(browser));
  return one;
};
const errorOf = async (answer: Promise<{ error: { code: string } | undefined }>): Promise<string | undefined> => (await answer).error?.code;

describe('a connection code', () => {
  it('has the address of the server, and gives a session to the extension', async () => {
    const { code, expiresAt } = await org.writer.ok('POST', '/api/me/connection-code');
    expect(code).toMatch(/^https:\/\/kanban\.example\/connect#[\w-]{43}$/);
    expect(expiresAt).toBe(org.server.now + 10 * MINUTE);
    const one = extension();
    expect(await one.connect(code)).toMatchObject({ id: org.writerId, firstName: 'Walter' });
    expect((await one.ok('GET', '/api/me')).id).toBe(org.writerId);
    expect((await one.ok('GET', '/api/boards')).map(({ name }: { name: string }) => name)).toEqual(['Alpha']);
    expect((await one.ok('PATCH', '/api/me', { firstName: 'Wally' })).firstName).toBe('Wally');
  });

  it('works once', async () => {
    const code = await newCode(org.writer);
    await extension().connect(code);
    expect(await errorOf(extension().call('POST', '/api/connect', { secret: secretOf(code) }))).toBe('no-such-link');
  });

  it('expires after ten minutes', async () => {
    const code = await newCode(org.writer);
    org.server.now += 10 * MINUTE;
    expect(await errorOf(extension().call('POST', '/api/connect', { secret: secretOf(code) }))).toBe('no-such-link');
  });

  it('is replaced by the next one of the same person, not of others', async () => {
    const [first, ofOthers] = [await newCode(org.writer), await newCode(org.reader)];
    const second = await newCode(org.writer);
    expect(await errorOf(extension().call('POST', '/api/connect', { secret: secretOf(first) }))).toBe('no-such-link');
    await extension().connect(second);
    await extension().connect(ofOthers);
  });

  it('is only for an extension', async () => {
    const secret = secretOf(await newCode(org.writer));
    expect(await errorOf(new Browser(org.server).call('POST', '/api/connect', { secret }))).toBe('wrong-origin');
    await extension().ok('POST', '/api/connect', { secret });
  });

  it('is not kept in the database', async () => {
    const code = await newCode(org.writer);
    const one = extension();
    expect(JSON.stringify(org.server.db.all('SELECT * FROM connection_codes'))).not.toContain(secretOf(code));
    await one.connect(code);
    expect(JSON.stringify(org.server.db.all('SELECT * FROM sessions'))).not.toContain(one.secret);
    expect(org.server.db.all('SELECT * FROM connection_codes')).toEqual([]);
  });

  it.each([
    ['is removed', (id: string) => org.admin.ok('DELETE', `/api/users/${id}`, {})],
    ['gets another role', (id: string) => org.admin.ok('PATCH', `/api/users/${id}`, { role: 'user' })],
    ['chooses a new password', () => second.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' })],
  ])('stops working if the person %s (F2-226)', async (_, change) => {
    const { link } = await org.admin.ok('POST', '/api/invitations', { firstName: 'Piera', lastName: 'Neri', role: 'admin' });
    second = new Browser(org.server);
    const { id } = await second.ok('POST', '/api/invitations/accept', { secret: secretOf(link), firstName: 'Piera', lastName: 'Neri', nickname: 'piera', password: PASSWORD });
    const code = await newCode(second);
    await change(id);
    expect(await errorOf(extension().call('POST', '/api/connect', { secret: secretOf(code) }))).toBe('no-such-link');
  });
  let second: Browser;
});

describe('the session of an extension', () => {
  it('is accepted only from the extension that asked for it', async () => {
    const one = await connected(org.writer);
    const other = extension('p'.repeat(32));
    other.secret = one.secret;
    expect(await errorOf(other.call('PATCH', '/api/me', { firstName: 'X' }))).toBe('signed-out');
    expect(await errorOf(other.call('GET', '/api/me', undefined, { origin: other.origin }))).toBe('signed-out');
    expect((await one.call('GET', '/api/me', undefined, { origin: one.origin })).status).toBe(200);
  });

  it('is no use in a page, nor that of a page in an extension', async () => {
    const one = await connected(org.writer);
    const page = new Browser(org.server);
    page.cookie = `__Host-pocket-kanban=${one.secret}`;
    expect(await errorOf(page.call('GET', '/api/me'))).toBe('signed-out');
    expect(await errorOf(new Browser(org.server).call('PATCH', '/api/me', { firstName: 'X' }, { authorization: `Bearer ${one.secret}` }))).toBe('signed-out');
    const thief = extension();
    thief.secret = org.writer.cookie!.split('=')[1]!;
    expect(await errorOf(thief.call('GET', '/api/me'))).toBe('signed-out');
  });

  it('does not come from the cookies, that Chrome may add by itself', async () => {
    const one = extension();
    expect(await errorOf(one.call('PATCH', '/api/me', { firstName: 'X' }, { cookie: org.writer.cookie! }))).toBe('signed-out');
  });

  it('gets no cookie, also when it is renewed', async () => {
    const one = await connected(org.writer);
    org.server.now += 2 * 3_600_000;
    const answer = await one.call('GET', '/api/me');
    expect(answer.status).toBe(200);
    expect(answer.headers.getSetCookie()).toEqual([]);
  });

  it('cannot open other sessions, that would stay when it is ended', async () => {
    const one = await connected(org.writer);
    expect((await one.call('POST', '/api/me/connection-code')).error).toEqual({ code: 'wrong-origin' });
    const { code } = await org.writer.ok('POST', '/api/me/connection-code');
    const [{ id }] = (await org.writer.ok('GET', '/api/me/sessions')).filter((one: { extension: boolean }) => one.extension);
    await org.writer.ok('DELETE', `/api/me/sessions/${id}`);
    await expect(new Extension(org.server).connect(code)).rejects.toThrow('no-such-link');
  });

  it('is told apart in the list, and can be ended from either side (F2-241)', async () => {
    const one = await connected(org.writer);
    const list = await org.writer.ok('GET', '/api/me/sessions');
    expect(list.map(({ extension, current }: { extension: boolean; current: boolean }) => ({ extension, current }))).toEqual(
      expect.arrayContaining([{ extension: true, current: false }, { extension: false, current: true }]),
    );
    await org.writer.ok('DELETE', `/api/me/sessions/${list.find(({ extension }: { extension: boolean }) => extension).id}`);
    expect(await errorOf(one.call('GET', '/api/me'))).toBe('signed-out');
    const two = await connected(org.writer);
    await two.ok('POST', '/api/sign-out');
    expect(await errorOf(two.call('GET', '/api/me'))).toBe('signed-out');
    expect((await org.writer.ok('GET', '/api/me/sessions')).length).toBe(1);
  });

  it('ends thirty days after the last use', async () => {
    const one = await connected(org.writer);
    org.server.now += 29 * DAY;
    await one.ok('GET', '/api/me');
    org.server.now += 30 * DAY;
    expect(await errorOf(one.call('GET', '/api/me'))).toBe('signed-out');
  });

  it('is refused if the extension is of another person (F2-239)', async () => {
    const one = await connected(org.writer);
    expect(await errorOf(one.call('GET', '/api/boards', undefined, { 'x-pocket-kanban-person': org.readerId }))).toBe('signed-out');
  });
});

describe('an extension', () => {
  it.each(['/api/sign-in', '/api/setup', '/api/setup/look', '/api/setup/password', '/api/invitations/look', '/api/invitations/accept', '/api/resets/look', '/api/resets/use'])('cannot use %s, which is for the pages of the server', async (path) => {
    expect(await errorOf(extension().call('POST', path, {}))).toBe('wrong-origin');
  });

  it('is refused without HTTPS, as everybody else', async () => {
    const answer = await org.server.serve(new Request('http://kanban.example/api/me', { headers: { origin: extension().origin } }));
    expect(answer.status).toBe(403);
  });

  it('cannot be a page of another site, whatever it looks like', async () => {
    for (const origin of ['chrome-extension://', 'chrome-extension://abc', `chrome-extension://${'a'.repeat(32)}.evil.example`, `https://${'a'.repeat(32)}`, `chrome-extension://${'z'.repeat(32)}`]) {
      const answer = await org.server.serve(new Request(`${ORIGIN}/api/connect`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' }));
      expect(((await answer.json()) as { error: { code: string } }).error.code, origin).toBe('wrong-origin');
    }
  });

  it('is not the operator with a session', async () => {
    const one = await connected(org.admin);
    expect(await errorOf(one.call('GET', '/api/operator/status'))).toBe('signed-out');
    expect((await new Browser(org.server).call('GET', '/api/operator/status', undefined, operator)).status).toBe(200);
  });
});

describe('who the server is (F2-204)', () => {
  const challenge = 'c'.repeat(43);
  const known = async () => await extension().ok('GET', '/api/server') as { id: string; publicKey: string };

  it('is proved by its signature, with the address used by the client', async () => {
    const server = await known();
    const { signature } = await extension().ok('POST', '/api/server/proof', { challenge });
    expect(await proves({ ...server, origin: ORIGIN, challenge, signature })).toBe(true);
    expect(await proves({ ...server, origin: 'https://evil.example', challenge, signature })).toBe(false);
    expect(await proves({ ...server, origin: ORIGIN, challenge: 'd'.repeat(43), signature })).toBe(false);
    expect(await proves({ ...server, id: 'another', origin: ORIGIN, challenge, signature })).toBe(false);
  });

  it('is not proved by something broken', async () => {
    const server = await known();
    expect(await proves({ ...server, origin: ORIGIN, challenge, signature: 'x' })).toBe(false);
    expect(await proves({ ...server, publicKey: '%%', origin: ORIGIN, challenge, signature: 'x' })).toBe(false);
  });
});
