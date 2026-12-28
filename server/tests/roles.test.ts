import { beforeEach, describe, expect, it } from 'vitest';
import { ROUTES } from '../http/routes';
import { Browser, newOrg, operator, type TestOrg } from './helpers';

type Who = 'nobody' | 'other' | 'reader' | 'writer' | 'admin' | 'operator';
const EVERYONE: readonly Who[] = ['nobody', 'other', 'reader', 'writer', 'admin', 'operator'];
const SIGNED_IN: readonly Who[] = ['other', 'reader', 'writer', 'admin'];
const ON_ALPHA: readonly Who[] = ['reader', 'writer', 'admin'];
const WRITERS: readonly Who[] = ['writer', 'admin'];
const ADMIN: readonly Who[] = ['admin'];

/** Who can do what. Every request of the server must be here (criterion 5 of 6.11). */
const ALLOWED: Readonly<Record<string, readonly [who: readonly Who[], body?: (org: TestOrg) => unknown]>> = {
  'GET /api/server': [EVERYONE],
  'POST /api/server/proof': [EVERYONE, () => ({ challenge: 'c'.repeat(43) })],
  'GET /api/operator/status': [['operator']],
  'POST /api/operator/setup-token': [['operator']],
  'POST /api/setup/look': [EVERYONE, () => ({ token: 's'.repeat(43) })],
  'POST /api/setup': [EVERYONE, () => ({ token: 's'.repeat(43), firstName: 'X', lastName: 'Y', nickname: 'xyz', password: 'plum-Tractor-42' })],
  'POST /api/setup/password': [EVERYONE, (org) => ({ token: 's'.repeat(43), user: org.adminId, password: 'plum-Tractor-42' })],
  'POST /api/sign-in': [EVERYONE, () => ({ nickname: 'nobody', password: 'x' })],
  'POST /api/sign-out': [EVERYONE],
  'POST /api/invitations/look': [EVERYONE, () => ({ secret: 's'.repeat(43) })],
  'POST /api/invitations/accept': [EVERYONE, () => ({ secret: 's'.repeat(43), firstName: 'X', lastName: 'Y', nickname: 'xyz', password: 'plum-Tractor-42' })],
  'POST /api/resets/look': [EVERYONE, () => ({ secret: 's'.repeat(43) })],
  'POST /api/resets/use': [EVERYONE, () => ({ secret: 's'.repeat(43), password: 'plum-Tractor-42' })],
  // Only for an extension: see extension.test.ts.
  'POST /api/connect': [[], () => ({ secret: 's'.repeat(43) })],
  'POST /api/me/connection-code': [SIGNED_IN],
  'GET /api/me': [SIGNED_IN],
  'PATCH /api/me': [SIGNED_IN, () => ({ firstName: 'New' })],
  'PUT /api/me/password': [SIGNED_IN, () => ({ current: 'plum-Tractor-42', password: 'another-Good-one' })],
  'PUT /api/me/nickname': [SIGNED_IN, () => ({ nickname: 'new', password: 'plum-Tractor-42' })],
  'POST /api/me/nickname/look': [SIGNED_IN, () => ({ nickname: 'new' })],
  'DELETE /api/me': [SIGNED_IN, () => ({ password: 'plum-Tractor-42' })],
  'GET /api/me/sessions': [SIGNED_IN],
  'DELETE /api/me/sessions/:session': [SIGNED_IN],
  'GET /api/me/notices': [SIGNED_IN],
  'GET /api/me/notices/unread': [SIGNED_IN],
  'POST /api/me/notices/read': [SIGNED_IN, () => ({ until: 1 })],
  'GET /api/me/wishes': [SIGNED_IN],
  'PUT /api/boards/:board/wishes': [ON_ALPHA, () => ({ kinds: ['created'] })],
  'GET /api/boards/:board/people': [ON_ALPHA],
  'POST /api/me/line': [SIGNED_IN],
  'GET /api/push': [SIGNED_IN],
  'PUT /api/me/push': [SIGNED_IN, () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/x' })],
  'DELETE /api/me/push': [SIGNED_IN],
  'GET /api/org': [SIGNED_IN],
  'PATCH /api/org': [ADMIN, () => ({ name: 'New' })],
  'GET /api/space': [ADMIN],
  'GET /api/boards': [SIGNED_IN],
  'GET /api/boards/:board': [ON_ALPHA],
  'POST /api/boards': [ADMIN, () => ({ name: 'New' })],
  'PATCH /api/boards/:board': [ADMIN, () => ({ name: 'New' })],
  'POST /api/boards/:board/ticket': [ON_ALPHA],
  'GET /api/boards/:board/history': [ON_ALPHA],
  'GET /api/boards/:board/files/:sha': [ON_ALPHA],
  'PUT /api/boards/:board/files/:sha': [WRITERS],
  'DELETE /api/boards/:board': [ADMIN, () => ({ name: 'Alpha' })],
  'PUT /api/boards/:board/people/:user': [ADMIN, () => ({ rights: 'edit' })],
  'POST /api/copies': [ADMIN],
  'GET /api/copies/:board': [ADMIN],
  'DELETE /api/copies/:board': [ADMIN],
  'POST /api/copies/:board/log': [ADMIN],
  'PUT /api/copies/:board': [ADMIN],
  'PUT /api/copies/:board/files/:sha': [ADMIN],
  'POST /api/copies/:board/files': [ADMIN, () => ({ files: [] })],
  'POST /api/copies/:board/end': [ADMIN, () => ({ access: [] })],
  'GET /api/users': [ADMIN],
  'PATCH /api/users/:user': [ADMIN, () => ({ role: 'admin' })],
  'DELETE /api/users/:user': [ADMIN, () => ({ erase: true })],
  'POST /api/users/:user/reset': [ADMIN],
  'DELETE /api/users/:user/reset': [ADMIN],
  'GET /api/invitations': [ADMIN],
  'POST /api/invitations': [ADMIN, () => ({ firstName: 'X', lastName: 'Y', role: 'admin' })],
  'DELETE /api/invitations/:invitation': [ADMIN],
  'POST /api/invitations/:invitation/link': [ADMIN],
};

/** These requests answer that the secret, or the password, is wrong: it means that they were taken into consideration. */
const PAST_THE_DOOR = new Set(['no-such-link', 'wrong-sign-in', 'last-admin', 'not-found', 'wrong-content']);
const tables = ['org', 'users', 'boards', 'access', 'invitations', 'resets', 'setup_token', 'connections', 'connection_codes', 'file_space', 'deleted_boards', 'copies', 'notices', 'wishes', 'pushes'];
/** For who cannot see the board, it does not exist. */
const hidden = (path: string, method: string, who: Who): boolean => who === 'other' && path.startsWith('/api/boards/:board') && (method === 'GET' || !ALLOWED[`${method} ${path}`]![0].every((each) => each === 'admin'));

let org: TestOrg;
let invitation: string;
beforeEach(async () => {
  org = await newOrg();
  invitation = (await org.admin.ok('POST', '/api/invitations', { firstName: 'Luca', lastName: 'Bianchi', role: 'admin' })).id;
  await org.admin.ok('POST', `/api/users/${org.otherId}/reset`);
});

const as = (who: Who): Browser => (who === 'nobody' || who === 'operator' ? new Browser(org.server) : org[who]);
const snapshot = (): string => JSON.stringify(tables.map((table) => org.server.db.all(`SELECT * FROM ${table}`)));
const fill = (path: string): string => path
  .replace(':board', org.alpha).replace(':user', org.otherId).replace(':invitation', invitation).replace(':session', 'x'.repeat(12)).replace(':sha', 'a'.repeat(64));

it('every request of the server is in this list', () => {
  expect(ROUTES.map(({ method, path }) => `${method} ${path}`).sort()).toEqual(Object.keys(ALLOWED).sort());
});

describe.each(Object.entries(ALLOWED))('%s', (route, [allowed, body]) => {
  const [method, path] = route.split(' ') as [string, string];

  it.each(EVERYONE)('%s', async (who) => {
    const before = snapshot();
    const answer = await as(who).call(method, fill(path), body?.(org), { ...(who === 'operator' ? operator : {}), ...(method === 'PUT' && path.endsWith(':sha') ? { 'content-length': '0' } : {}) });
    if (allowed.includes(who)) {
      expect(answer.status === 200 || PAST_THE_DOOR.has(answer.error!.code), JSON.stringify(answer.error)).toBe(true);
      return;
    }
    const code = route === 'POST /api/connect' ? 'wrong-origin' : who === 'nobody' || who === 'operator' || path.startsWith('/api/operator/') ? 'signed-out' : hidden(path, method, who) ? 'not-found' : 'not-allowed';
    expect(answer.error).toEqual({ code });
    expect(answer.data).toBeUndefined();
    expect(snapshot()).toBe(before);
  });
});
