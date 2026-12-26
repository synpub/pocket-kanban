import { readdirSync, readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Browser, join, newOrg, ORIGIN, PASSWORD, type TestOrg } from './helpers';

let org: TestOrg;
beforeEach(async () => { org = await newOrg(); });
const code = async (request: Request): Promise<string> => ((await (await org.server.serve(request)).json()) as { error: { code: string } }).error.code;
const post = (headers: Record<string, string>, body: string, url = `${ORIGIN}/api/sign-out`) => code(new Request(url, { method: 'POST', headers, body }));

describe('what does not come from the web app of the server', () => {
  const json = { 'content-type': 'application/json' };

  it('is refused', async () => {
    expect(await post({ ...json, origin: 'https://evil.example' }, '{}')).toBe('wrong-origin');
    expect(await post({ ...json, origin: 'null' }, '{}')).toBe('wrong-origin');
    expect(await post(json, '{}')).toBe('wrong-origin');
    expect(await code(new Request(`${ORIGIN}/api/me`, { headers: { origin: 'https://evil.example', cookie: org.admin.cookie! } }))).toBe('wrong-origin');
  });

  it('is refused without HTTPS, except on this computer', async () => {
    expect(await code(new Request('http://kanban.example/api/server'))).toBe('not-secure');
    const local = new Browser(org.server, undefined, 'http://localhost:8787');
    expect((await local.call('GET', '/api/server')).status).toBe(200);
  });
});

describe('a request that takes a long time to arrive', () => {
  it.each([['is removed', 'DELETE', {}, 'signed-out'], ['becomes a user', 'PATCH', { role: 'user' }, 'not-allowed']])('is refused if the person %s in the meantime', async (_, method, body, expected) => {
    const second = await join(org.server, org.admin, 'Piera', { role: 'admin' });
    const slow = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        await org.admin.ok(method, `/api/users/${second.id}`, body);
        controller.enqueue(new TextEncoder().encode('{"name":"Stolen"}'));
        controller.close();
      },
    }, { highWaterMark: 0 });
    const headers = { origin: ORIGIN, 'content-type': 'application/json', cookie: second.browser.cookie! };
    expect(await code(new Request(`${ORIGIN}/api/org`, { method: 'PATCH', headers, body: slow, duplex: 'half' } as RequestInit))).toBe(expected);
    expect((await org.admin.ok('GET', '/api/org')).name).toBe('Acme');
  });
});

describe('a malformed request', () => {
  const headers = { origin: ORIGIN, 'content-type': 'application/json' };
  const signIn = `${ORIGIN}/api/sign-in`;

  it('is refused with its reason', async () => {
    expect(await post(headers, '{', signIn)).toBe('invalid');
    expect(await post(headers, '[]', signIn)).toBe('invalid');
    expect(await post(headers, 'null', signIn)).toBe('invalid');
    expect(await post({ ...headers, 'content-type': 'text/plain' }, '{}', signIn)).toBe('not-json');
    expect(await post(headers, JSON.stringify({ nickname: 'anna', password: 'x'.repeat(70_000) }), signIn)).toBe('too-large');
    expect((await org.admin.call('PATCH', '/api/me', { firstName: '\ud800' })).error?.code).toBe('invalid');
  });

  it('is refused also when it does not say how long it is', async () => {
    const endless = new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new Uint8Array(10_000).fill(32)) });
    expect(await code(new Request(signIn, { method: 'POST', headers, body: endless, duplex: 'half' } as RequestInit))).toBe('too-large');
  });

  it('gets 404 for what does not exist, and 405 for another method', async () => {
    expect((await org.admin.call('GET', '/api/nothing')).error?.code).toBe('not-found');
    expect((await org.admin.call('GET', '/')).error?.code).toBe('not-found');
    expect((await org.admin.call('GET', '/api/boards/../../etc')).error?.code).toBe('not-found');
    expect((await org.admin.call('GET', '/api/boards/%E0%A4%A')).error?.code).toBe('not-found');
    expect((await org.admin.call('DELETE', '/api/org')).error?.code).toBe('wrong-method');
  });
});

describe('when something breaks', () => {
  it('says nothing about it to the client, and no names or secrets in the logs', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    org.server.hasher.meanwhile = () => { throw new Error(`cannot hash ${PASSWORD} of anna`); };
    const answer = await new Browser(org.server).call('POST', '/api/sign-in', { nickname: 'anna', password: PASSWORD });
    expect([answer.status, answer.error]).toEqual([500, { code: 'failed' }]);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).toContain('/api/sign-in');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/anna|plum/);
    log.mockRestore();
  });
});

it('the rules do not depend on Cloudflare (F2-205)', () => {
  const root = joinPath(import.meta.dirname, '..');
  const files = ['core', 'http'].flatMap((folder) =>
    readdirSync(joinPath(root, folder), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts')).map((file) => joinPath(root, folder, file)));
  expect(files.length).toBeGreaterThan(10);
  for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/from '(?:cloudflare:|argon2|.*\/cloudflare\/)/);
});
