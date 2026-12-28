import { BODIES } from '../../core/input';
import { markRead, noticesFor, setWishes, unreadFor, wishesOf } from '../../core/notices';
import { COSTS } from '../../core/pace';
import { dropPush, pushKey, setPush } from '../../core/push';
import { Refused } from '../../core/refused';
import { peopleOn } from '../../core/telling';
import { boardFor } from '../../core/boards';
import { route, type Route } from '../route';

/** What each person is told about (6.9). */
export const NOTICES: readonly Route[] = [
  route('GET /api/me/notices', 'user', null, ({ services: { db, now, pace }, user }) => {
    pace.take(user.id, COSTS.notices);
    return noticesFor(db, user, now());
  }),
  route('GET /api/me/notices/unread', 'user', null, ({ services: { db, now, pace }, user }) => {
    pace.take(user.id, COSTS.notices);
    return unreadFor(db, user, now());
  }),
  route('POST /api/me/notices/read', 'user', BODIES.readNotices, ({ services: { db, now, pace, lines }, user, body }) => {
    pace.take(user.id, COSTS.notices);
    if (markRead(db, user.id, body)) lines.ring(new Set([user.id]));
    return unreadFor(db, user, now());
  }),
  route('GET /api/me/wishes', 'user', null, ({ services: { db }, user }) => wishesOf(db, user.id)),
  route('PUT /api/boards/:board/wishes', 'user', BODIES.wishes, ({ services: { db, pace }, user, params: { board }, body }) => {
    boardFor(db, user, board);
    pace.take(user.id, COSTS.wishes);
    setWishes(db, user, board, body.kinds);
  }),
  // Whom one can mention: also who has never been told so by the board (F2-281).
  route('GET /api/boards/:board/people', 'user', null, ({ services: { db }, user, params: { board } }) => {
    boardFor(db, user, board);
    return peopleOn(db, board).map(({ id }) => id);
  }),

  // With the ticket the browser opens a connection, where a session could not be sent (F2-264).
  route('POST /api/me/line', 'user', null, ({ services: { lines, pace }, user, session }) => {
    pace.take(user.id, COSTS.line);
    return { ticket: lines.ticket(user.id, session) };
  }),

  // Only for the web app: an extension looks by itself.
  route('GET /api/push', 'user', null, async ({ services: { db } }) => ({ key: await pushKey(db) })),
  route('PUT /api/me/push', 'user', BODIES.push, ({ services: { db, pace }, user, session, extension, body }) => {
    if (extension) throw new Refused('wrong-origin');
    pace.take(user.id, COSTS.push);
    setPush(db, user.id, session, body.endpoint);
  }),
  route('DELETE /api/me/push', 'user', null, ({ services: { db }, session }) => dropPush(db, session)),
];
