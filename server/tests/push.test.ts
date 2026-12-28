import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../../src/model/ids';
import { isPushService } from '../../src/org/push-services';
import { Extension, newOrg, openBoard, PASSWORD, send, type TestOrg } from './helpers';
import type { Socket } from './world';

const CHROME = 'https://fcm.googleapis.com/fcm/send/abc:def';
const FIREFOX = 'https://updates.push.services.mozilla.com/wpush/v2/xyz';
let org: TestOrg;
let admin: Socket;
const [col, card] = [newId(), newId()];
const mention = (...people: readonly string[]) => send(admin, { t: 'comment.add', card, id: newId(), text: 'Look', mentions: people });
const endpoints = () => org.server.pushed.map(({ endpoint }) => endpoint);
const waiting = () => org.server.db.all<{ due: number }>('SELECT due FROM pushes').map(({ due }) => due);

beforeEach(async () => {
  org = await newOrg();
  admin = await openBoard(org, org.admin, org.alpha);
  await send(admin, { t: 'col.add', id: col, name: 'To do', pos: 'a0' }, { t: 'card.add', id: card, col, pos: 'a0', title: 'Pay' });
  await org.writer.ok('PUT', '/api/me/push', { endpoint: CHROME });
});

describe('system notifications with the browser closed', () => {
  it('several events close together make one, a few seconds later', async () => {
    await mention(org.writerId);
    await mention(org.writerId);
    expect(org.server.pushed).toEqual([]);
    expect(org.server.wakeAt).toBe(org.server.now + 10_000);
    await org.server.wake();
    expect(endpoints()).toEqual([CHROME]);
    await org.server.wake();
    expect(org.server.pushed).toHaveLength(1);
  });

  it('are signed by this server, and say nothing', async () => {
    const { key } = await org.writer.ok('GET', '/api/push');
    await mention(org.writerId);
    await org.server.wake();
    const { headers } = org.server.pushed[0]!;
    const [, token, sentKey] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(headers.authorization!)!;
    const [head, claims, signature] = token!.split('.');
    const publicKey = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(sentKey).toBe(key);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(signature!, 'base64url'), Buffer.from(`${head}.${claims}`))).toBe(true);
    const { aud, exp, sub } = JSON.parse(Buffer.from(claims!, 'base64url').toString());
    expect([aud, sub]).toEqual(['https://fcm.googleapis.com', 'https://github.com/synpub/pocket-kanban']);
    expect(exp).toBe(Math.floor(org.server.now / 1_000) + 12 * 60 * 60);
    expect(JSON.stringify(headers)).not.toContain('Pay');
  });

  it('do not come if everything was read meanwhile', async () => {
    await mention(org.writerId);
    await org.writer.ok('POST', '/api/me/notices/read', { board: org.alpha, card });
    await org.server.wake();
    expect(org.server.pushed).toEqual([]);
    expect(waiting()).toEqual([0]);
  });

  it('are tried again if the service does not answer, and forgotten if the browser is gone', async () => {
    await mention(org.writerId);
    for (const status of [null, 503, 429]) {
      org.server.pushStatus = status;
      await org.server.wake();
      expect(waiting()).toEqual([1]);
      expect(org.server.wakeAt).toBe(org.server.now + 5 * 60_000);
    }
    org.server.pushStatus = 410;
    await org.server.wake();
    expect(waiting()).toEqual([]);
  });

  it('are given up after a few times, until there is something else to tell', async () => {
    const wakes = async (times: number) => { for (let n = 0; n < times; n++) await org.server.wake(); };
    org.server.pushStatus = 503;
    await mention(org.writerId);
    await wakes(7);
    expect([org.server.pushed.length, waiting()]).toEqual([5, [0]]);
    await mention(org.writerId);
    await wakes(3);
    expect([org.server.pushed.length, waiting()]).toEqual([6, [0]]);
    // What waits to be tried again goes with the news.
    org.server.db.all('UPDATE pushes SET due = 1, tries = 1');
    org.server.wakeAt = null;
    await mention(org.writerId);
    expect(org.server.wakeAt).toBe(org.server.now + 10_000);
    await wakes(5);
    // It is there again.
    org.server.pushStatus = 201;
    await mention(org.writerId);
    await wakes(1);
    expect(org.server.db.all('SELECT due, tries FROM pushes')).toEqual([{ due: 0, tries: 0 }]);
  });

  it('go in small groups', async () => {
    const people = Array.from({ length: 45 }, (_, n) => `u:${String(n).padStart(16, 'x')}`);
    for (const [n, id] of people.entries()) {
      org.server.db.all("INSERT INTO users (id, first_name, last_name, nickname, password, role, created_at) VALUES (?, 'P', 'Q', ?, 'x', 'user', 0)", id, `p${n}`);
      org.server.db.all("INSERT INTO access (user, board, rights) VALUES (?, ?, 'read')", id, org.alpha);
      org.server.db.all('INSERT INTO pushes (session, user, endpoint, due) VALUES (?, ?, ?, 1)', `s${n}`, id, `${CHROME}${n}`);
      org.server.db.all("INSERT INTO notices (user, at, board, seq, kind, author, card, title, more) VALUES (?, ?, ?, 1, 'assigned', ?, ?, 'Pay', 0)", id, org.server.now, org.alpha, org.adminId, card);
    }
    await org.server.wake();
    expect(org.server.pushed).toHaveLength(40);
    expect(org.server.wakeAt).toBe(org.server.now);
    // Those that failed wait: the others are not kept out, and nobody is in a hurry.
    org.server.db.all('UPDATE pushes SET due = 1, tries = 1 WHERE session IN (SELECT session FROM pushes WHERE due = 0 AND session LIKE \'s%\')');
    org.server.pushStatus = 503;
    await org.server.wake();
    expect(new Set(endpoints()).size).toBe(45);
    expect(org.server.wakeAt).toBe(org.server.now + 5 * 60_000);
  });

  it('end with the session, and when they are turned off', async () => {
    await org.writer.ok('DELETE', '/api/me/push');
    expect(waiting()).toEqual([]);
    await org.writer.ok('PUT', '/api/me/push', { endpoint: CHROME });
    await org.writer.ok('PUT', '/api/me/push', { endpoint: FIREFOX });
    expect(waiting()).toEqual([0]);
    await org.writer.ok('POST', '/api/sign-out');
    expect(waiting()).toEqual([]);
  });

  it('are for who is signed in there now', async () => {
    await org.reader.ok('PUT', '/api/me/push', { endpoint: CHROME });
    expect(org.server.db.all('SELECT user FROM pushes')).toEqual([{ user: org.readerId }]);
  });

  it('are not for an extension, which looks by itself', async () => {
    const extension = new Extension(org.server);
    await extension.connect((await org.writer.ok('POST', '/api/me/connection-code')).code);
    expect((await extension.call('PUT', '/api/me/push', { endpoint: CHROME })).error?.code).toBe('wrong-origin');
  });

  it('can only be sent to the push services of the browsers', async () => {
    for (const address of [CHROME, FIREFOX, 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(isPushService(address)).toBe(true);
    for (const address of [
      'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a:b@fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/',
      'https://evilpush.apple.com/', 'https://localhost/', 'https://169.254.169.254/', 'nothing',
    ]) expect(isPushService(address)).toBe(false);
    expect((await org.writer.call('PUT', '/api/me/push', { endpoint: 'https://evil.example/' })).error?.code).toBe('invalid');
  });

  it('are not given to who has just changed the password elsewhere', async () => {
    await org.writer.ok('PUT', '/api/me/password', { current: PASSWORD, password: 'another-Good-one' });
    expect(org.server.db.all('SELECT count(*) AS n FROM pushes')).toEqual([{ n: 1 }]);
  });
});
