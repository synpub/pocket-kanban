import { identity, prove } from '../../core/identity';
import { BODIES } from '../../core/input';
import { acceptInvitation, cancelInvitation, invite, listInvitations, lookAtInvitation, renewInvitation, type NewLink } from '../../core/invitations';
import { cancelReset, lookAtReset, newReset, useReset } from '../../core/resets';
import { serverStatus } from '../../core/status';
import { isReady, lookAtSetup, newSetupToken, setUp, setUpPassword } from '../../core/setup';
import { PROTOCOL } from '../../../src/sync/protocol';
import { route, type Route } from '../route';
import { enter } from './account';

/** After the #, the secret reaches neither the logs of the server nor the previews made by chat apps (F2-231). */
const link = (origin: string, page: 'invite' | 'reset', secret: string): string => `${origin}/${page}#${secret}`;
const inviteLink = (origin: string, { id, secret, expiresAt }: NewLink) => ({ id, link: link(origin, 'invite', secret), expiresAt });

/** What can be done without an account, for who has the right secret; and how these secrets are made. */
export const LINKS: readonly Route[] = [
  route('GET /api/server', 'anyone', null, ({ services: { db, version } }) => ({ ...identity(db), protocol: PROTOCOL, version, ready: isReady(db) })),
  route('POST /api/server/proof', 'anyone', BODIES.proof, async ({ services: { db }, origin, body }) => ({ signature: await prove(db, origin, body.challenge) })),

  route('GET /api/operator/status', 'operator', null, ({ services }) => serverStatus(services)),
  route('POST /api/operator/setup-token', 'operator', null, ({ services: { db, now } }) => newSetupToken(db, now())),
  route('POST /api/setup/look', 'visitor', BODIES.token, ({ services: { db, now }, body }) => lookAtSetup(db, body.token, now())),
  route('POST /api/setup', 'visitor', BODIES.setup, async (call) => enter(call, await setUp(call.services, call.body))),
  route('POST /api/setup/password', 'visitor', BODIES.setupPassword, async (call) => enter(call, await setUpPassword(call.services, call.body))),

  route('GET /api/invitations', 'admin', null, ({ services: { db, now } }) => listInvitations(db, now())),
  route('POST /api/invitations', 'admin', BODIES.invitation, ({ services: { db, now }, origin, user, body }) => inviteLink(origin, invite(db, user, body, now()))),
  route('DELETE /api/invitations/:invitation', 'admin', null, ({ services: { db }, params }) => cancelInvitation(db, params.invitation)),
  route('POST /api/invitations/:invitation/link', 'admin', null, ({ services: { db, now }, origin, user, params }) =>
    inviteLink(origin, renewInvitation(db, user, params.invitation, now()))),
  route('POST /api/invitations/look', 'visitor', BODIES.secret, ({ services: { db, now }, body }) => lookAtInvitation(db, body.secret, now())),
  route('POST /api/invitations/accept', 'visitor', BODIES.accept, async (call) => enter(call, await acceptInvitation(call.services, call.body))),

  route('POST /api/users/:user/reset', 'admin', null, ({ services: { db, now }, origin, user, params }) => {
    const { secret, expiresAt } = newReset(db, user, params.user, now());
    return { link: link(origin, 'reset', secret), expiresAt };
  }),
  route('DELETE /api/users/:user/reset', 'admin', null, ({ services: { db }, params }) => cancelReset(db, params.user)),
  route('POST /api/resets/look', 'visitor', BODIES.secret, ({ services: { db, now }, body }) => lookAtReset(db, body.secret, now())),
  route('POST /api/resets/use', 'visitor', BODIES.useReset, async (call) => enter(call, await useReset(call.services, call.body))),
];
