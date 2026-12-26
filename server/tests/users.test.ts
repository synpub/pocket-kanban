import { beforeEach, describe, expect, it } from 'vitest';
import { Browser, join, newOrg, PASSWORD, type TestOrg } from './helpers';

let org: TestOrg;
beforeEach(async () => { org = await newOrg(); });
const find = async (id: string) => (await org.admin.ok('GET', '/api/users')).find((user: { id: string }) => user.id === id);
const boardsOf = async (browser: Browser) => (await browser.ok('GET', '/api/boards')).map(({ name, rights }: { name: string; rights: string }) => `${name} ${rights}`);

describe('the people of the Org', () => {
  it('are listed for the admins with their rights', async () => {
    expect(await find(org.writerId)).toEqual({
      id: org.writerId, firstName: 'Walter', lastName: 'Rossi', nickname: 'walter', role: 'user', createdAt: org.server.now, removedAt: null,
      boards: [{ id: org.alpha, rights: 'edit' }], reset: null,
    });
  });

  it('can become admins and go back, without finding their old boards', async () => {
    await org.admin.ok('PATCH', `/api/users/${org.readerId}`, { role: 'admin' });
    expect(await boardsOf(org.reader)).toEqual(['Alpha edit', 'Beta edit']);
    await org.admin.ok('PATCH', `/api/users/${org.readerId}`, { role: 'user' });
    expect(await boardsOf(org.reader)).toEqual([]);
  });

  it('keep their boards if the role is the one they have', async () => {
    await org.admin.ok('PATCH', `/api/users/${org.readerId}`, { role: 'user' });
    expect(await boardsOf(org.reader)).toEqual(['Alpha read']);
  });

  it('always include an admin', async () => {
    expect((await org.admin.call('PATCH', `/api/users/${org.adminId}`, { role: 'user' })).error?.code).toBe('last-admin');
    expect((await org.admin.call('DELETE', `/api/users/${org.adminId}`, {})).error?.code).toBe('last-admin');
    expect((await org.admin.call('DELETE', '/api/me', { password: PASSWORD })).error?.code).toBe('last-admin');
    const second = await join(org.server, org.admin, 'Piera', { role: 'admin' });
    await org.admin.ok('DELETE', '/api/me', { password: PASSWORD });
    expect(org.admin.cookie).toBeNull();
    expect((await second.browser.call('DELETE', '/api/me', { password: PASSWORD })).error?.code).toBe('last-admin');
  });

  it('can be removed: no access, no sessions, but the name stays', async () => {
    await org.admin.ok('DELETE', `/api/users/${org.writerId}`, {});
    expect((await org.writer.call('GET', '/api/me')).status).toBe(401);
    expect((await new Browser(org.server).call('POST', '/api/sign-in', { nickname: 'walter', password: PASSWORD })).status).toBe(401);
    expect(await find(org.writerId)).toMatchObject({ firstName: 'Walter', nickname: null, removedAt: org.server.now, boards: [] });
    await join(org.server, org.admin, 'Walter');
    expect((await org.admin.call('PATCH', `/api/users/${org.writerId}`, { role: 'admin' })).error?.code).toBe('not-found');
  });

  it('leave no cookie when an admin removes themselves from the list', async () => {
    await join(org.server, org.admin, 'Piera', { role: 'admin' });
    await org.admin.ok('DELETE', `/api/users/${org.adminId}`, {});
    expect(org.admin.cookie).toBeNull();
  });

  it('can have their name erased, when they are removed or later, but not before', async () => {
    await org.admin.ok('DELETE', `/api/users/${org.writerId}`, { erase: true });
    expect(await find(org.writerId)).toMatchObject({ firstName: '', lastName: '', erased: true });
    await org.admin.ok('DELETE', `/api/users/${org.readerId}`, {});
    await org.admin.ok('DELETE', `/api/users/${org.readerId}`, { erase: true });
    expect(await find(org.readerId)).toMatchObject({ firstName: '', erased: true });
    expect(JSON.stringify(org.server.db.all('SELECT * FROM users'))).not.toMatch(/Walter|Rita|walter|rita/);
  });
});

describe('the Org', () => {
  it('can be changed by the admins', async () => {
    expect(await org.admin.ok('PATCH', '/api/org', { name: 'Acme Inc.' })).toEqual({ name: 'Acme Inc.', description: 'We make things' });
    expect(await org.admin.ok('PATCH', '/api/org', { description: '' })).toEqual({ name: 'Acme Inc.', description: '' });
    expect((await org.admin.call('PATCH', '/api/org', { name: 'x'.repeat(81) })).error).toEqual({ code: 'invalid', field: 'name' });
    expect((await org.admin.call('PATCH', '/api/org', { description: 'x'.repeat(1_001) })).error?.code).toBe('invalid');
  });
});

describe('the boards', () => {
  it('are created and changed by the admins', async () => {
    const board = await org.admin.ok('POST', '/api/boards', { name: 'Gamma', color: 'teal' });
    expect(board).toEqual({ id: expect.stringMatching(/^[A-Za-z0-9]{16}$/), name: 'Gamma', description: '', color: 'teal', rights: 'edit' });
    expect(await org.admin.ok('PATCH', `/api/boards/${board.id}`, { description: 'Third', color: null })).toEqual({ ...board, description: 'Third', color: null });
    expect((await org.admin.call('PATCH', `/api/boards/${'x'.repeat(16)}`, { name: 'No' })).error?.code).toBe('not-found');
  });

  it('are deleted only by typing their name', async () => {
    expect((await org.admin.call('DELETE', `/api/boards/${org.alpha}`, { name: 'alpha' })).error?.code).toBe('name-does-not-match');
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: ' Alpha ' });
    expect(await boardsOf(org.writer)).toEqual([]);
    expect(await boardsOf(org.admin)).toEqual(['Beta edit']);
  });

  it('are at most 100', async () => {
    for (let i = 2; i < 100; i += 1) await org.admin.ok('POST', '/api/boards', { name: `Board ${i}` });
    expect((await org.admin.call('POST', '/api/boards', { name: 'One more' })).error?.code).toBe('limit');
  });

  it('are given and taken away one by one', async () => {
    const give = (user: string, rights: unknown) => org.admin.call('PUT', `/api/boards/${org.beta}/people/${user}`, { rights });
    await give(org.otherId, 'read');
    expect(await boardsOf(org.other)).toEqual(['Beta read']);
    await give(org.otherId, 'edit');
    expect(await boardsOf(org.other)).toEqual(['Beta edit']);
    await give(org.otherId, null);
    expect(await boardsOf(org.other)).toEqual([]);
    expect((await give(org.adminId, 'read')).error?.code).toBe('admin-has-all');
    expect((await give(`u:${'x'.repeat(12)}`, 'read')).error?.code).toBe('not-found');
    expect((await give(org.otherId, 'write')).error?.code).toBe('invalid');
  });

  it('do not say that they exist to who has no right to them', async () => {
    const other = await org.reader.call('GET', `/api/boards/${org.beta}`);
    const none = await org.reader.call('GET', `/api/boards/${'x'.repeat(16)}`);
    expect([other.status, other.error]).toEqual([none.status, none.error]);
    expect((await org.reader.ok('GET', `/api/boards/${org.alpha}`)).rights).toBe('read');
  });
});
