import { DEFAULT_FILES } from '../core/files/settings';
import { Pace } from '../core/pace';
import { createPublicKey, verify } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { Browser, join, newServer, operator, ORIGIN, PASSWORD, setupToken, signUpAdmin, type TestServer } from './helpers';

const HOUR = 3_600_000;
let server: TestServer;
beforeEach(async () => { server = await newServer(); });
const anna = { firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD };
const org = { name: 'Acme', description: 'We make things' };

describe('the identity of the server', () => {
  it('stays the same when it starts again', async () => {
    const { createApp } = await import('../http/app');
    const before = await new Browser(server).ok('GET', '/api/server');
    const again = await createApp({ db: server.db, hasher: server.hasher, boards: server.world.boards, lines: server.lines, push: async () => 201, wakeAt: () => {}, now: () => server.now, pace: new Pace(() => 0), operatorKey: null, files: DEFAULT_FILES, version: '2.0.1', addressOf: () => '' });
    const after = await new Browser({ serve: again }).ok('GET', '/api/server');
    expect(after).toEqual({ ...before, version: '2.0.1' });
    expect(before).toMatchObject({ protocol: 1, ready: false });
  });

  it('is proved with a signature that is good only for this address', async () => {
    const browser = new Browser(server);
    const { id, publicKey } = await browser.ok('GET', '/api/server');
    const challenge = 'c'.repeat(43);
    const { signature } = await browser.ok('POST', '/api/server/proof', { challenge });
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
    const signed = (origin: string) => verify(null, Buffer.from(`pocket-kanban\n${id}\n${origin}\n${challenge}`), key, Buffer.from(signature, 'base64url'));
    expect(signed(ORIGIN)).toBe(true);
    expect(signed('https://evil.example')).toBe(false);
  });
});

describe('the setup token', () => {
  it('is only for who has the operator key', async () => {
    const browser = new Browser(server);
    expect((await browser.call('POST', '/api/operator/setup-token')).status).toBe(401);
    expect((await browser.call('POST', '/api/operator/setup-token', undefined, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await browser.call('POST', '/api/operator/setup-token', undefined, operator)).status).toBe(200);
  });

  it('creates the first admin and the Org, once', async () => {
    const token = await setupToken(server);
    const browser = new Browser(server);
    expect(await browser.ok('POST', '/api/setup/look', { token })).toEqual({ org: null, admins: [] });
    const me = await browser.ok('POST', '/api/setup', { token, ...anna, org });
    expect(me).toMatchObject({ firstName: 'Anna', nickname: 'anna', role: 'admin' });
    expect(me.id).toMatch(/^u:[A-Za-z0-9]{12}$/);
    expect(await browser.ok('GET', '/api/org')).toEqual(org);
    expect((await browser.ok('GET', '/api/server')).ready).toBe(true);
    expect((await new Browser(server).call('POST', '/api/setup', { token, ...anna, nickname: 'anna2' })).error?.code).toBe('no-such-link');
  });

  it('needs the name of the Org the first time', async () => {
    const answer = await new Browser(server).call('POST', '/api/setup', { token: await setupToken(server), ...anna });
    expect(answer.error).toEqual({ code: 'invalid', field: 'org' });
  });

  it('says which part of the Org is wrong', async () => {
    const token = await setupToken(server);
    const code = async (org: unknown) => (await new Browser(server).call('POST', '/api/setup', { token, ...anna, org })).error;
    expect(await code({ name: 'x'.repeat(81), description: '' })).toEqual({ code: 'invalid', field: 'org.name' });
    expect(await code({ name: 'Acme' })).toEqual({ code: 'invalid', field: 'org.description' });
    expect(await code({ ...org, '<script>': 1 })).toEqual({ code: 'invalid' });
  });

  it('expires after 24 hours, and a new one replaces the old', async () => {
    const [first, second] = [await setupToken(server), await setupToken(server)];
    const look = (token: string) => new Browser(server).call('POST', '/api/setup/look', { token });
    expect((await look(first)).error?.code).toBe('no-such-link');
    server.now += 24 * HOUR - 1;
    expect((await look(second)).status).toBe(200);
    server.now += 1;
    expect((await look(second)).error?.code).toBe('no-such-link');
  });

  it('is used once, even by two people at the same moment', async () => {
    const token = await setupToken(server);
    const answers = await Promise.all(['anna', 'bruno'].map((nickname) =>
      new Browser(server).call('POST', '/api/setup', { token, ...anna, nickname, org })));
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(server.db.all('SELECT id FROM users')).toHaveLength(1);
  });

  it('is not used up by a password that is refused', async () => {
    const token = await setupToken(server);
    const browser = new Browser(server);
    expect((await browser.call('POST', '/api/setup', { token, ...anna, password: 'short', org })).error?.code).toBe('weak-password');
    await browser.ok('POST', '/api/setup', { token, ...anna, org });
  });

  it('creates another admin on a server that has some', async () => {
    await signUpAdmin(server);
    const token = await setupToken(server);
    const browser = new Browser(server);
    expect(await browser.ok('POST', '/api/setup/look', { token })).toMatchObject({ org: { name: 'Acme' }, admins: [{ nickname: 'anna' }] });
    expect(await browser.ok('POST', '/api/setup', { token, ...anna, nickname: 'bruno' })).toMatchObject({ role: 'admin', nickname: 'bruno' });
    expect((await browser.ok('GET', '/api/org')).name).toBe('Acme');
  });

  it('gives an admin a new password, and ends their sessions', async () => {
    const admin = await signUpAdmin(server);
    const { id } = await admin.ok('GET', '/api/me');
    const token = await setupToken(server);
    const browser = new Browser(server);
    await browser.ok('POST', '/api/setup/password', { token, user: id, password: 'another-Good-one' });
    expect((await browser.ok('GET', '/api/me')).id).toBe(id);
    expect((await admin.call('GET', '/api/me')).status).toBe(401);
    await new Browser(server).ok('POST', '/api/sign-in', { nickname: 'anna', password: 'another-Good-one' });
  });

  it('gives no password to who is not an admin', async () => {
    const admin = await signUpAdmin(server);
    const { id } = await join(server, admin, 'Olga');
    const answer = await new Browser(server).call('POST', '/api/setup/password', { token: await setupToken(server), user: id, password: 'another-Good-one' });
    expect(answer.error?.code).toBe('not-found');
  });
});
