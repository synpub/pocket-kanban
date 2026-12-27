import { argon2Sync } from 'node:crypto';
import { join } from 'node:path';
import { createTestHarness } from 'wrangler';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Browser, OPERATOR, operator, PASSWORD, secretOf } from './helpers';

/** The same server in Cloudflare's local runtime, with its real database and its real hashes. */
const harness = createTestHarness({
  root: join(import.meta.dirname, '..'),
  workers: [{ configPath: './wrangler.jsonc', secrets: { OPERATOR_KEY: OPERATOR } }],
});
let origin = '';
const serve = async (request: Request): Promise<Response> => {
  const { url, method, headers } = request;
  const body = method === 'GET' ? {} : { body: await request.text() };
  return await harness.fetch(url, { method, headers: [...headers], ...body }) as unknown as Response;
};
const newBrowser = (): Browser => new Browser({ serve }, undefined, origin);

beforeAll(async () => { origin = (await harness.listen()).url.origin; });
afterAll(async () => { await harness.close(); });

it('takes an Org from the setup token to the people who work on a board', async () => {
  const admin = newBrowser();
  const { token } = (await admin.call('POST', '/api/operator/setup-token', undefined, operator)).data;
  const anna = { firstName: 'Anna', lastName: 'Rossi', nickname: 'anna', password: PASSWORD };
  await admin.ok('POST', '/api/setup', { token, ...anna, org: { name: 'Acme', description: '' } });
  const board = await admin.ok('POST', '/api/boards', { name: 'Alpha' });
  const { link } = await admin.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'user', boards: [{ id: board.id, rights: 'read' }] });
  const luca = newBrowser();
  await luca.ok('POST', '/api/invitations/accept', { secret: secretOf(link), ...anna, firstName: 'Luca', nickname: 'luca' });
  expect(await luca.ok('GET', '/api/boards')).toEqual([{ ...board, rights: 'read' }]);
  expect((await luca.call('GET', '/api/users')).error?.code).toBe('not-allowed');

  const { signature } = await admin.ok('POST', '/api/server/proof', { challenge: 'c'.repeat(43) });
  expect(signature).toMatch(/^[\w-]{86}$/);
  expect((await admin.ok('GET', '/api/server')).ready).toBe(true);

  // A whole change that fails leaves nothing behind, in this database too.
  const bad = await admin.call('POST', '/api/invitations', { firstName: 'X', lastName: 'Y', role: 'user', boards: [{ id: 'x'.repeat(16), rights: 'read' }] });
  expect(bad.error?.code).toBe('not-found');
  expect(await admin.ok('GET', '/api/invitations')).toEqual([]);
});

it('checks the passwords with Argon2id', async () => {
  const signIn = (nickname: string, password: string) => newBrowser().call('POST', '/api/sign-in', { nickname, password });
  expect((await signIn('anna', PASSWORD)).status).toBe(200);
  expect((await signIn('anna', 'not-the-Password')).error?.code).toBe('wrong-sign-in');
  expect((await signIn('anna', '')).error?.code).toBe('wrong-sign-in');
  expect((await signIn('nobody', PASSWORD)).error?.code).toBe('wrong-sign-in');
});

it('makes the same hashes as another implementation, with the cost of OWASP', async () => {
  const { HASH } = await harness.getWorker().getEnv() as { HASH: DurableObjectNamespace };
  const stub = HASH.get(HASH.idFromName('hash-0')) as unknown as { hash(password: string): Promise<string> };
  const hash = await stub.hash('perché-no?');
  const [, , , cost, salt, value] = hash.split('$');
  expect(cost).toBe('m=19456,t=2,p=1');
  const same = argon2Sync('argon2id', { message: 'perché-no?', nonce: Buffer.from(salt!, 'base64'), parallelism: 1, tagLength: 32, memory: 19_456, passes: 2 });
  expect(value).toBe(same.toString('base64').replace(/=+$/, ''));
});

it('gives the web app to whoever opens its address, or a link', async () => {
  const get = (path: string) => harness.fetch(origin + path);
  const page = await (await get('/')).text();
  for (const path of ['/setup', '/invite', '/reset']) expect(await (await get(path)).text()).toBe(page);
  const { status, headers } = await get('/');
  expect(status).toBe(200);
  expect(headers.get('content-security-policy')).toMatch(/^default-src 'none'; script-src 'self'; .*frame-ancestors 'none'$/);
  expect(headers.get('x-content-type-options')).toBe('nosniff');
  expect(headers.get('strict-transport-security')).toMatch(/^max-age=\d+$/);
  const script = await get(/src="([^"]+)"/.exec(page)![1]!);
  expect(script.headers.get('content-type')).toMatch(/javascript/);
  expect(script.headers.get('cache-control')).toContain('immutable');
  expect(await (await get('/THIRD-PARTY-NOTICES.txt')).text()).toContain('prosemirror-view');
  // What does not exist is not a page, and the API stays what it is.
  expect((await get('/nothing')).status).toBe(404);
  expect((await get('/api/me')).headers.get('content-type')).toMatch(/json/);
});
