import { describe, expect, it } from 'vitest';
import { fromProxy, settingsProblem } from '../docker/proxy';

const ADDRESS = 'https://kanban.example.com';
const KEY = 'k'.repeat(64);
const ask = (headers: Record<string, string> = {}, path = '/api/me?a=1', init: RequestInit = {}): Request => new Request(`http://10.0.0.5:8080${path}`, { ...init, headers });

describe('the settings of the container', () => {
  it('accepts an https address, or one of this computer', () => {
    for (const address of [ADDRESS, 'https://kanban.example.com:8443', 'http://localhost:8080', 'http://127.0.0.1:8080']) expect(settingsProblem(address, KEY)).toBeNull();
  });
  it('refuses any other address', () => {
    for (const address of [undefined, '', 'kanban.example.com', 'http://kanban.example.com', 'ftp://localhost', `${ADDRESS}/`, `${ADDRESS}/boards`, 'https://me@kanban.example.com']) expect(settingsProblem(address, KEY)).toMatch(/^ADDRESS/);
  });
  it('refuses a key that could be guessed, or that a header cannot carry', () => {
    for (const key of [undefined, '', 'k'.repeat(39), `${KEY} `, 'change me '.repeat(5)]) expect(settingsProblem(ADDRESS, key)).toMatch(/^OPERATOR_KEY/);
  });
});

describe('a request that arrives from the proxy', () => {
  it('is for the address of the settings, whatever it says', () => {
    expect(fromProxy(ask({ host: 'evil.example', 'x-forwarded-host': 'evil.example' }), ADDRESS)!.url).toBe(`${ADDRESS}/api/me?a=1`);
    // Not another server, even if the path looks like one.
    expect(new URL(fromProxy(ask({}, '//evil.example/api/me'), ADDRESS)!.url).origin).toBe(ADDRESS);
  });
  it('comes from the last address of the list, the only one that the proxy has written', () => {
    const address = (headers: Record<string, string>) => fromProxy(ask(headers), ADDRESS)!.headers.get('cf-connecting-ip');
    expect(address({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9', 'cf-connecting-ip': '2.2.2.2' })).toBe('203.0.113.9');
    expect(address({ 'x-forwarded-for': '::ffff:203.0.113.9' })).toBe('203.0.113.9');
    expect(address({ 'x-forwarded-for': '2001:db8::1' })).toBe('2001:db8::1');
    expect(address({ 'cf-connecting-ip': '2.2.2.2' })).toBeNull();
  });
  it('is refused if the browser has not used https', () => {
    expect(fromProxy(ask({ 'x-forwarded-proto': 'http' }), ADDRESS)).toBeNull();
    expect(fromProxy(ask({ 'x-forwarded-proto': 'https' }), ADDRESS)).not.toBeNull();
    expect(fromProxy(ask({ 'x-forwarded-proto': 'http' }), 'http://localhost:8080')).not.toBeNull();
  });
  it('keeps its method, its content and its other headers', async () => {
    const request = fromProxy(ask({ origin: ADDRESS, cookie: 'a=b' }, '/api/x', { method: 'POST', body: 'text' }), ADDRESS)!;
    expect([request.method, request.headers.get('origin'), request.headers.get('cookie'), await request.text()]).toEqual(['POST', ADDRESS, 'a=b', 'text']);
  });
});
