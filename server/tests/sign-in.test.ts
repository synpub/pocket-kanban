import { beforeEach, describe, expect, it } from 'vitest';
import { COSTS, PACE } from '../core/pace';
import { Browser, newOrg, PASSWORD, secretOf, type TestOrg } from './helpers';

const DAY = 86_400_000;
let org: TestOrg;
beforeEach(async () => { org = await newOrg(); });
const signIn = (browser: Browser, nickname: string, password = PASSWORD) => browser.call('POST', '/api/sign-in', { nickname, password });

describe('signing in', () => {
  it('works whatever the capitals in the nickname', async () => {
    const browser = new Browser(org.server);
    expect((await signIn(browser, ' ANNA ')).data).toMatchObject({ nickname: 'anna', role: 'admin' });
    expect((await browser.ok('GET', '/api/me')).firstName).toBe('Anna');
  });

  it('gives a cookie that scripts cannot read, sent only to this server and over HTTPS', async () => {
    const answer = await signIn(new Browser(org.server), 'anna');
    const [session, device] = answer.headers.getSetCookie();
    expect(session).toMatch(/^__Host-pocket-kanban=[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict$/);
    expect(device).toMatch(/^__Host-pocket-kanban-device=[\w-]{43}; Path=\/; Max-Age=15552000; HttpOnly; Secure; SameSite=Strict$/);
    expect(answer.headers.get('strict-transport-security')).toBe('max-age=31536000');
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  it('answers in the same way, and does the same work, for a wrong password and for an unknown nickname', async () => {
    org.server.hasher.verified.length = 0;
    const wrong = await signIn(new Browser(org.server), 'anna', 'not-the-Password');
    const unknown = await signIn(new Browser(org.server), 'nobody', 'not-the-Password');
    expect(wrong.error).toEqual({ code: 'wrong-sign-in' });
    expect([unknown.status, unknown.error]).toEqual([wrong.status, wrong.error]);
    expect(org.server.hasher.verified).toEqual([`hash of ${PASSWORD}`, null]);
  });

  it('keeps no password and no secret in the database', async () => {
    const browser = new Browser(org.server);
    await signIn(browser, 'anna');
    const sessions = JSON.stringify(org.server.db.all('SELECT * FROM sessions'));
    expect(sessions).not.toContain(browser.cookie!.split('=')[1]);
  });

  it('is refused with a password that is changed while it is being checked', async () => {
    const browser = new Browser(org.server);
    org.server.hasher.meanwhile = async () => {
      org.server.hasher.meanwhile = () => {};
      await org.other.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    };
    expect((await signIn(browser, 'olga')).error?.code).toBe('wrong-sign-in');
  });

  it('is refused if the person is removed while the password is being checked', async () => {
    const browser = new Browser(org.server);
    org.server.hasher.meanwhile = async () => {
      org.server.hasher.meanwhile = () => {};
      await org.admin.ok('DELETE', `/api/users/${org.otherId}`, {});
    };
    expect((await signIn(browser, 'olga')).error?.code).toBe('wrong-sign-in');
  });
});

describe('repeated attempts', () => {
  const fail = async (times: number, nickname: string, address?: string) => {
    let last = await signIn(new Browser(org.server, address), nickname, 'not-the-Password');
    for (let i = 1; i < times; i += 1) last = await signIn(new Browser(org.server, address), nickname, 'not-the-Password');
    return last;
  };

  it('slow down for a nickname, also from other addresses, but never for good', async () => {
    await fail(6, 'anna', '198.51.100.1');
    const blocked = await signIn(new Browser(org.server, '198.51.100.2'), 'anna');
    expect(blocked.status).toBe(429);
    expect(blocked.error).toEqual({ code: 'too-many-attempts', retryAfter: 2 });
    expect(blocked.headers.get('retry-after')).toBe('2');
    org.server.now += 2_000;
    expect((await signIn(new Browser(org.server, '198.51.100.2'), 'anna')).status).toBe(200);
  });

  it('wait at most one minute for a nickname', async () => {
    for (let i = 0; i < 40; i += 1) {
      await fail(1, 'anna', `198.51.100.${i}`);
      org.server.now += 60_000;
    }
    await fail(1, 'anna', '198.51.100.200');
    expect((await signIn(new Browser(org.server, '198.51.100.201'), 'anna')).error?.retryAfter).toBe(60);
  });

  it('slow down for an address that tries many nicknames, not for the others', async () => {
    for (let i = 0; i < 21; i += 1) await fail(1, `nobody${i}`, '198.51.100.9');
    expect((await signIn(new Browser(org.server, '198.51.100.9'), 'anna')).status).toBe(429);
    expect((await signIn(new Browser(org.server, '198.51.100.8'), 'anna')).status).toBe(200);
  });

  it('count the whole network of an IPv6 address', async () => {
    for (let i = 0; i < 21; i += 1) await fail(1, `nobody${i}`, `2001:db8:1:2:${i.toString(16)}::1`);
    expect((await signIn(new Browser(org.server, '2001:db8:1:2::99'), 'anna')).status).toBe(429);
    expect((await signIn(new Browser(org.server, '2001:db8:1:3::99'), 'anna')).status).toBe(200);
  });

  it('cannot be tried all together', async () => {
    const answers = await Promise.all(Array.from({ length: 30 }, () => signIn(new Browser(org.server), 'anna', 'not-the-Password')));
    expect(answers.filter(({ status }) => status === 401).length).toBe(6);
  });

  it('do not leave the others of the office waiting after a success', async () => {
    for (let i = 0; i < 25; i += 1) {
      await fail(1, `nobody${i}`);
      org.server.now += 300_000;
    }
    expect((await signIn(new Browser(org.server), 'anna')).status).toBe(200);
    expect((await signIn(new Browser(org.server), 'walter')).status).toBe(200);
  });

  it('wait at most five minutes for an address', async () => {
    for (let i = 0; i < 40; i += 1) {
      await fail(1, `nobody${i}`);
      org.server.now += 300_000;
    }
    expect((await fail(1, 'nobody')).status).toBe(401);
    expect((await signIn(new Browser(org.server), 'anna')).error?.retryAfter).toBe(300);
  });

  it('are forgotten a day after the first, even if somebody makes a mistake every day', async () => {
    for (let i = 0; i < 40; i += 1) {
      expect((await fail(1, 'anna')).status).toBe(401);
      expect((await signIn(new Browser(org.server), 'anna')).status).toBe(200);
      org.server.now += DAY / 2;
    }
  });

  it('leave nothing in the database after a day', async () => {
    for (let i = 0; i < 30; i += 1) await fail(1, `nobody${i}`, `198.51.100.${i}`);
    org.server.now += DAY;
    await fail(1, 'nobody');
    expect(org.server.db.all('SELECT key FROM attempts').length).toBeLessThanOrEqual(3);
  });

  it('made by others do not stop who has already signed in from that browser', async () => {
    const known = new Browser(org.server, '198.51.100.50');
    await signIn(known, 'olga');
    await known.ok('POST', '/api/sign-out');
    await fail(6, 'olga', '198.51.100.1');
    expect((await signIn(new Browser(org.server, '198.51.100.51'), 'olga')).status).toBe(429);
    expect((await signIn(known, 'olga')).status).toBe(200);
  });

  it('slow down also from a browser already used, which is good only for who has used it', async () => {
    const known = new Browser(org.server, '198.51.100.50');
    await signIn(known, 'olga');
    await fail(6, 'anna', '198.51.100.1');
    expect((await signIn(known, 'anna')).status).toBe(429);
    for (let i = 0; i < 6; i += 1) expect((await signIn(known, 'olga', 'not-the-Password')).status).toBe(401);
    expect((await signIn(known, 'olga')).status).toBe(429);
  });

  it('are forgotten when the right password arrives', async () => {
    await fail(5, 'anna');
    expect((await signIn(new Browser(org.server), 'anna')).status).toBe(200);
    expect((await fail(5, 'anna')).status).toBe(401);
  });

  it('do not count when the server itself fails', async () => {
    org.server.hasher.meanwhile = () => { throw new Error('no answer'); };
    for (let i = 0; i < 10; i += 1) expect((await signIn(new Browser(org.server), 'anna')).status).toBe(500);
    org.server.hasher.meanwhile = () => {};
    expect((await signIn(new Browser(org.server), 'anna')).status).toBe(200);
  });

  it('with the right password have a price too: checking it takes long', async () => {
    const browser = new Browser(org.server);
    for (let n = 0; n < PACE.burst / COSTS.password; n += 1) expect((await signIn(browser, 'anna')).status).toBe(200);
    org.server.hasher.verified.length = 0;
    expect((await signIn(browser, 'anna')).error).toEqual({ code: 'too-many-attempts', retryAfter: COSTS.password / PACE.perSecond });
    expect(org.server.hasher.verified).toEqual([]);
    expect((await signIn(browser, 'walter')).status).toBe(200);
    org.server.now += 4_000;
    expect((await signIn(browser, 'anna')).status).toBe(200);
  });

  it('count when changing the password too', async () => {
    const change = () => org.admin.call('PUT', '/api/me/password', { current: 'not-the-Password', password: 'another-Good-one' });
    for (let i = 0; i < 6; i += 1) expect((await change()).error?.code).toBe('wrong-password');
    expect((await change()).status).toBe(429);
  });
});

describe('a session', () => {
  it('lasts 30 days from the last use', async () => {
    for (let i = 0; i < 3; i += 1) {
      org.server.now += 29 * DAY;
      expect((await org.admin.call('GET', '/api/me')).headers.get('set-cookie')).toContain('Max-Age=2592000');
    }
    org.server.now += 30 * DAY;
    expect((await org.admin.call('GET', '/api/me')).error?.code).toBe('signed-out');
  });

  it('is not written at every request', async () => {
    org.server.now += 60_000;
    expect((await org.admin.call('GET', '/api/me')).headers.get('set-cookie')).toBeNull();
  });

  it('renews its cookie also when the request is refused', async () => {
    org.server.now += 7_200_000;
    const refused = await org.admin.call('GET', `/api/boards/${'x'.repeat(16)}`);
    expect([refused.status, refused.headers.getSetCookie().length]).toEqual([404, 1]);
    expect(org.admin.cookie).toMatch(/=[\w-]{43}$/);
  });

  it('renews its cookie also together with that of the browser', async () => {
    org.server.now += 7_200_000;
    const answer = await org.admin.call('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    expect(answer.headers.getSetCookie().map((cookie) => cookie.split('=')[0]).sort()).toEqual(['__Host-pocket-kanban', '__Host-pocket-kanban-device']);
  });

  it('leaves no cookie when it ends itself', async () => {
    const [{ id }] = await org.other.ok('GET', '/api/me/sessions');
    await org.other.ok('DELETE', `/api/me/sessions/${id}`);
    expect(org.other.cookie).toBeNull();
  });

  it('ends with sign-out', async () => {
    const copy = new Browser(org.server);
    copy.cookie = org.admin.cookie;
    await org.admin.ok('POST', '/api/sign-out');
    expect(org.admin.cookie).toBeNull();
    expect((await copy.call('GET', '/api/me')).status).toBe(401);
  });

  it('can be seen and ended from another browser, by its owner only', async () => {
    const second = new Browser(org.server);
    await signIn(second, 'anna');
    const sessions = await org.admin.ok('GET', '/api/me/sessions');
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ browser: 'Chrome, macOS' });
    expect(sessions.filter((session: { current: boolean }) => session.current)).toHaveLength(1);
    const { id } = sessions.find((session: { current: boolean }) => !session.current);
    expect((await org.other.call('DELETE', `/api/me/sessions/${id}`)).error?.code).toBe('not-found');
    await org.admin.ok('DELETE', `/api/me/sessions/${id}`);
    expect((await second.call('GET', '/api/me')).status).toBe(401);
  });

  it('is one of 20 at most: the least recent ends', async () => {
    for (let i = 0; i < 20; i += 1) {
      org.server.now += 1_000;
      await signIn(new Browser(org.server), 'anna');
    }
    expect((await org.admin.call('GET', '/api/me')).status).toBe(401);
  });
});

describe('one’s own profile', () => {
  const rename = (change: object) => org.other.call('PUT', '/api/me/nickname', { password: PASSWORD, ...change });

  it('can be changed, with a nickname that nobody has', async () => {
    expect(await org.other.ok('PATCH', '/api/me', { firstName: ' Olga Maria ' })).toMatchObject({ firstName: 'Olga Maria', lastName: 'Rossi', nickname: 'olga' });
    expect(await rename({ nickname: 'OM.1' })).toMatchObject({ data: { firstName: 'Olga Maria', nickname: 'om.1' } });
    expect((await rename({ nickname: 'Anna' })).error?.code).toBe('nickname-taken');
    expect((await org.other.call('PATCH', '/api/me', { role: 'admin' })).error?.code).toBe('invalid');
    expect((await rename({ nickname: 'om.1' })).status).toBe(200);
  });

  it('asks for the password before changing how one signs in, or leaving', async () => {
    expect((await rename({ nickname: 'olga2', password: 'not-the-Password' })).error?.code).toBe('wrong-password');
    expect((await org.other.call('DELETE', '/api/me', { password: 'not-the-Password' })).error?.code).toBe('wrong-password');
    expect((await org.other.ok('GET', '/api/me')).nickname).toBe('olga');
  });

  it('cannot have a nickname that is in the password', async () => {
    expect((await rename({ nickname: 'tractor' })).error?.code).toBe('password-has-nickname');
  });

  it('says whether a nickname can be had, without changing anything', async () => {
    const look = (nickname: string) => org.other.call('POST', '/api/me/nickname/look', { nickname });
    expect((await look('nobody-yet')).data).toEqual({ free: true });
    expect((await look(' Anna ')).data).toEqual({ free: false });
    // One's own.
    expect((await look('olga')).data).toEqual({ free: true });
    expect((await look('no')).error).toEqual({ code: 'invalid', field: 'nickname' });
    expect((await org.other.ok('GET', '/api/me')).nickname).toBe('olga');
  });

  it('is not a way to try all the nicknames', async () => {
    const look = () => org.other.call('POST', '/api/me/nickname/look', { nickname: 'anna' });
    for (let i = 0; i < PACE.burst / COSTS.nickname; i += 1) expect((await look()).status).toBe(200);
    expect((await look()).error).toEqual({ code: 'too-many-attempts', retryAfter: 1 });
  });

  it.each(['ab', 'a b c', 'é'.repeat(4), 'x'.repeat(31), ''])('refuses the nickname "%s"', async (nickname) => {
    expect((await rename({ nickname })).error).toEqual({ code: 'invalid', field: 'nickname' });
  });

  it.each([{ firstName: ' ' }, { firstName: 'a\u0000b' }, { lastName: 'x'.repeat(40) }])(
    'refuses %j', async (change) => {
      expect((await org.other.call('PATCH', '/api/me', change)).error).toEqual({ code: 'invalid', field: Object.keys(change)[0] });
    });

  it('with a new password, stays signed in only here', async () => {
    const second = new Browser(org.server);
    await signIn(second, 'anna');
    await org.admin.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    expect((await org.admin.call('GET', '/api/me')).status).toBe(200);
    expect((await second.call('GET', '/api/me')).status).toBe(401);
    expect((await signIn(second, 'anna')).status).toBe(401);
    expect((await signIn(second, 'anna', 'another-Good-one')).status).toBe(200);
  });

  it.each([['one chooses another', 'change'], ['a reset link is used', 'reset']])('with a new password, only this browser is known: %s', async (_, how) => {
    const thief = new Browser(org.server, '198.51.100.50');
    await signIn(thief, 'olga');
    if (how === 'reset') {
      const { link } = await org.admin.ok('POST', `/api/users/${org.otherId}/reset`);
      await org.other.ok('POST', '/api/resets/use', { secret: secretOf(link), password: 'another-Good-one' });
    } else {
      await org.other.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    }
    for (let i = 0; i < 6; i += 1) await signIn(new Browser(org.server, '198.51.100.1'), 'olga', 'not-the-Password');
    expect((await signIn(thief, 'olga')).status).toBe(429);
    expect((await signIn(org.other, 'olga', 'another-Good-one')).status).toBe(200);
  });

  it.each([['being checked', 1], ['being hashed', 2]])('gets no new password if the session ends while one is %s', async (_, turn) => {
    let turns = 0;
    org.server.hasher.meanwhile = async () => {
      turns += 1;
      if (turns !== turn) return;
      const copy = new Browser(org.server);
      copy.cookie = org.admin.cookie;
      await copy.ok('POST', '/api/sign-out');
    };
    expect((await org.admin.call('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' })).status).toBe(401);
    expect((await signIn(new Browser(org.server), 'anna')).status).toBe(200);
  });
});
