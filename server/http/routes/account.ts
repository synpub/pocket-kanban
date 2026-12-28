import { rememberDevice } from '../../core/devices';
import { BODIES } from '../../core/input';
import { endSession, sessionsOf, startSession, useSession } from '../../core/sessions';
import { changeNickname, changePassword, leave, signIn, type Owner } from '../../core/sign-in';
import { COSTS } from '../../core/pace';
import { changeProfile, isNicknameFree, type User } from '../../core/users';
import { deviceCookie, NO_SESSION, sessionCookie } from '../cookie';
import { route, WithCookies, type Call, type Route, type SignedCall } from '../route';

/** To be used in a transaction. */
const knowDevice = ({ services: { db, now }, client }: Call<never>, user: User): string => deviceCookie(rememberDevice(db, user.id, client.device, now()));

/** Enters at once, as after signing in. */
export function enter(call: Call, user: User): WithCookies {
  const { services: { db, now }, browser } = call;
  return db.transaction(() => new WithCookies(user, [sessionCookie(startSession(db, user.id, browser, now())), knowDevice(call, user)]));
}

export const signedOut = (): WithCookies => new WithCookies(null, [NO_SESSION]);

const ownerIn = ({ services: { db, now }, user, session, client, cookie }: SignedCall<never>): Owner =>
  ({ user, session, client, isOpen: () => useSession(db, cookie!, now()) !== null });

export const ACCOUNT: readonly Route[] = [
  route('POST /api/sign-in', 'anyone', BODIES.signIn, async (call) => enter(call, await signIn(call.services, call.body, call.client))),
  // It works also when the session has already ended: the browser must forget it anyway.
  route('POST /api/sign-out', 'anyone', null, ({ services: { db, now }, cookie }) => {
    const session = cookie && useSession(db, cookie, now());
    if (session) endSession(db, session.user, session.id);
    return signedOut();
  }),
  route('GET /api/me', 'user', null, ({ user }) => user),
  route('PATCH /api/me', 'user', BODIES.profile, ({ services: { db, pace }, user, body }) => {
    // Every board where they are has to be told.
    pace.take(user.id, COSTS.profile);
    return changeProfile(db, user.id, body);
  }),
  route('PUT /api/me/password', 'user', BODIES.password, async (call) => {
    await changePassword(call.services, ownerIn(call), call.body);
    return call.services.db.transaction(() => new WithCookies(null, [knowDevice(call, call.user)]));
  }),
  route('PUT /api/me/nickname', 'user', BODIES.nickname, (call) => changeNickname(call.services, ownerIn(call), call.body)),
  // While it is being written: only who is already in may ask, and not for all the nicknames there are.
  route('POST /api/me/nickname/look', 'user', BODIES.lookAtNickname, ({ services: { db, pace }, user, body }) => {
    pace.take(user.id, COSTS.nickname);
    return { free: isNicknameFree(db, body.nickname, user.id) };
  }),
  route('DELETE /api/me', 'user', BODIES.leave, async (call) => {
    await leave(call.services, ownerIn(call), call.body);
    return signedOut();
  }),
  route('GET /api/me/sessions', 'user', null, ({ services: { db, now }, user, session }) => sessionsOf(db, user.id, session, now())),
  route('DELETE /api/me/sessions/:session', 'user', null, ({ services: { db }, user, session, params }) => {
    endSession(db, user.id, params.session);
    return params.session === session ? signedOut() : null;
  }),
];
