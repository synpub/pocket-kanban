import { beforeEach, describe, expect, it } from 'vitest';
import { COSTS, PACE } from '../core/pace';
import { Browser, join, newOrg, ORIGIN, PASSWORD, secretOf, type TestOrg } from './helpers';

const DAY = 86_400_000;
let org: TestOrg;
beforeEach(async () => { org = await newOrg(); });
const luca = { firstName: 'Luca', lastName: 'Bianchi', nickname: 'luca', password: PASSWORD };
const invite = async (access: object = { role: 'user', boards: [{ id: org.alpha, rights: 'read' }] }): Promise<{ id: string; link: string; secret: string }> => {
  const made = await org.admin.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', ...access });
  return { ...made, secret: secretOf(made.link) };
};
const look = (secret: string) => new Browser(org.server).call('POST', '/api/invitations/look', { secret });
const accept = (secret: string, over: object = {}) => new Browser(org.server).call('POST', '/api/invitations/accept', { secret, ...luca, ...over });

describe('an invitation', () => {
  it('is a link with the secret after the #, of which the server keeps only the hash', async () => {
    const { link, secret } = await invite();
    expect(link).toBe(`${ORIGIN}/invite#${secret}`);
    expect(secret).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(org.server.db.all('SELECT * FROM invitations'))).not.toContain(secret);
    expect(JSON.stringify(await org.admin.ok('GET', '/api/invitations'))).not.toContain(secret);
  });

  it('shows the Org and the boards, and nothing about the others', async () => {
    const { secret } = await invite();
    expect((await look(secret)).data).toEqual({
      org: { name: 'Acme', description: 'We make things' }, firstName: 'Luca', lastName: 'Bianchi', role: 'user', boards: ['Alpha'], expiresAt: org.server.now + 7 * DAY,
    });
  });

  it('still works for the person, once, after 100 programs have opened it (criterion 6)', async () => {
    const { secret } = await invite();
    await Promise.all(Array.from({ length: 100 }, () => look(secret)));
    const joined = await accept(secret, { firstName: 'Luca Maria' });
    expect(joined.data).toMatchObject({ firstName: 'Luca Maria', nickname: 'luca', role: 'user' });
    expect((await accept(secret, { nickname: 'luca2' })).error?.code).toBe('no-such-link');
    expect((await look(secret)).error?.code).toBe('no-such-link');
    expect((await org.admin.ok('GET', '/api/invitations'))).toEqual([]);
  });

  it('gives those rights, and enters at once', async () => {
    const { browser } = await join(org.server, org.admin, 'Piera', { role: 'user', boards: [{ id: org.alpha, rights: 'read' }, { id: org.beta, rights: 'edit' }] });
    const boards = await browser.ok('GET', '/api/boards');
    expect(boards.map(({ name, rights }: { name: string; rights: string }) => [name, rights])).toEqual([['Alpha', 'read'], ['Beta', 'edit']]);
  });

  it('can make an admin, who sees everything', async () => {
    const { secret } = await invite({ role: 'admin' });
    expect((await look(secret)).data).toMatchObject({ role: 'admin', boards: ['Alpha', 'Beta'] });
    const { browser } = await join(org.server, org.admin, 'Piera', { role: 'admin' });
    expect(await browser.ok('GET', '/api/users')).toHaveLength(5);
  });

  it('cannot be used to try all the nicknames', async () => {
    const { secret } = await invite();
    for (let n = 0; n < PACE.burst / COSTS.password; n += 1) expect((await accept(secret, { nickname: 'anna' })).error?.code).toBe('nickname-taken');
    expect((await accept(secret, { nickname: 'anna' })).error?.code).toBe('too-many-attempts');
    org.server.now += 4_000;
    expect((await accept(secret)).status).toBe(200);
  });

  it('is used once, even by two people at the same moment', async () => {
    const { secret } = await invite();
    const answers = await Promise.all([accept(secret), accept(secret, { nickname: 'luca2' })]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
  });

  it.each([
    [{ nickname: 'anna' }, 'nickname-taken'], [{ nickname: 'Anna' }, 'nickname-taken'], [{ password: 'too-short' }, 'weak-password'], [{ password: 'x1-'.repeat(43) }, 'password-too-long'],
    [{ password: 'Password123' }, 'common-password'], [{ password: 'abababababab' }, 'common-password'], [{ password: 'my-LUCA-password' }, 'password-has-nickname'],
  ])('is not used up by %j', async (over, code) => {
    const { secret } = await invite();
    expect((await accept(secret, over)).error?.code).toBe(code);
    expect((await accept(secret)).status).toBe(200);
  });

  it('expires after 7 days, stays in the list, and can get a new link', async () => {
    const { id, secret } = await invite();
    org.server.now += 7 * DAY;
    expect((await accept(secret)).error?.code).toBe('no-such-link');
    const list = await org.admin.ok('GET', '/api/invitations');
    expect(list).toMatchObject([{ id, firstName: 'Luca', lastName: 'Bianchi', role: 'user', boards: [{ id: org.alpha, rights: 'read' }], expired: true }]);
    const { link } = await org.admin.ok('POST', `/api/invitations/${id}/link`);
    expect((await accept(secret)).error?.code).toBe('no-such-link');
    expect((await accept(secretOf(link))).status).toBe(200);
  });

  it('leaves the list 30 days after it has expired', async () => {
    await invite();
    org.server.now += 29 * DAY;
    await org.admin.ok('GET', '/api/me');
    org.server.now += 8 * DAY;
    expect(await org.admin.ok('GET', '/api/invitations')).toEqual([]);
  });

  it('can be cancelled', async () => {
    const { id, secret } = await invite();
    await org.admin.ok('DELETE', `/api/invitations/${id}`);
    expect((await accept(secret)).error?.code).toBe('no-such-link');
    expect((await org.admin.call('DELETE', `/api/invitations/${id}`)).error?.code).toBe('not-found');
    expect((await org.admin.call('POST', `/api/invitations/${id}/link`)).error?.code).toBe('not-found');
  });

  it('loses the boards that are deleted', async () => {
    const { secret } = await invite();
    await org.admin.ok('DELETE', `/api/boards/${org.alpha}`, { name: 'Alpha' });
    expect((await look(secret)).data.boards).toEqual([]);
    expect((await accept(secret)).status).toBe(200);
  });

  it('is only for boards that exist, each once, and an admin needs none', async () => {
    const call = (access: object) => org.admin.call('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', ...access });
    const alpha = { id: org.alpha, rights: 'read' };
    expect((await call({ role: 'user', boards: [{ id: 'x'.repeat(16), rights: 'read' }] })).error?.code).toBe('not-found');
    expect((await call({ role: 'user', boards: [alpha, alpha] })).error?.code).toBe('invalid');
    expect((await call({ role: 'user' })).error?.code).toBe('invalid');
    expect((await call({ role: 'admin', boards: [alpha] })).error?.code).toBe('invalid');
    expect(await org.admin.ok('GET', '/api/invitations')).toEqual([]);
  });

  it.each(['is removed', 'becomes a user'])('stops working when the admin who made it %s', async (how) => {
    const second = await join(org.server, org.admin, 'Piera', { role: 'admin' });
    const { link } = await second.browser.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'admin' });
    const reset = await second.browser.ok('POST', `/api/users/${org.otherId}/reset`);
    if (how === 'is removed') await org.admin.ok('DELETE', `/api/users/${second.id}`, {});
    else await org.admin.ok('PATCH', `/api/users/${second.id}`, { role: 'user' });
    expect((await accept(secretOf(link))).error?.code).toBe('no-such-link');
    expect((await new Browser(org.server).call('POST', '/api/resets/look', { secret: secretOf(reset.link) })).error?.code).toBe('no-such-link');
  });

  it('is refused when the Org has 200 people, counting who is invited', async () => {
    for (let i = 0; i < 196; i += 1) await invite();
    const one = { firstName: 'Luca', lastName: 'Bianchi', role: 'admin' };
    expect((await org.admin.call('POST', '/api/invitations', one)).error?.code).toBe('limit');
    const [{ id }] = await org.admin.ok('GET', '/api/invitations');
    await org.admin.ok('POST', `/api/invitations/${id}/link`);
    // The same invitations, expired, cannot be made good again on top of the new ones.
    org.server.now += 8 * DAY;
    for (let i = 0; i < 196; i += 1) await invite();
    expect((await org.admin.call('POST', `/api/invitations/${id}/link`)).error?.code).toBe('limit');
  });

  it('is not enough to become the 201st person', async () => {
    const { secret } = await invite();
    for (let i = 0; i < 196; i += 1) {
      org.server.db.all("INSERT INTO users (id, first_name, last_name, nickname, password, role, created_at) VALUES (?, 'X', 'Y', ?, 'x', 'user', 0)", `u:${i}`, `x${i}`);
    }
    expect((await accept(secret)).error?.code).toBe('limit');
  });

  it('belongs to the admin who has renewed it', async () => {
    const second = await join(org.server, org.admin, 'Piera', { role: 'admin' });
    const { id } = await second.browser.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'admin' });
    const { link } = await org.admin.ok('POST', `/api/invitations/${id}/link`);
    await org.admin.ok('DELETE', `/api/users/${second.id}`, {});
    expect((await accept(secretOf(link))).status).toBe(200);
  });
});

describe('a reset link', () => {
  const reset = async (user = org.otherId): Promise<string> => secretOf((await org.admin.ok('POST', `/api/users/${user}/reset`)).link);
  const use = (secret: string, password = 'another-Good-one') => new Browser(org.server).call('POST', '/api/resets/use', { secret, password });

  it('gives a new password, once, and ends the sessions', async () => {
    const secret = await reset();
    expect((await new Browser(org.server).call('POST', '/api/resets/look', { secret })).data).toEqual({ org: 'Acme', firstName: 'Olga', nickname: 'olga' });
    expect((await use(secret, 'olga-likes-cats')).error?.code).toBe('password-has-nickname');
    expect((await use(secret)).data).toMatchObject({ nickname: 'olga' });
    expect((await use(secret)).error?.code).toBe('no-such-link');
    expect((await org.other.call('GET', '/api/me')).status).toBe(401);
    expect((await new Browser(org.server).call('POST', '/api/sign-in', { nickname: 'olga', password: PASSWORD })).status).toBe(401);
  });

  it('tells the admin that it was used', async () => {
    const state = async () => (await org.admin.ok('GET', '/api/users')).find(({ id }: { id: string }) => id === org.otherId).reset;
    expect(await state()).toBeNull();
    const secret = await reset();
    expect(await state()).toEqual({ expiresAt: org.server.now + DAY, usedAt: null });
    await use(secret);
    expect(await state()).toEqual({ expiresAt: org.server.now + DAY, usedAt: org.server.now });
  });

  it('expires after 24 hours, is replaced by a new one, and can be cancelled', async () => {
    const [first, second] = [await reset(), await reset()];
    expect((await use(first)).error?.code).toBe('no-such-link');
    org.server.now += DAY;
    expect((await use(second)).error?.code).toBe('no-such-link');
    const third = await reset();
    await org.admin.ok('DELETE', `/api/users/${org.otherId}/reset`);
    expect((await use(third)).error?.code).toBe('no-such-link');
  });

  it('frees who was slowed down by the attempts of others', async () => {
    for (let i = 0; i < 7; i += 1) await new Browser(org.server).call('POST', '/api/sign-in', { nickname: 'olga', password: 'not-the-Password' });
    await use(await reset());
    expect((await new Browser(org.server, '198.51.100.7').call('POST', '/api/sign-in', { nickname: 'olga', password: 'another-Good-one' })).status).toBe(200);
  });

  it('stops working when the person chooses another password', async () => {
    const secret = await reset();
    await org.other.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    expect((await use(secret, 'yet-Another-one')).error?.code).toBe('no-such-link');
  });

  it('is not made for who is not there any more', async () => {
    await org.admin.ok('DELETE', `/api/users/${org.otherId}`, {});
    expect((await org.admin.call('POST', `/api/users/${org.otherId}/reset`)).error?.code).toBe('not-found');
  });
});
